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
/** Vão mínimo (m) para a ponte ganhar pilares (ficam a um terço e dois terços do vão, pelo menos 5 m um do outro). */
export const PILLAR_MIN_SPAN = 15;

/** Material da ponte: pedra em arco, madeira sobre cavaletes ou suspensa por cordas. */
export type BridgeMaterial = 'stone' | 'wood' | 'rope';
export const BRIDGE_MATERIALS: readonly BridgeMaterial[] = ['stone', 'wood', 'rope'];

export interface BridgeOptions {
  material: BridgeMaterial;
  /** Meia largura do tabuleiro (m). */
  halfWidth: number;
  /** Quanto o meio do arco sobe acima da reta entre as pontas (m). Na ponte suspensa o piso cede sozinho. */
  hump: number;
  /** Pedra: dois pilares até o fundo, a um terço e a dois terços do vão. Madeira: pernas até o chão. */
  pillars: boolean;
  /** Mureta de pedra (madeira: postes e corda) nas duas beiras; segura o jogador. A suspensa sempre tem cordas. */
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

export const DEFAULT_BRIDGE: BridgeOptions = {
  material: 'stone',
  halfWidth: 1.7,
  hump: 2,
  pillars: true,
  parapet: true,
};
/** Maior altura do arco da ponte de madeira (m): o piso é uma rampa lisa, não degraus. */
export const WOOD_HUMP_MAX = 3;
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
  /** Começo do `group` das pinceladas (o editor acrescenta a hora): `ponte`, `ponte-madeira`, `ponte-corda`, `escada`. */
  prefix?: string;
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
  const material = BRIDGE_MATERIALS.includes(o.material as BridgeMaterial) ? o.material! : DEFAULT_BRIDGE.material;
  return {
    material,
    halfWidth: clampNum(o.halfWidth ?? DEFAULT_BRIDGE.halfWidth, STONE_HALF_WIDTH_MIN, STONE_HALF_WIDTH_MAX),
    hump: clampNum(o.hump ?? DEFAULT_BRIDGE.hump, 0, material === 'stone' ? 8 : WOOD_HUMP_MAX),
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
  if (o.material !== 'stone') return planWoodBridge(level, a, b, o);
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
  // Pilares só em vão longo: numa ponte curta os dois ficam colados e viram um muro até o fundo.
  if (o.pillars && len >= PILLAR_MIN_SPAN) {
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
    prefix: 'ponte',
  };
}

// Ponte de madeira e ponte suspensa: o piso é uma fileira de caixas finas (pincelada `box`, tábuas com topo inclinado)
// ao longo do vão, então se anda numa rampa lisa e não há rocha embaixo do piso. Guarda-corpo, cordas e pernas também
// são caixas. O modelo (client/src/game/WoodBridge.ts) é montado a partir delas.

/** Comprimento (m) de cada caixa do piso. */
const WOOD_SAMPLE = 0.5;
/** Espessura (m) do piso para a física: pelo menos SLIVER_THICKNESS (terrain.ts), senão a laje vira "lasca". */
export const WOOD_DECK_THICK = 0.55;
/** Quanto (m) o piso entra na terra além de cada ponta. */
export const WOOD_DECK_OVERLAP = 0.4;
/** Topo da parede invisível das beiras acima do piso (m): acima de MANTLE_MAX_HEIGHT, para não se subir nela. */
export const WOOD_RAIL_TOP = 1.5;
/** Largura (m) da parede das beiras e quanto dela fica para dentro do piso: a física para o centro do corpo na face
 * de dentro, então ela fica a ~PLAYER_RADIUS da corda e o corpo não a atravessa. */
const WOOD_RAIL_T = 0.4;
const WOOD_RAIL_IN = 0.3;
/** Comprimento (m) de cada trecho da parede das beiras. */
const WOOD_RAIL_SEG = 2;
/** Distância (m) entre as pernas da ponte de madeira. */
export const WOOD_LEG_SPACING = 2.5;
/** Meia seção (m) das pernas. */
export const WOOD_LEG_HALF = 0.13;
/** As pernas ficam logo para dentro da beira do piso. */
export const WOOD_LEG_INSET = 0.15;
/** Quanto (m) o piso da ponte suspensa cede no meio, por metro de vão (até WOOD_SAG_MAX). */
const WOOD_SAG_PER_M = 0.05;
const WOOD_SAG_MAX = 3;
/** Os pórticos da ponte suspensa ficam fora das pontas do piso; a parede das beiras vai até eles. */
export const ROPE_GATE_OUT = 0.45;

/** Altura do piso de madeira em t (0 a 1) de A para B. */
function woodProfile(o: BridgeOptions, len: number, hA: number, hB: number): (t: number) => number {
  const bend = o.material === 'rope' ? -Math.min(WOOD_SAG_MAX, len * WOOD_SAG_PER_M) : o.hump;
  return (t) => hA + (hB - hA) * t + bend * Math.sin(Math.PI * t);
}

/**
 * Pinceladas da ponte de madeira ou suspensa entre A (altura hA) e B (hB). `floorAt` dá o chão (ou o fundo da água)
 * debaixo de cada perna. Função pura: a página de teste do modelo usa sem mapa.
 */
export function woodBridgeDug(
  a: { x: number; z: number },
  b: { x: number; z: number },
  hA: number,
  hB: number,
  options: Partial<BridgeOptions>,
  floorAt: (x: number, z: number) => number,
  /** Altura mínima do piso (a água: a suspensa cede, mas não afunda). */
  minY = -Infinity,
): { dug: DugEdit[]; pts: { x: number; z: number; lv: number }[]; ux: number; uz: number; len: number } {
  const o = clampBridge(options);
  const len = Math.hypot(b.x - a.x, b.z - a.z);
  const ux = (b.x - a.x) / len;
  const uz = (b.z - a.z) / len;
  const R = o.halfWidth;
  const yaw = Math.round(Math.atan2(ux, uz) * 1000) / 1000;
  const curve = woodProfile(o, len, hA, hB);
  // O piso nunca entra no chão (perto das pontas o barranco pode descer mais devagar que a ponte) nem na água.
  const y = (t: number) => {
    const x = a.x + (b.x - a.x) * t;
    const z = a.z + (b.z - a.z) * t;
    return Math.max(curve(t), minY, floorAt(x, z) + 0.03);
  };
  const n = Math.max(2, Math.ceil(len / WOOD_SAMPLE));
  const pts = Array.from({ length: n + 1 }, (_, i) => ({
    x: a.x + (ux * i * len) / n,
    z: a.z + (uz * i * len) / n,
    lv: r2(y(i / n)),
  }));
  const at = (u: number) => ({ x: a.x + ux * u, z: a.z + uz * u });
  const dug: DugEdit[] = [];
  /** Caixa de u0 a u1 ao longo da ponte, deslocada `side` m de lado, com o topo indo de y0 a y1. */
  const box = (u0: number, u1: number, side: number, hw: number, y0: number, y1: number, thick: number) => {
    const c = at((u0 + u1) / 2);
    dug.push({
      x: r2(c.x - uz * side),
      z: r2(c.z + ux * side),
      y: Math.round(((y0 + y1) / 2) * 1000) / 1000,
      radius: r2(hw),
      length: Math.round(((u1 - u0) / 2) * 1000) / 1000,
      height: r2(thick),
      yaw,
      delta: Math.round(((y1 - y0) / (u1 - u0)) * 10000) / 10000,
      kind: 'box',
    });
  };
  // Piso: uma caixa entre cada par de amostras; a primeira e a última entram um pouco na terra.
  for (let i = 0; i < n; i++) {
    const u0 = (i * len) / n;
    const u1 = ((i + 1) * len) / n;
    const y0 = y(i / n);
    const y1 = y((i + 1) / n);
    const k = (y1 - y0) / (u1 - u0);
    const e0 = i === 0 ? WOOD_DECK_OVERLAP : 0;
    const e1 = i === n - 1 ? WOOD_DECK_OVERLAP : 0;
    box(u0 - e0, u1 + e1, 0, R, y0 - k * e0, y1 + k * e1, WOOD_DECK_THICK);
  }
  // Pernas (madeira): pares a cada WOOD_LEG_SPACING, só onde o chão está bem abaixo do piso.
  if (o.material === 'wood' && o.pillars) {
    const m = Math.max(1, Math.round(len / WOOD_LEG_SPACING));
    for (let k = 1; k < m; k++) {
      const u = (k * len) / m;
      const top = y(u / len) - WOOD_DECK_THICK;
      for (const side of [-1, 1]) {
        const off = side * (R - WOOD_LEG_INSET);
        const c = at(u);
        const bottom = floorAt(c.x - uz * off, c.z + ux * off) - 0.3;
        if (top - bottom < 1) continue;
        box(u - WOOD_LEG_HALF, u + WOOD_LEG_HALF, off, WOOD_LEG_HALF, top, top, Math.min(60, top - bottom));
      }
    }
  }
  // Beiras: parede invisível na beira do piso, do fundo do piso até WOOD_RAIL_TOP acima dele (na suspensa, até os
  // pórticos).
  if (o.material === 'rope' || o.parapet) {
    const out = o.material === 'rope' ? ROPE_GATE_OUT : 0;
    const from = -out;
    const to = len + out;
    const m = Math.max(1, Math.round((to - from) / WOOD_RAIL_SEG));
    const yAt = (u: number) => y(Math.min(1, Math.max(0, u / len)));
    for (let k = 0; k < m; k++) {
      const u0 = from + ((to - from) * k) / m;
      const u1 = from + ((to - from) * (k + 1)) / m;
      // Topo na corda entre as pontas do trecho; a parte de baixo desce o bastante para cobrir a curva do piso.
      let dip = 0;
      for (let q = 0; q <= 8; q++) {
        const u = u0 + ((u1 - u0) * q) / 8;
        dip = Math.max(
          dip,
          yAt(u0) + ((yAt(u1) - yAt(u0)) * q) / 8 - yAt(u),
          yAt(u) - yAt(u0) - ((yAt(u1) - yAt(u0)) * q) / 8,
        );
      }
      for (const side of [-1, 1])
        box(
          u0,
          u1,
          side * (R - WOOD_RAIL_IN + WOOD_RAIL_T / 2),
          WOOD_RAIL_T / 2,
          yAt(u0) + WOOD_RAIL_TOP,
          yAt(u1) + WOOD_RAIL_TOP,
          WOOD_RAIL_TOP + WOOD_DECK_THICK + dip,
        );
    }
  }
  return { dug, pts, ux, uz, len };
}

function planWoodBridge(
  level: LevelLayout,
  a: { x: number; z: number },
  b: { x: number; z: number },
  o: BridgeOptions,
): StonePlan | null {
  const len = Math.hypot(b.x - a.x, b.z - a.z);
  if (!(len >= 2) || len > BRIDGE_MAX_SPAN) return null;
  const sea = level.seaLevel ?? -Infinity;
  const hA = Math.max(sea + 0.2, stoneTopAt(level, a.x, a.z));
  const hB = Math.max(sea + 0.2, stoneTopAt(level, b.x, b.z));
  const { dug, pts, ux, uz } = woodBridgeDug(a, b, hA, hB, o, (x, z) => stoneTopAt(level, x, z), sea + 0.3);
  const levels = pts.map((p) => p.lv);
  const name = o.material === 'rope' ? 'ponte suspensa' : 'ponte de madeira';
  return {
    dug,
    walk: pts.map((p) => ({ x: p.x, z: p.z })),
    levels,
    dirs: pts.map(() => ({ x: ux, z: uz })),
    info:
      `${name} de ${len.toFixed(1)} m, ${dug.length} pinceladas, ` +
      `${(Math.max(...levels) - Math.min(...levels)).toFixed(1)} m entre o ponto mais baixo e o mais alto do piso`,
    prefix: o.material === 'rope' ? 'ponte-corda' : 'ponte-madeira',
  };
}

/** Ponte de pedra lida de volta das pinceladas gravadas (para o cliente desenhar o modelo no lugar dos voxels). */
export interface BridgeShape {
  group: string;
  material: BridgeMaterial;
  /**
   * Pontos do piso de uma ponta à outra, em ordem, com a altura do degrau. Madeira: o centro de cada caixa do piso, com
   * o topo (`lv`), a inclinação (`k`) e o meio comprimento (`hl`).
   */
  pts: { x: number; z: number; lv: number; k?: number; hl?: number }[];
  /** Meia largura do tabuleiro (m). */
  halfWidth: number;
  /** Direção (unitária) de A para B. */
  ux: number;
  uz: number;
  parapet: boolean;
  /** Pilares: índice do ponto do piso e altura da base (m). */
  pillars: { at: number; bottom: number; radius: number }[];
  /** Madeira: pernas (distância ao longo da ponte a partir de pts[0], lado em m e altura da base). */
  legs?: { u: number; side: number; bottom: number }[];
}

/** Material da ponte pelo nome do grupo. */
export function bridgeMaterialOf(group: string): BridgeMaterial {
  return group.startsWith('ponte-corda-') ? 'rope' : group.startsWith('ponte-madeira-') ? 'wood' : 'stone';
}

/** Ponte de madeira ou suspensa remontada das caixas gravadas (ver woodBridgeDug). */
function woodFromDug(group: string, list: DugEdit[]): BridgeShape | null {
  const boxes = list.filter((d) => d.kind === 'box' && d.radius);
  const deck = boxes.filter((d) => d.radius! >= 0.5 && (d.height ?? 0) <= WOOD_DECK_THICK + 0.01);
  if (deck.length < 2) return null;
  // As caixas apontam de A para B (yaw) e a primeira gravada é a da ponta A.
  const yaw = deck[0].yaw ?? 0;
  const ux = Math.sin(yaw);
  const uz = Math.cos(yaw);
  const proj = (d: { x: number; z: number }) => d.x * ux + d.z * uz;
  const pts = [...deck]
    .sort((p, q) => proj(p) - proj(q))
    .map((d) => ({ x: d.x, z: d.z, lv: d.y ?? 0, k: d.delta ?? 0, hl: d.length ?? WOOD_SAMPLE / 2 }));
  const R = deck[0].radius!;
  const p0 = pts[0];
  const legs: { u: number; side: number; bottom: number }[] = [];
  let parapet = false;
  for (const d of boxes) {
    if (deck.includes(d)) continue;
    const du = (d.x - p0.x) * ux + (d.z - p0.z) * uz;
    const dv = -(d.x - p0.x) * uz + (d.z - p0.z) * ux;
    if (d.radius! < WOOD_LEG_HALF + 0.01 && (d.length ?? 0) < WOOD_LEG_HALF + 0.01)
      legs.push({ u: du, side: dv, bottom: (d.y ?? 0) - (d.height ?? 0) });
    else parapet = true;
  }
  return { group, material: bridgeMaterialOf(group), pts, halfWidth: R, ux, uz, parapet, pillars: [], legs };
}

/** Grupo de pinceladas de ponte (`ponte-…`). */
export const isBridgeGroup = (group: string | undefined) => !!group && group.startsWith('ponte-');

/**
 * Remonta as pontes a partir de `dug`: os pisos são as pinceladas `level` da obra, a mureta são os blocos de raio
 * 0,6 e os pilares, as bolas grandes bem abaixo do piso (ver planStoneBridge).
 */
export function bridgesFromDug(dug: DugEdit[] | undefined): BridgeShape[] {
  const groups = new Map<string, DugEdit[]>();
  for (const d of dug ?? []) {
    if (!isBridgeGroup(d.group)) continue;
    let g = groups.get(d.group!);
    if (!g) groups.set(d.group!, (g = []));
    g.push(d);
  }
  const out: BridgeShape[] = [];
  for (const [group, list] of groups) {
    if (bridgeMaterialOf(group) !== 'stone') {
      const w = woodFromDug(group, list);
      if (w) out.push(w);
      continue;
    }
    const treads = list.filter((d) => d.kind === 'level' && d.radius);
    if (treads.length < 2) continue;
    // Direção: entre os dois pisos mais distantes.
    let best = 0;
    let a = treads[0];
    let b = treads[1];
    for (const p of treads)
      for (const q of treads) {
        const dd = (p.x - q.x) ** 2 + (p.z - q.z) ** 2;
        if (dd > best) [best, a, b] = [dd, p, q];
      }
    const len = Math.sqrt(best) || 1;
    let ux = (b.x - a.x) / len;
    let uz = (b.z - a.z) / len;
    // A ponta A é a primeira gravada (mesma ordem do plano), para o desenho não depender do sorteio acima.
    const first = list.find((d) => d.kind === 'level');
    if (first && (first.x - a.x) * ux + (first.z - a.z) * uz > len / 2) [ux, uz] = [-ux, -uz];
    const proj = (d: DugEdit) => d.x * ux + d.z * uz;
    const pts = [...treads].sort((p, q) => proj(p) - proj(q)).map((d) => ({ x: d.x, z: d.z, lv: d.y ?? 0 }));
    const R = treads[0].radius!;
    const depth = 1.3 * R;
    const parapet = list.some((d) => d.kind === 'add' && d.radius === 0.6);
    // Pilares: bolas grandes abaixo do corpo do arco, juntadas pelo ponto do piso mais perto.
    const pil = new Map<number, { at: number; bottom: number; radius: number }>();
    for (const d of list) {
      if (d.kind !== 'add' || !d.radius || d.radius < 1.4) continue;
      let at = 0;
      let dist = Infinity;
      pts.forEach((p, i) => {
        const e = Math.hypot(p.x - d.x, p.z - d.z);
        if (e < dist) [dist, at] = [e, i];
      });
      if (dist > 0.3 || (d.y ?? 0) > pts[at].lv - depth - 0.5) continue;
      const bottom = (d.y ?? 0) - d.radius;
      const cur = pil.get(at);
      if (!cur || bottom < cur.bottom) pil.set(at, { at, bottom, radius: d.radius });
    }
    out.push({ group, material: 'stone', pts, halfWidth: R, ux, uz, parapet, pillars: [...pil.values()] });
  }
  return out;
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
    prefix: 'escada',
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
