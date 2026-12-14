import { Mesh } from '@babylonjs/core/Meshes/mesh';
import { VertexData } from '@babylonjs/core/Meshes/mesh.vertexData';
import { VertexBuffer } from '@babylonjs/core/Buffers/buffer';
import { StandardMaterial } from '@babylonjs/core/Materials/standardMaterial';
import { FresnelParameters } from '@babylonjs/core/Materials/fresnelParameters';
import { Color3 } from '@babylonjs/core/Maths/math.color';
import type { Camera } from '@babylonjs/core/Cameras/camera';
import type { Scene } from '@babylonjs/core/scene';
import {
  WATER_WET,
  applyWaterSync,
  buildWaterSimGrid,
  waterSimGridStale,
  setLiveWater,
  type LevelLayout,
  type LiveWater,
  type WaterSyncEvent,
} from '@ambar/shared';
import { paintedTexture } from './PaintedTextures.ts';
import { dimAtNight } from './Sky.ts';
import { WaterRipples } from './WaterRipples.ts';

/** Lado (pontos da grade, 0,75 m cada) da janela de água desenhada em volta da câmera: ~120 m. */
const VIEW = 160;
/** A janela anda de BLOCK em BLOCK pontos (não refaz a malha a cada passo da câmera). */
const BLOCK = 16;
/** Quanto do caminho até a lâmina recebida a lâmina desenhada anda por segundo (suaviza os envios de 0,25 s). */
const EASE_PER_SECOND = 6;
/** Cor no raso e no fundo (as mesmas da água da Camada 1) e fundura (m) em que já é toda funda. */
const SHALLOW: [number, number, number] = [0.2, 0.52, 0.58];
const DEEP: [number, number, number] = [0.06, 0.26, 0.38];
const DEEP_AT = 1.4;
/** Velocidade (m/s) a partir da qual a água espuma (corredeira). */
const FOAM_SPEED = 0.9;
/** Quanto (m) o vértice seco fica abaixo do próprio chão quando a lâmina precisa sumir sob o terreno. */
const SHORE_DROP = 0.12;
/** Ponto seco com o chão até isto (m) abaixo da água vizinha ainda é margem (lâmina plana), não degrau. */
const SHORE_FILM = 0.05;
/** Fundura média (m) em volta do ponto a partir da qual a água fica toda visível; abaixo dela, vai ficando translúcida. */
const EDGE_FADE_DEPTH = 0.18;
/** Onde o campo de molhado suavizado corta a beira, e o mínimo/máximo dele num ponto molhado/seco (ver `edgeField`). */
const EDGE_LEVEL = 0.5;
const EDGE_WET_MIN = 0.6;
const EDGE_DRY_MAX = 0.45;

/**
 * Água simulada da Camada 1 (ver shared/waterSim.ts): recebe do servidor a lâmina de cada ponto, passa para a física
 * (setLiveWater) e desenha a superfície (chão + lâmina) numa janela em volta da câmera. Onde seca, o vértice desce
 * para baixo do chão e o próprio terreno corta a margem.
 */
export class SimWaterView {
  private live?: LiveWater;
  private shown?: Float32Array;
  private mesh?: Mesh;
  private wi = -1;
  private wj = -1;
  private dirty = true;
  private pending?: WaterSyncEvent;
  /** Para cada vértice da malha: pontos da grade de onde ele sai e a fração entre eles (0 = o próprio ponto). */
  private refA = new Int32Array(0);
  private refB = new Int32Array(0);
  private refT = new Float32Array(0);
  /** Ondas de cada gota (anel de quem anda, respingo): a superfície mostra as normais delas. Ver WaterRipples.ts. */
  readonly ripples: WaterRipples;

  constructor(
    private scene: Scene,
    private level: LevelLayout,
    private camera: Camera,
  ) {
    this.ripples = new WaterRipples(scene);
    scene.onBeforeRenderObservable.add(() => this.update());
  }

  /** Mensagem do servidor: aplica se a grade é a mesma; senão guarda o último envio completo para quando for. */
  apply(e: WaterSyncEvent): void {
    this.ensureGrid();
    if (!this.live || this.live.grid.sig !== e.sig) {
      if (e.full) this.pending = e;
      return;
    }
    applyWaterSync(this.live, e.data, e.full);
    this.dirty = true;
  }

  /** Grade nova quando o recorte da água mudou (relevo, cortes ou nascentes); a água chega no próximo envio completo. */
  private ensureGrid(): void {
    const box = this.level.heightmap?.water;
    if (!box) {
      if (this.live) setLiveWater(undefined);
      this.live = undefined;
      this.mesh?.setEnabled(false);
      return;
    }
    if (this.live && !waterSimGridStale(this.live.grid, this.level)) return;
    const grid = buildWaterSimGrid(this.level);
    if (!grid) return;
    const n = grid.cols * grid.rows;
    this.live = { grid, depth: new Float32Array(n), vx: new Float32Array(n), vz: new Float32Array(n) };
    this.shown = new Float32Array(n);
    setLiveWater(this.live);
    this.wi = this.wj = -1;
    this.dirty = true;
    if (this.pending?.sig === grid.sig) {
      applyWaterSync(this.live, this.pending.data, true);
      this.pending = undefined;
    }
  }

  private update(): void {
    const cam = (this.scene.activeCamera ?? this.camera).globalPosition;
    const dt = this.scene.getEngine().getDeltaTime() / 1000;
    this.ripples.advance(dt, cam.x, cam.z, !!this.mesh?.isEnabled());
    this.ensureGrid();
    const live = this.live;
    const shown = this.shown;
    if (!live || !shown) return;
    const g = live.grid;
    // Lâmina desenhada corre atrás da recebida: sem degrau a cada envio.
    const ease = Math.min(1, dt * EASE_PER_SECOND);
    const ci = Math.round((cam.x - g.minX) / g.cell / BLOCK) * BLOCK - VIEW / 2;
    const cj = Math.round((cam.z - g.minZ) / g.cell / BLOCK) * BLOCK - VIEW / 2;
    if (ci !== this.wi || cj !== this.wj) {
      this.wi = ci;
      this.wj = cj;
      this.dirty = true;
    }
    const i0 = Math.max(0, this.wi);
    const j0 = Math.max(0, this.wj);
    const i1 = Math.min(g.cols - 1, this.wi + VIEW);
    const j1 = Math.min(g.rows - 1, this.wj + VIEW);
    // Câmera longe do recorte da água: a janela não cruza a grade (largura negativa quebrava o quadro e a tela
    // ficava parada/escura). Esconde a lâmina e espera voltar.
    if (i1 < i0 || j1 < j0) {
      this.mesh?.setEnabled(false);
      this.dirty = true;
      return;
    }
    let moving = false;
    for (let j = j0; j <= j1; j++) {
      for (let i = i0; i <= i1; i++) {
        const k = j * g.cols + i;
        const target = live.depth[k];
        const d = shown[k];
        if (d === target) continue;
        const next = Math.abs(target - d) < 0.002 ? target : d + (target - d) * ease;
        if (d >= WATER_WET !== next >= WATER_WET) this.dirty = true;
        shown[k] = next;
        moving = true;
      }
    }
    if (this.dirty) this.rebuild(i0, j0, i1, j1);
    else if (moving) this.refresh();
  }

  /**
   * Superfície de um ponto: o nível da água onde molha; na beira seca, o nível da água vizinha se o chão está acima
   * dele, senão um pouco abaixo do chão; longe da água, abaixo do chão. Não usa o teto do túnel: a água sob a
   * rocha fica escondida pela própria rocha, e prender a lâmina no teto (ou subir até o chão alto da margem) a
   * desenhava grudada na parede.
   */
  private surfaceAt(k: number): number {
    const g = this.live!.grid;
    const shown = this.shown!;
    const d = shown[k];
    if (d >= WATER_WET) return g.ground[k] + d;
    let top = -Infinity;
    const i = k % g.cols;
    for (const q of [i > 0 ? k - 1 : -1, i < g.cols - 1 ? k + 1 : -1, k - g.cols, k + g.cols]) {
      if (q < 0 || q >= shown.length || shown[q] < WATER_WET) continue;
      top = Math.max(top, g.ground[q] + shown[q]);
    }
    // Nunca acima do chão do ponto seco: contra a parede a lâmina segue plana para dentro da rocha; no barranco mais
    // baixo (riacho descendo em degraus) ela desce para baixo da terra, em vez de sair em pontas sobre o chão seco.
    if (top === -Infinity) return g.ground[k] - SHORE_DROP;
    // Margem acima da água (barranco, parede): a lâmina segue plana e o terreno a corta na linha certa da margem (descer
    // aqui deixava um dente em cada ponto da grade; subir até o chão, a água grudada na parede). Chão abaixo da água
    // (degrau de um riacho descendo): a lâmina desce para baixo dele, em vez de sair em ponta sobre o chão seco.
    // A película (lâmina abaixo de WATER_WET) conta como margem: o chão dela está praticamente no nível da água.
    return g.ground[k] >= top - SHORE_FILM ? top : g.ground[k] - SHORE_DROP;
  }

  /** Lâmina do vértice para a cor: a média com os vizinhos molhados deixa a margem clara e o meio escuro. */
  private colorOf(k: number, out: number[], o: number): void {
    const live = this.live!;
    const d = this.shown![k];
    const t = Math.min(1, Math.max(0, d / DEEP_AT));
    const deep = t * t * (3 - 2 * t);
    const speed = Math.hypot(live.vx[k], live.vz[k]);
    const foam = Math.min(0.85, Math.max(0, (speed - FOAM_SPEED) * 0.6)) + (d < 0.08 ? 0.25 : 0);
    for (let c = 0; c < 3; c++) {
      const base = SHALLOW[c] + (DEEP[c] - SHALLOW[c]) * deep;
      out[o + c] = base + ((c === 2 ? 1 : 0.96) - base) * Math.min(1, foam);
    }
    out[o + 3] = d >= WATER_WET ? (0.75 + 0.2 * deep) * this.edgeFade(k) : 0;
  }

  /**
   * Quanto a água aparece no ponto (0 a 1), pela fundura média em volta (seco conta 0): a lâmina rasa que escorre pelo
   * campo fica translúcida e a borda some aos poucos, em vez de terminar opaca nos degraus da grade de 0,75 m.
   */
  private edgeFade(k: number): number {
    const g = this.live!.grid;
    const shown = this.shown!;
    const i = k % g.cols;
    let sum = 0;
    let n = 0;
    for (let dj = -1; dj <= 1; dj++) {
      const row = k + dj * g.cols;
      if (row < 0 || row >= shown.length) continue;
      for (let di = -1; di <= 1; di++) {
        if (i + di < 0 || i + di >= g.cols) continue;
        const d = shown[row + di];
        sum += d >= WATER_WET ? d : 0;
        n++;
      }
    }
    const t = Math.min(1, sum / n / EDGE_FADE_DEPTH);
    return t * t * (3 - 2 * t);
  }

  /**
   * Refaz a malha: cada célula vira dois triângulos, recortados na linha em que o campo de molhado suavizado
   * (`edgeField`) passa de EDGE_LEVEL. A beira sai numa linha contínua em qualquer ângulo, em vez da escada dos pontos
   * de 0,75 m. Cada vértice guarda de que pontos da grade ele sai (`refA`/`refB`/`refT`) para o `refresh`.
   */
  private rebuild(i0: number, j0: number, i1: number, j1: number): void {
    this.dirty = false;
    const g = this.live!.grid;
    const w = i1 - i0 + 1;
    const h = j1 - j0 + 1;
    const field = this.edgeField(i0, j0, w, h);
    const keyOf = (v: number) => (j0 + Math.floor(v / w)) * g.cols + i0 + (v % w);
    const refA: number[] = [];
    const refB: number[] = [];
    const refT: number[] = [];
    const gridVert = new Int32Array(w * h).fill(-1);
    const cutVert = new Map<number, number>();
    const corner = (v: number): number => {
      if (gridVert[v] < 0) {
        gridVert[v] = refA.length;
        refA.push(keyOf(v));
        refB.push(keyOf(v));
        refT.push(0);
      }
      return gridVert[v];
    };
    // Ponto da beira no lado entre um vértice dentro (`a`) e um fora (`b`), dividido com o triângulo vizinho.
    const cut = (a: number, b: number): number => {
      const key = a * w * h + b;
      let n = cutVert.get(key);
      if (n === undefined) {
        n = refA.length;
        cutVert.set(key, n);
        refA.push(keyOf(a));
        refB.push(keyOf(b));
        refT.push((field[a] - EDGE_LEVEL) / (field[a] - field[b]));
      }
      return n;
    };
    const indices: number[] = [];
    const tri = (p: number, q: number, r: number) => {
      const ins = [field[p] >= EDGE_LEVEL, field[q] >= EDGE_LEVEL, field[r] >= EDGE_LEVEL];
      const count = +ins[0] + +ins[1] + +ins[2];
      if (!count) return;
      if (count === 3) {
        indices.push(corner(p), corner(q), corner(r));
        return;
      }
      // Gira (mantendo o sentido) até o primeiro ser o vértice diferente dos outros dois.
      let [a, b, c] = [p, q, r];
      const odd = count === 1;
      for (let s = 0; s < 3 && field[a] >= EDGE_LEVEL !== odd; s++) [a, b, c] = [b, c, a];
      if (count === 1) indices.push(corner(a), cut(a, b), cut(a, c));
      else {
        // a fora, b e c dentro: sobra um quadrilátero b, c, (c→a), (b→a).
        const ca = cut(c, a);
        const ba = cut(b, a);
        indices.push(corner(b), corner(c), ca, corner(b), ca, ba);
      }
    };
    for (let j = 0; j < h - 1; j++) {
      for (let i = 0; i < w - 1; i++) {
        const a = j * w + i;
        tri(a, a + w, a + 1);
        tri(a + 1, a + w, a + w + 1);
      }
    }
    if (!this.mesh) this.createMesh();
    const mesh = this.mesh!;
    if (!indices.length) {
      mesh.setEnabled(false);
      return;
    }
    this.refA = Int32Array.from(refA);
    this.refB = Int32Array.from(refB);
    this.refT = Float32Array.from(refT);
    const n = refA.length;
    const positions: number[] = new Array(n * 3);
    const colors: number[] = new Array(n * 4);
    const uvs: number[] = new Array(n * 2);
    this.fillVertices(positions, colors, uvs);
    mesh.setEnabled(true);
    const vd = new VertexData();
    vd.positions = positions;
    vd.indices = indices;
    vd.colors = colors;
    vd.uvs = uvs;
    vd.normals = positions.map((_, m) => (m % 3 === 1 ? 1 : 0));
    vd.applyToMesh(mesh, true);
    mesh.refreshBoundingInfo();
  }

  /**
   * Campo de molhado (0 a 1) de cada ponto da janela: média ponderada 3×3 dos pontos molhados. Ponto molhado fica
   * sempre dentro e seco sempre fora (riacho de um ponto de largura não some), mas a linha entre eles corta a escada
   * da grade em diagonal reta.
   */
  private edgeField(i0: number, j0: number, w: number, h: number): Float32Array {
    const g = this.live!.grid;
    const shown = this.shown!;
    const field = new Float32Array(w * h);
    for (let j = 0; j < h; j++) {
      for (let i = 0; i < w; i++) {
        const gi = i + i0;
        const gj = j + j0;
        let sum = 0;
        let total = 0;
        for (let dj = -1; dj <= 1; dj++) {
          if (gj + dj < 0 || gj + dj >= g.rows) continue;
          for (let di = -1; di <= 1; di++) {
            if (gi + di < 0 || gi + di >= g.cols) continue;
            const weight = (di ? 1 : 2) * (dj ? 1 : 2);
            total += weight;
            if (shown[(gj + dj) * g.cols + gi + di] >= WATER_WET) sum += weight;
          }
        }
        const f = sum / total;
        field[j * w + i] = shown[gj * g.cols + gi] >= WATER_WET ? Math.max(f, EDGE_WET_MIN) : Math.min(f, EDGE_DRY_MAX);
      }
    }
    return field;
  }

  /** Posição, cor e UV de cada vértice da malha, pelos pontos da grade de onde ele sai; na beira, alfa 0. */
  private fillVertices(pos: number[], col: number[], uvs?: number[]): void {
    const g = this.live!.grid;
    const refA = this.refA;
    const refB = this.refB;
    const refT = this.refT;
    const ca = [0, 0, 0, 0];
    const cb = [0, 0, 0, 0];
    for (let v = 0; v < refA.length; v++) {
      const a = refA[v];
      const b = refB[v];
      const t = refT[v];
      const ya = this.surfaceAt(a);
      this.colorOf(a, ca, 0);
      const xa = g.minX + (a % g.cols) * g.cell;
      const za = g.minZ + Math.floor(a / g.cols) * g.cell;
      let x = xa;
      let z = za;
      let y = ya;
      if (a !== b) {
        this.colorOf(b, cb, 0);
        x += (g.minX + (b % g.cols) * g.cell - xa) * t;
        z += (g.minZ + Math.floor(b / g.cols) * g.cell - za) * t;
        y += (this.surfaceAt(b) - ya) * t;
        for (let c = 0; c < 3; c++) ca[c] += (cb[c] - ca[c]) * t;
        ca[3] = 0;
      }
      pos[v * 3] = x;
      pos[v * 3 + 1] = y;
      pos[v * 3 + 2] = z;
      for (let c = 0; c < 4; c++) col[v * 4 + c] = ca[c];
      if (uvs) {
        uvs[v * 2] = x / 5;
        uvs[v * 2 + 1] = z / 5;
      }
    }
  }

  /** Só as alturas e as cores mudaram (mesmos pontos molhados, mesma beira): atualiza sem refazer a malha. */
  private refresh(): void {
    const mesh = this.mesh;
    if (!mesh?.isEnabled()) return;
    const positions = mesh.getVerticesData(VertexBuffer.PositionKind);
    const colors = mesh.getVerticesData(VertexBuffer.ColorKind);
    if (!positions || !colors) return;
    if (positions.length !== this.refA.length * 3) {
      this.dirty = true;
      return;
    }
    this.fillVertices(positions as number[], colors as number[]);
    mesh.updateVerticesData(VertexBuffer.PositionKind, positions);
    mesh.updateVerticesData(VertexBuffer.ColorKind, colors);
  }

  private createMesh(): void {
    const mesh = new Mesh('agua-sim', this.scene);
    mesh.isPickable = false;
    mesh.hasVertexAlpha = true;
    mesh.alwaysSelectAsActiveMesh = true;
    const mat = new StandardMaterial('agua-sim-mat', this.scene);
    mat.diffuseColor = new Color3(1, 1, 1);
    const painted = paintedTexture(this.scene, 'water', 'sim');
    mat.diffuseTexture = painted;
    // Relevo da superfície: as ondas da simulação (WaterRipples) e a ondulação de fundo dela.
    mat.bumpTexture = this.ripples.texture;
    mat.emissiveColor = new Color3(0.05, 0.13, 0.17);
    mat.emissiveFresnelParameters = new FresnelParameters({
      leftColor: new Color3(0.45, 0.6, 0.66),
      rightColor: Color3.Black(),
      power: 2.5,
      bias: 0.05,
    });
    mat.specularColor = new Color3(0.6, 0.65, 0.7);
    mat.specularPower = 80;
    mat.alpha = 0.999; // usa o alfa de cada vértice
    mat.backFaceCulling = false;
    dimAtNight(mat);
    mesh.material = mat;
    // As ondinhas da pintura andam; a correnteza de cada ponto aparece na espuma (cor por vértice).
    this.scene.onBeforeRenderObservable.add(() => {
      const dt = this.scene.getEngine().getDeltaTime();
      painted.uOffset = (painted.uOffset + dt * 0.00003) % 1;
    });
    this.mesh = mesh;
  }
}
