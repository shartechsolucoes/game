// Obras de pedra do editor (Camada 1): ponte em arco entre duas pontas e escada de lajes que segue um caminho na
// encosta. São funções puras: recebem o nível e as opções e devolvem pinceladas de volume (`dug` com `kind`), no mesmo
// material do mapa, mais os pontos por onde se anda (para conferir a travessia com a física do jogo, `checkWalk`).
// O editor e os scripts (packages/server/scripts/gerar-ponte-pedra.ts) usam as mesmas contas.
import { groundHeight, solidSpans } from './terrain.ts';
import { applyInput, STEP_HEIGHT, type MoveState } from './movement.ts';
import type { DugEdit, LevelLayout } from './level.ts';
import type { PlayerInput } from './messages.ts';

/** Distância (m) entre as amostras do piso da ponte e entre os degraus da escada (avanço de cada degrau). */
export const STONE_SAMPLE = 0.8;
/** Degrau padrão (m): menor que STEP_HEIGHT, como nas escadas em espiral de gerar-ilha-camadas.ts. */
export const STONE_RISE = 0.45;
/** Maior degrau aceito nas opções (m): sempre abaixo do que o jogador sobe sem pular. */
export const STONE_RISE_MAX = Math.round((STEP_HEIGHT - 0.05) * 100) / 100;
export const STONE_RISE_MIN = 0.2;
/** Meia largura (m) aceita: abaixo de ~1 m os degraus (bolas de Aplainar a cada STONE_SAMPLE) não se emendam. */
export const STONE_HALF_WIDTH_MIN = 1;
export const STONE_HALF_WIDTH_MAX = 3;
/** Vão máximo (m) da ponte e comprimento máximo (m) da escada: o lote do servidor aceita até 2000 pinceladas. */
export const BRIDGE_MAX_SPAN = 120;
export const STAIRS_MAX_LENGTH = 120;

export interface BridgeOptions {
  /** Meia largura do tabuleiro (m). */
  halfWidth: number;
  /** Quanto o meio do arco sobe acima da reta entre as pontas (m). */
  hump: number;
  /** Dois pilares até o fundo, a um terço e a dois terços do vão. */
  pillars: boolean;
  /** Mureta de pedra nas duas beiras (mais alta que um degrau: segura o jogador). */
  parapet: boolean;
}

export interface StairsOptions {
  /** Meia largura dos degraus (m). */
  halfWidth: number;
  /** Altura de cada degrau (m), até STONE_RISE_MAX. */
  rise: number;
  /** Meio-fio baixo de pedra nas duas beiras. */
  borders: boolean;
}

export const DEFAULT_BRIDGE: BridgeOptions = { halfWidth: 1.7, hump: 2, pillars: true, parapet: true };
export const DEFAULT_STAIRS: StairsOptions = { halfWidth: 1.3, rise: STONE_RISE, borders: true };

export interface StonePlan {
  /** Pinceladas de volume na ordem em que entram no fim de `dug`. */
  dug: DugEdit[];
  /** Pontos do caminho de uma ponta à outra, para andar por eles (checkWalk). */
  walk: { x: number; z: number }[];
  /** Altura do piso em cada ponto de `walk` (para a prévia). */
  levels: number[];
  /** Direção (unitária) do caminho em cada ponto de `walk`. */
  dirs: { x: number; z: number }[];
  /** Resumo para a mensagem do editor. */
  info: string;
}

const r2 = (v: number) => Math.round(v * 100) / 100;
const clampNum = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, Number.isFinite(v) ? v : lo));

/** Topo da rocha (com as pinceladas) em (x,z). */
export function stoneTopAt(level: LevelLayout, x: number, z: number): number {
  const sp = solidSpans(level, x, z);
  return sp.length ? sp[sp.length - 1].hi : groundHeight(level, x, z);
}

/** Opções fora da faixa voltam para dentro dela. */
export function clampBridge(o: Partial<BridgeOptions>): BridgeOptions {
  return {
    halfWidth: clampNum(o.halfWidth ?? DEFAULT_BRIDGE.halfWidth, STONE_HALF_WIDTH_MIN, STONE_HALF_WIDTH_MAX),
    hump: clampNum(o.hump ?? DEFAULT_BRIDGE.hump, 0, 8),
    pillars: o.pillars ?? DEFAULT_BRIDGE.pillars,
    parapet: o.parapet ?? DEFAULT_BRIDGE.parapet,
  };
}

export function clampStairs(o: Partial<StairsOptions>): StairsOptions {
  return {
    halfWidth: clampNum(o.halfWidth ?? DEFAULT_STAIRS.halfWidth, STONE_HALF_WIDTH_MIN, STONE_HALF_WIDTH_MAX),
    rise: clampNum(o.rise ?? DEFAULT_STAIRS.rise, STONE_RISE_MIN, STONE_RISE_MAX),
    borders: o.borders ?? DEFAULT_STAIRS.borders,
  };
}

/**
 * Ponte de pedra em arco de A a B: o tabuleiro sobe em degraus de STONE_RISE com uma corcova no meio (nunca mais de um
 * degrau entre amostras vizinhas), o corpo do arco são duas fileiras de bolas sob o piso, os pilares descem até o
 * fundo e o piso é acertado por Aplainar (`level`) das amostras mais altas para as mais baixas: cada uma corta o
 * excesso da de cima, e o piso sai em degraus. A mureta entra por último, para os pisos não a cortarem.
 */
export function planStoneBridge(
  level: LevelLayout,
  a: { x: number; z: number },
  b: { x: number; z: number },
  options: Partial<BridgeOptions> = {},
): StonePlan | null {
  const o = clampBridge(options);
  const len = Math.hypot(b.x - a.x, b.z - a.z);
  if (!(len >= 2) || len > BRIDGE_MAX_SPAN) return null;
  const R = o.halfWidth;
  const ux = (b.x - a.x) / len;
  const uz = (b.z - a.z) / len;
  const sea = level.seaLevel ?? -Infinity;
  const hA = Math.max(sea + 0.2, stoneTopAt(level, a.x, a.z));
  const hB = Math.max(sea + 0.2, stoneTopAt(level, b.x, b.z));
  const n = Math.ceil(len / STONE_SAMPLE);
  const levels: number[] = [];
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    const want = hA + (hB - hA) * t + o.hump * Math.sin(Math.PI * t);
    let q = hA + Math.round((want - hA) / STONE_RISE) * STONE_RISE;
    const prev = levels[i - 1];
    if (prev !== undefined) q = Math.max(prev - STONE_RISE, Math.min(prev + STONE_RISE, q));
    levels.push(r2(q));
  }
  const pts = levels.map((lv, i) => ({ x: a.x + (ux * i * len) / n, z: a.z + (uz * i * len) / n, lv }));
  const dug: DugEdit[] = [];
  const add = (x: number, z: number, y: number, radius: number) =>
    dug.push({ x: r2(x), z: r2(z), y: r2(y), radius: r2(radius), kind: 'add' });
  /** Espessura do arco abaixo do piso (m), proporcional à largura. */
  const depth = 1.3 * R;
  for (const p of pts) {
    add(p.x, p.z, p.lv - 0.3 * R - 0.1, R);
    add(p.x, p.z, p.lv - depth, R * 0.9);
  }
  if (o.pillars && n >= 6) {
    for (const t of [1 / 3, 2 / 3]) {
      const p = pts[Math.round(t * n)];
      const floor = groundHeight(level, p.x, p.z);
      const pr = Math.max(1.4, R * 1.15);
      for (let y = p.lv - depth - 1.2; y > floor - 2; y -= pr * 0.8) add(p.x, p.z, y, pr);
    }
  }
  const treads = pts
    .map((p) => ({ x: r2(p.x), z: r2(p.z), y: p.lv, radius: r2(R), kind: 'level' }) as DugEdit)
    .sort((p, q) => (q.y ?? 0) - (p.y ?? 0));
  dug.push(...treads);
  if (o.parapet) {
    // Bloco de mureta: topo a PARAPET_TOP acima do piso, base rente a ele (o "Criar" tem topo reto a 0,3 × raio).
    const pr = 0.6;
    const off = R * 0.85;
    for (let i = 0; i <= n; i++) {
      const p = pts[i];
      for (const side of [-1, 1]) {
        add(p.x - uz * side * off, p.z + ux * side * off, p.lv + PARAPET_TOP - 0.3 * pr, pr);
      }
    }
  }
  return {
    dug,
    walk: pts.map((p) => ({ x: p.x, z: p.z })),
    levels,
    dirs: pts.map(() => ({ x: ux, z: uz })),
    info:
      `ponte de ${len.toFixed(1)} m, ${dug.length} pinceladas, piso mais alto ` +
      `${(Math.max(...levels) - Math.min(hA, hB)).toFixed(1)} m acima da ponta mais baixa`,
  };
}

/** Altura (m) do topo da mureta acima do piso: mais que STEP_HEIGHT, para não se passar por cima andando. */
const PARAPET_TOP = 1;
/** Altura (m) do topo do meio-fio da escada acima do degrau. */
const BORDER_TOP = 0.3;

/** Pontos a cada `step` m ao longo da linha (a última ponta sempre entra), com a direção em cada um. */
export function resamplePath(
  path: { x: number; z: number }[],
  step: number,
): { x: number; z: number; dx: number; dz: number; s: number }[] {
  const out: { x: number; z: number; dx: number; dz: number; s: number }[] = [];
  if (path.length < 2) return out;
  let acc = 0;
  let want = 0;
  for (let i = 1; i < path.length; i++) {
    const p = path[i - 1];
    const q = path[i];
    const seg = Math.hypot(q.x - p.x, q.z - p.z);
    if (seg < 1e-6) continue;
    const dx = (q.x - p.x) / seg;
    const dz = (q.z - p.z) / seg;
    while (want <= acc + seg + 1e-9) {
      const t = want - acc;
      out.push({ x: p.x + dx * t, z: p.z + dz * t, dx, dz, s: want });
      want += step;
    }
    acc += seg;
  }
  const last = path[path.length - 1];
  const tail = out[out.length - 1];
  if (tail && acc - tail.s > step * 0.3) out.push({ x: last.x, z: last.z, dx: tail.dx, dz: tail.dz, s: acc });
  // Direção suavizada (média dos vizinhos): o caminho arrastado à mão tem quinas.
  return out.map((p, i) => {
    const a = out[Math.max(0, i - 2)];
    const b = out[Math.min(out.length - 1, i + 2)];
    const l = Math.hypot(b.x - a.x, b.z - a.z);
    return l > 1e-6 ? { ...p, dx: (b.x - a.x) / l, dz: (b.z - a.z) / l } : p;
  });
}

/**
 * Escada de lajes ao longo de um caminho desenhado na encosta: um degrau a cada STONE_SAMPLE, na altura do chão
 * arredondada para múltiplos de `rise` a partir da ponta de baixo, sem nunca passar de um degrau entre vizinhos.
 * Cada degrau tem apoio maciço (Criar) até o chão e o piso acertado por Aplainar (`level`), aplicados de cima para baixo
 * como nas escadas em espiral de gerar-ilha-camadas.ts; onde a escada fica abaixo do chão, o Aplainar corta a encosta.
 */
export function planStoneStairs(
  level: LevelLayout,
  path: { x: number; z: number }[],
  options: Partial<StairsOptions> = {},
): StonePlan | null {
  const o = clampStairs(options);
  let pts = resamplePath(path, STONE_SAMPLE);
  if (pts.length < 3) return null;
  if (pts[pts.length - 1].s > STAIRS_MAX_LENGTH) return null;
  const R = o.halfWidth;
  const rise = o.rise;
  const sea = level.seaLevel ?? -Infinity;
  let ground = pts.map((p) => Math.max(sea + 0.2, stoneTopAt(level, p.x, p.z)));
  // Começa sempre pela ponta mais baixa (o arredondamento parte dela).
  if (ground[0] > ground[ground.length - 1]) {
    pts = pts.reverse().map((p) => ({ ...p, dx: -p.dx, dz: -p.dz }));
    ground = ground.reverse();
  }
  const h0 = ground[0];
  const n = pts.length;
  // Perfil possível (no máximo um degrau por amostra) mais perto do chão: `up` nunca fica abaixo dele (começa a subir
  // antes de um trecho íngreme, sobre apoio), `down` nunca fica acima (corta a encosta); a média dos dois divide o
  // desnível entre aterro e corte. As pontas ficam no chão.
  const up = ground.map((_, i) => Math.max(...ground.map((g, j) => g - rise * Math.abs(i - j))));
  const down = ground.map((_, i) => Math.min(...ground.map((g, j) => g + rise * Math.abs(i - j))));
  const levels: number[] = [];
  for (let i = 0; i < n; i++) {
    const want = i === 0 ? h0 : i === n - 1 ? ground[i] : (up[i] + down[i]) / 2;
    let q = h0 + Math.round((want - h0) / rise) * rise;
    const prev = levels[i - 1];
    if (prev !== undefined) q = Math.max(prev - rise, Math.min(prev + rise, q));
    levels.push(r2(q));
  }
  const dug: DugEdit[] = [];
  const add = (x: number, z: number, y: number, radius: number) =>
    dug.push({ x: r2(x), z: r2(z), y: r2(y), radius: r2(radius), kind: 'add' });
  for (let i = 0; i < n; i++) {
    const p = pts[i];
    const lv = levels[i];
    // Apoio até um pouco abaixo do chão daqui (onde a escada já está abaixo do chão, nada).
    for (let y = lv - 0.3 * R - 0.1; y > ground[i] - R; y -= R * 0.9) add(p.x, p.z, y, R);
  }
  for (let i = 0; i < n; i++) {
    const p = pts[i];
    // Abaixo do chão, a vala é aberta até o céu (corte de chão reto no piso do degrau): senão o Aplainar deixa um teto.
    for (let y = levels[i] + 0.3 * R; y - 0.3 * R < ground[i] + 0.2; y += R * 0.9) {
      dug.push({ x: r2(p.x), z: r2(p.z), y: r2(y), radius: r2(R) });
    }
  }
  const treads = pts
    .map((p, i) => ({ x: r2(p.x), z: r2(p.z), y: levels[i], radius: r2(R), kind: 'level' }) as DugEdit)
    .map((t, i) => ({ t, i }))
    .sort((p, q) => (q.t.y ?? 0) - (p.t.y ?? 0) || q.i - p.i)
    .map((e) => e.t);
  dug.push(...treads);
  if (o.borders) {
    // O piso de cada degrau fica à frente do centro (o de baixo corta o começo dele): o meio-fio acompanha.
    const br = 0.45;
    const off = R * 0.9;
    for (let i = 0; i < pts.length; i++) {
      const p = pts[i];
      const lead = i === 0 ? 0 : Math.max(0, R - STONE_SAMPLE / 2);
      const cx = p.x + p.dx * lead;
      const cz = p.z + p.dz * lead;
      for (const side of [-1, 1])
        add(cx - p.dz * side * off, cz + p.dx * side * off, levels[i] + BORDER_TOP - 0.3 * br, br);
    }
  }
  const climb = Math.max(...levels) - Math.min(...levels);
  return {
    dug,
    walk: pts.map((p) => ({ x: p.x, z: p.z })),
    levels,
    dirs: pts.map((p) => ({ x: p.dx, z: p.dz })),
    info: `escada de ${pts[pts.length - 1].s.toFixed(1)} m, ${Math.round(climb / rise)} degraus de ${rise.toFixed(2)} m (sobe ${climb.toFixed(1)} m), ${dug.length} pinceladas`,
  };
}

/**
 * Nível com as pinceladas do plano somadas ao fim de `dug`. Com `near`, só entram as pinceladas que já existiam até
 * `near` m da obra: a conferência anda só por ali, e a física percorre todas as pinceladas a cada consulta.
 */
export function levelWithPlan(level: LevelLayout, plan: StonePlan, near?: number): LevelLayout {
  let base = level.dug ?? [];
  if (near !== undefined) {
    const xs = plan.walk.map((p) => p.x);
    const zs = plan.walk.map((p) => p.z);
    const minX = Math.min(...xs) - near;
    const maxX = Math.max(...xs) + near;
    const minZ = Math.min(...zs) - near;
    const maxZ = Math.max(...zs) + near;
    base = base.filter((d) => d.x >= minX && d.x <= maxX && d.z >= minZ && d.z <= maxZ);
  }
  return { ...level, dug: [...base, ...plan.dug] };
}

export interface WalkResult {
  ok: boolean;
  /** Onde o boneco parou quando não chegou (x, y, z). */
  stuck?: { x: number; y: number; z: number };
}

/** Anda pelos pontos com a física do jogo (applyInput, 60 passos por segundo). */
function walkAlong(level: LevelLayout, pts: { x: number; z: number }[], start: { x: number; z: number }): WalkResult {
  const s: MoveState = {
    x: start.x,
    z: start.z,
    y: stoneTopAt(level, start.x, start.z),
    vy: 0,
    grounded: true,
    yaw: 0,
    pitch: 0,
  };
  let seq = 0;
  for (const p of pts) {
    let reached = false;
    for (let f = 0; f < 240; f++) {
      const dx = p.x - s.x;
      const dz = p.z - s.z;
      if (Math.hypot(dx, dz) < 0.7) {
        reached = true;
        break;
      }
      const input: PlayerInput = {
        seq: seq++,
        forward: 1,
        right: 0,
        jump: false,
        sprint: false,
        yaw: Math.atan2(dx, dz),
        pitch: 0,
        dt: 1 / 60,
      };
      applyInput(s, input, 1 / 60, level);
    }
    if (!reached) return { ok: false, stuck: { x: s.x, y: s.y, z: s.z } };
  }
  return { ok: true };
}

/**
 * Confere a obra andando de uma ponta à outra e de volta, com a física do jogo. `level` já deve ter as pinceladas do
 * plano (levelWithPlan). Começa 2 m antes de cada ponta e termina 2 m depois.
 */
export function checkWalk(level: LevelLayout, plan: StonePlan): { go: WalkResult; back: WalkResult } {
  const w = plan.walk;
  const first = w[0];
  const last = w[w.length - 1];
  const d0 = plan.dirs[0];
  const d1 = plan.dirs[plan.dirs.length - 1];
  // Começa e termina 2 m além das pontas, se lá o chão está a um degrau da obra (ponta na beira d'água ou de um
  // penhasco: começa na própria ponta).
  const outside = (p: { x: number; z: number }, d: { x: number; z: number }, k: number, lv: number) => {
    const q = { x: p.x + d.x * 2 * k, z: p.z + d.z * 2 * k };
    const top = stoneTopAt(level, q.x, q.z);
    const sea = level.seaLevel ?? -Infinity;
    return Math.abs(top - lv) <= STEP_HEIGHT && top > sea + 0.1 ? q : p;
  };
  const before = outside(first, d0, -1, plan.levels[0]);
  const after = outside(last, d1, 1, plan.levels[plan.levels.length - 1]);
  // Um ponto a cada ~2 m basta (o boneco anda em linha reta entre eles).
  const sparse = w.filter((_, i) => i % 3 === 0 || i === w.length - 1);
  const go = walkAlong(level, [...sparse, after], before);
  const back = walkAlong(level, [...sparse].reverse().concat(before), after);
  return { go, back };
}
