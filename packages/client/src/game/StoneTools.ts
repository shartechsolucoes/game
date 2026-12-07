// Ferramentas Ponte de pedra e Escada de pedra do editor (Camada 1). A conta das pinceladas está no shared
// (stonework.ts); aqui ficam o passo a passo (clicar as pontas ou arrastar o caminho), a prévia em linhas, a conferência
// da travessia com a física do jogo e as opções do painel. Quem grava é o Editor (applyStone).
import { Color3 } from '@babylonjs/core/Maths/math.color';
import { Vector3 } from '@babylonjs/core/Maths/math.vector';
import { MeshBuilder } from '@babylonjs/core/Meshes/meshBuilder';
import type { LinesMesh } from '@babylonjs/core/Meshes/linesMesh';
import type { Scene } from '@babylonjs/core/scene';
import {
  checkWalk,
  clampBridge,
  clampStairs,
  DEFAULT_BRIDGE,
  DEFAULT_STAIRS,
  levelWithPlan,
  planStoneBridge,
  planStoneStairs,
  stoneTopAt,
  type BridgeOptions,
  type LevelLayout,
  type StairsOptions,
  type StonePlan,
  type WalkResult,
} from '@ambar/shared';

export type StoneKind = 'bridge' | 'stairs';

/** O que o painel mostra: a obra em andamento, as opções e o resultado da conferência. */
export interface StoneView {
  kind: StoneKind;
  /** 'a' = falta a ponta B; 'path' = arrastando; 'ready' = prévia pronta para confirmar. */
  stage: 'a' | 'path' | 'ready';
  bridge: BridgeOptions;
  stairs: StairsOptions;
  info: string;
  /** null = ainda conferindo. */
  ok: boolean | null;
  check: string;
}

/** Distância (m) entre os pontos do caminho da escada ao arrastar (como a Trilha). */
const PATH_SPACING = 1.5;
/** Pinceladas já existentes que entram na conferência: só as que estão até essa distância (m) da obra. */
const CHECK_NEAR = 30;
/** Espera (ms) depois de mudar uma opção antes de conferir a travessia (~0,1–0,6 s de física). */
const CHECK_DELAY_MS = 250;

const COLORS = {
  pending: new Color3(1, 0.85, 0.3),
  ok: new Color3(0.4, 1, 0.5),
  bad: new Color3(1, 0.35, 0.3),
};

export class StoneTools {
  bridge: BridgeOptions = { ...DEFAULT_BRIDGE };
  stairs: StairsOptions = { ...DEFAULT_STAIRS };
  private kind: StoneKind | null = null;
  private a: { x: number; z: number } | null = null;
  private b: { x: number; z: number } | null = null;
  private path: { x: number; z: number }[] = [];
  private dragging = false;
  private plan: StonePlan | null = null;
  private result: { go: WalkResult; back: WalkResult } | null = null;
  private lines: LinesMesh | null = null;
  private hoverLine: LinesMesh | null = null;
  private timer?: ReturnType<typeof setTimeout>;

  constructor(
    private scene: Scene,
    private level: LevelLayout,
    private onStatus: (text: string) => void,
    /** Painel de opções: chamado a cada mudança (null = some). */
    public onView: (view: StoneView | null) => void = () => {},
  ) {}

  /** Há uma obra em andamento (pontas, caminho ou prévia). */
  get busy(): boolean {
    return this.kind !== null;
  }

  /** Prévia pronta para gravar. */
  get ready(): boolean {
    return !!this.plan && !this.dragging;
  }

  /** Ponte: o primeiro clique marca a ponta A, o segundo a B e monta a prévia; um clique depois disso recomeça. */
  clickBridge(x: number, z: number) {
    if (this.kind !== 'bridge' || !this.a || this.b) {
      this.reset();
      this.kind = 'bridge';
      this.a = { x, z };
      this.onStatus('Ponte: ponta A marcada. Clique na ponta B (do outro lado do vão).');
      this.emit();
      return;
    }
    if (Math.hypot(x - this.a!.x, z - this.a!.z) < 2) {
      this.onStatus('Ponte: a ponta B precisa ficar a pelo menos 2 m da A.');
      return;
    }
    this.b = { x, z };
    this.rebuild();
  }

  /** Escada: começa um caminho novo ao apertar o botão. */
  startPath(x: number, z: number) {
    this.reset();
    this.kind = 'stairs';
    this.dragging = true;
    this.path = [{ x, z }];
    this.emit();
  }

  /** Escada: segurando o botão, um ponto a cada PATH_SPACING. */
  extendPath(x: number, z: number) {
    if (!this.dragging) return;
    const last = this.path[this.path.length - 1];
    if (Math.hypot(x - last.x, z - last.z) < PATH_SPACING) return;
    this.path.push({ x, z });
    this.drawPath();
  }

  /** Escada: soltou o botão; com caminho suficiente, monta a prévia. */
  endPath(x: number, z: number) {
    if (!this.dragging) return;
    this.dragging = false;
    const last = this.path[this.path.length - 1];
    if (Math.hypot(x - last.x, z - last.z) > 0.5) this.path.push({ x, z });
    const len = this.path.slice(1).reduce((s, p, i) => s + Math.hypot(p.x - this.path[i].x, p.z - this.path[i].z), 0);
    if (len < 3) {
      this.onStatus('Escada: arraste um caminho mais longo (segure o botão e ande a mira pela encosta).');
      this.reset();
      return;
    }
    this.rebuild();
  }

  /** Linha da ponta A até a mira enquanto falta a B. */
  hover(x: number, z: number) {
    if (this.kind !== 'bridge' || !this.a || this.b) {
      this.hoverLine?.setEnabled(false);
      return;
    }
    const a = this.a;
    const pts = [0, 0.25, 0.5, 0.75, 1].map((t) => {
      const px = a.x + (x - a.x) * t;
      const pz = a.z + (z - a.z) * t;
      return new Vector3(px, stoneTopAt(this.level, px, pz) + 0.3, pz);
    });
    this.hoverLine = MeshBuilder.CreateLines(
      'editor-stone-hover',
      { points: pts, updatable: true, instance: this.hoverLine ?? undefined },
      this.scene,
    );
    this.hoverLine.color = COLORS.pending;
    this.hoverLine.renderingGroupId = 1;
    this.hoverLine.isPickable = false;
    this.hoverLine.setEnabled(true);
  }

  /** Muda as opções (painel) e refaz a prévia. */
  setOptions(patch: Partial<BridgeOptions & StairsOptions>) {
    if (this.kind === 'bridge')
      this.bridge = clampBridge({
        ...this.bridge,
        ...pick(patch, ['material', 'halfWidth', 'hump', 'pillars', 'parapet']),
      });
    else this.stairs = clampStairs({ ...this.stairs, ...pick(patch, ['halfWidth', 'rise', 'borders']) });
    if (this.plan || (this.kind === 'bridge' && this.b)) this.rebuild();
    else this.emit();
  }

  /** Abre o painel da ferramenta (ao escolhê-la no menu), mesmo antes do primeiro clique. */
  open(kind: StoneKind) {
    if (this.kind && this.kind !== kind) this.reset();
    this.kind = kind;
    this.emit();
  }

  /** Tira a prévia e o painel. */
  cancel() {
    this.reset();
    this.onView(null);
  }

  /** Devolve o plano pronto e limpa a prévia (o Editor grava). */
  take(): { kind: StoneKind; plan: StonePlan } | null {
    if (!this.ready || !this.kind) return null;
    const out = { kind: this.kind, plan: this.plan! };
    const kind = this.kind;
    this.reset();
    this.kind = kind; // o painel continua aberto para a próxima obra
    this.emit();
    return out;
  }

  private reset() {
    clearTimeout(this.timer);
    this.kind = null;
    this.a = null;
    this.b = null;
    this.path = [];
    this.dragging = false;
    this.plan = null;
    this.result = null;
    this.lines?.dispose();
    this.lines = null;
    this.hoverLine?.setEnabled(false);
  }

  private rebuild() {
    clearTimeout(this.timer);
    this.result = null;
    this.plan =
      this.kind === 'bridge'
        ? planStoneBridge(this.level, this.a!, this.b!, this.bridge)
        : planStoneStairs(this.level, this.path, this.stairs);
    this.hoverLine?.setEnabled(false);
    if (!this.plan) {
      this.onStatus(
        this.kind === 'bridge'
          ? 'Ponte: vão fora do limite (2 a 120 m).'
          : 'Escada: caminho curto ou longo demais (até 120 m).',
      );
      this.lines?.dispose();
      this.lines = null;
      this.emit();
      return;
    }
    this.drawPlan();
    this.emit();
    this.timer = setTimeout(() => this.runCheck(), CHECK_DELAY_MS);
  }

  private runCheck() {
    if (!this.plan) return;
    const t0 = performance.now();
    this.result = checkWalk(levelWithPlan(this.level, this.plan, CHECK_NEAR), this.plan);
    const ms = Math.round(performance.now() - t0);
    if (ms > 50) console.log(`[editor] conferência da obra de pedra: ${ms} ms`);
    this.drawPlan();
    this.emit();
  }

  private status(): { ok: boolean | null; check: string } {
    if (!this.plan) return { ok: null, check: '' };
    if (!this.result) return { ok: null, check: 'Conferindo a travessia...' };
    const { go, back } = this.result;
    if (go.ok && back.ok) return { ok: true, check: 'Dá para atravessar andando nos dois sentidos.' };
    const s = (go.stuck ?? back.stuck)!;
    return {
      ok: false,
      check: `O boneco travou perto de (${s.x.toFixed(1)}, ${s.z.toFixed(1)}) ${go.ok ? 'na volta' : 'na ida'}: algo no caminho (árvore, objeto) ou desnível maior que um degrau. Dá para gravar mesmo assim.`,
    };
  }

  private emit() {
    if (!this.kind) {
      this.onView(null);
      return;
    }
    const { ok, check } = this.status();
    const stage = this.plan && !this.dragging ? 'ready' : this.kind === 'bridge' ? 'a' : 'path';
    const hint =
      this.kind === 'bridge'
        ? this.a
          ? 'Clique na ponta B.'
          : 'Clique na ponta A da ponte.'
        : this.dragging
          ? 'Arraste pela encosta e solte no fim.'
          : 'Segure o botão e arraste o caminho da escada pela encosta.';
    this.onView({
      kind: this.kind,
      stage,
      bridge: { ...this.bridge },
      stairs: { ...this.stairs },
      info: this.plan && !this.dragging ? `${capital(this.plan.info)}.` : hint,
      ok,
      check,
    });
  }

  /** Prévia: a linha do meio na altura de cada piso e um traço de lado a lado em cada degrau. */
  private drawPlan() {
    const plan = this.plan!;
    const half = this.kind === 'bridge' ? this.bridge.halfWidth : this.stairs.halfWidth;
    const mid = plan.walk.map((p, i) => new Vector3(p.x, plan.levels[i] + 0.15, p.z));
    const across = plan.walk.map((p, i) => {
      const d = plan.dirs[i];
      const y = plan.levels[i] + 0.15;
      return [new Vector3(p.x - d.z * half, y, p.z + d.x * half), new Vector3(p.x + d.z * half, y, p.z - d.x * half)];
    });
    this.lines?.dispose();
    this.lines = MeshBuilder.CreateLineSystem('editor-stone-plan', { lines: [mid, ...across] }, this.scene);
    const { ok } = this.status();
    this.lines.color = ok === null ? COLORS.pending : ok ? COLORS.ok : COLORS.bad;
    this.lines.renderingGroupId = 1; // visível através do relevo
    this.lines.isPickable = false;
  }

  /** Enquanto arrasta: o caminho desenhado até aqui. */
  private drawPath() {
    if (this.path.length < 2) return;
    const pts = this.path.map((p) => new Vector3(p.x, stoneTopAt(this.level, p.x, p.z) + 0.2, p.z));
    this.lines?.dispose();
    this.lines = MeshBuilder.CreateLines('editor-stone-path', { points: pts }, this.scene);
    this.lines.color = COLORS.pending;
    this.lines.renderingGroupId = 1;
    this.lines.isPickable = false;
  }
}

function pick<T extends object, K extends keyof T>(o: T, keys: K[]): Partial<T> {
  const out: Partial<T> = {};
  for (const k of keys) if (o[k] !== undefined) out[k] = o[k];
  return out;
}

const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
