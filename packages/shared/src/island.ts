// Camada 1: ilha flutuante low poly (referência: ilha quadrada com praça circular no centro, rio em anel com
// pontes, montanhas com cachoeira ao fundo, palmeiras, cristais de âmbar, torres e ruínas).
// Tudo gerado por código a partir de fórmulas fixas, então cliente e servidor chegam ao mesmo relevo.

import type { CircleCollider, Heightmap } from './level.ts';

const CELL = 1;
const MIN_X = -100;
const MIN_Z = -100;
const COLS = 201;
const ROWS = 201;

/** Meia-largura (m) da ilha; o contorno é um quadrado arredondado que ondula. */
const HALF = 88;
/** Raio da praça central e do rio em anel. */
const PLAZA_RADIUS = 14;
const RING_RADIUS = 36;
const RING_HALF_WIDTH = 3.6;

const MOUNTAINS = [
  { x: 0, z: -72, h: 27, s: 14 },
  { x: -66, z: -62, h: 16, s: 11 },
  { x: 66, z: -62, h: 16, s: 11 },
];
const HILLS = [
  { x: -64, z: 56, r: 12, h: 3.5 },
  { x: 62, z: 50, r: 10, h: 3 },
  { x: 76, z: -8, r: 9, h: 2.5 },
  { x: -76, z: 4, r: 9, h: 2.5 },
];

/** Portal: na ilha do centro, ao norte da praça, de frente para o ponto de nascimento. */
const PORTAL = { x: 0, z: -23, yaw: 0 };

/** Pontes de madeira sobre o rio em anel (norte, sul, leste e oeste). */
const BRIDGE_ANGLES = [0, Math.PI / 2, Math.PI, -Math.PI / 2];
/** Canais que saem do anel até lagoas nos cantos. */
const DIAGONALS = [
  { dx: Math.SQRT1_2, dz: Math.SQRT1_2 },
  { dx: -Math.SQRT1_2, dz: Math.SQRT1_2 },
  { dx: Math.SQRT1_2, dz: -Math.SQRT1_2 },
  { dx: -Math.SQRT1_2, dz: -Math.SQRT1_2 },
];
const CHANNEL_END = 56;
const POND = { at: 62, radius: 8 };

/** Raio relativo da ilha em (x, z): < 1 é terra. Quadrado de cantos arredondados com contorno irregular. */
function islandRadius(x: number, z: number): number {
  const a = Math.atan2(z, x);
  const wobble = 1 + 0.035 * Math.sin(5 * a + 0.7) + 0.025 * Math.sin(9 * a + 2.1) + 0.015 * Math.sin(17 * a);
  const s = (Math.abs(x / HALF) ** 4 + Math.abs(z / HALF) ** 4) ** 0.25;
  return s / wobble;
}

function smooth(t: number): number {
  const c = Math.min(1, Math.max(0, t));
  return c * c * (3 - 2 * c);
}

/** Ruído suave barato: soma de senos, sem estado. */
function wave(x: number, z: number): number {
  return Math.sin(x * 0.13 + 1.3) * Math.sin(z * 0.11) * 0.5 + Math.sin(x * 0.31 + z * 0.23) * 0.2;
}

/** Distância de (x, z) ao segmento de a até b. */
function segmentDistance(x: number, z: number, ax: number, az: number, bx: number, bz: number): number {
  const vx = bx - ax;
  const vz = bz - az;
  const t = Math.min(1, Math.max(0, ((x - ax) * vx + (z - az) * vz) / (vx * vx + vz * vz)));
  return Math.hypot(x - (ax + vx * t), z - (az + vz * t));
}

/** Quão "dentro da água" é o ponto: < 1 é água; cresce com a distância da margem (rio em anel, canais e lagoas). */
function waterFactor(x: number, z: number): number {
  let t = Math.abs(Math.hypot(x, z) - RING_RADIUS) / RING_HALF_WIDTH;
  for (const d of DIAGONALS) {
    t = Math.min(
      t,
      segmentDistance(x, z, d.dx * RING_RADIUS, d.dz * RING_RADIUS, d.dx * CHANNEL_END, d.dz * CHANNEL_END) / 2.6,
    );
    t = Math.min(t, Math.hypot(x - d.dx * POND.at, z - d.dz * POND.at) / POND.radius);
  }
  return t;
}

/** Ponte (madeira) sobre o anel: faixa estreita de cada ponte, atravessando a água. */
function onBridge(x: number, z: number): boolean {
  const r = Math.hypot(x, z);
  if (Math.abs(r - RING_RADIUS) > RING_HALF_WIDTH + 2.2) return false;
  const a = Math.atan2(z, x);
  return BRIDGE_ANGLES.some((b) => r * Math.abs(Math.sin(a - b)) < 1.9 && Math.cos(a - b) > 0);
}

/** Caminhos de terra do centro às pontes e das pontes para fora. */
function onPath(x: number, z: number): boolean {
  const r = Math.hypot(x, z);
  if (r < PLAZA_RADIUS || r > 70) return false;
  const a = Math.atan2(z, x);
  return BRIDGE_ANGLES.some((b) => r * Math.abs(Math.sin(a - b)) < 1.5 && Math.cos(a - b) > 0);
}

/** Altura do chão em metros (antes de virar centímetros). */
function heightAt(x: number, z: number, d: number): number {
  let h = 0.4 + wave(x, z) * 0.5;
  // Beirada da ilha: leve queda antes do penhasco.
  h -= 0.6 * smooth((d - 0.93) / 0.07);
  for (const m of MOUNTAINS) {
    const rm = Math.hypot(x - m.x, z - m.z);
    h += m.h * Math.exp(-((rm / m.s) ** 2)) * (1 + 0.12 * Math.sin(x * 0.7) * Math.sin(z * 0.6));
  }
  for (const hill of HILLS) h += hill.h * Math.exp(-((Math.hypot(x - hill.x, z - hill.z) / hill.r) ** 2));
  // Água: bacia suave com margem em rampa.
  const wt = waterFactor(x, z);
  if (wt < 1.5) {
    const k = smooth((wt - 0.85) / 0.6);
    h = h * k + (-0.9 + 0.5 * wt * wt) * (1 - k);
  }
  // Praça central e ilha do portal: planas.
  const flat = (cx: number, cz: number, r: number) => smooth((Math.hypot(x - cx, z - cz) - r) / 6);
  h = 0.3 + (h - 0.3) * Math.min(flat(0, 0, PLAZA_RADIUS), flat(PORTAL.x, PORTAL.z, 5));
  if (onBridge(x, z)) h = 0.38;
  return h;
}

function surfaceAt(x: number, z: number, d: number, h: number): string {
  if (d >= 1) return '.';
  if (onBridge(x, z)) return 'b';
  if (waterFactor(x, z) < 0.95) return 'w';
  if (Math.hypot(x, z) < PLAZA_RADIUS + 0.5 || Math.hypot(x - PORTAL.x, z - PORTAL.z) < 5) return 'p';
  if (onPath(x, z)) return 'd';
  if (d > 0.955 && wave(x * 2, z * 2) > 0.12) return 'p'; // praias esparsas na beirada
  if (h > 6.5) return 'r';
  return 'g';
}

function buildIsland(): Heightmap & { surface: string; portal: { x: number; z: number; yaw: number } } {
  const data = new Array<number>(COLS * ROWS);
  const chars: string[] = new Array<string>(COLS * ROWS);
  for (let j = 0; j < ROWS; j++) {
    for (let i = 0; i < COLS; i++) {
      const x = MIN_X + i * CELL;
      const z = MIN_Z + j * CELL;
      const d = islandRadius(x, z);
      const h = d >= 1 ? 0 : heightAt(x, z, d);
      data[j * COLS + i] = Math.round(h * 100);
      chars[j * COLS + i] = surfaceAt(x, z, d, h);
    }
  }
  return {
    cell: CELL,
    cols: COLS,
    rows: ROWS,
    minX: MIN_X,
    minZ: MIN_Z,
    scale: 1,
    offset: [0, 0, 0],
    data,
    surface: chars.join(''),
    portal: PORTAL,
  };
}

export const ISLAND_TERRAIN = buildIsland();
export const ISLAND_PLAZA_RADIUS = PLAZA_RADIUS;

function rng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Manchas de floresta: onde a densidade de árvores é alta. */
const FORESTS = [
  { x: -58, z: 44, r: 26 },
  { x: 58, z: 44, r: 24 },
  { x: -72, z: -10, r: 18 },
  { x: 72, z: -6, r: 18 },
  { x: -34, z: -50, r: 14 },
  { x: 34, z: -50, r: 14 },
  { x: 0, z: 68, r: 18 },
  { x: -27, z: -20, r: 9 },
  { x: 26, z: 22, r: 9 },
];

/** Estruturas de cenário em lugares fixos: [tipo, x, z]. Pontos que caírem na água ou na encosta são descartados. */
const LANDMARKS: [string, number, number][] = [
  ['tower', -24, 25],
  ['tower', 58, 22],
  ['tower', -62, -24],
  ['tower', 40, -46],
  ['ruin', 21, -7],
  ['ruin', -22, -9],
  ['ruin', 22, 13],
  ['ruin', -20, 17],
  ['ruin', -70, -44],
  ['ruin', 68, -40],
  ['ruin', 0, 58],
  ['hut', -68, 12],
  ['hut', -58, 18],
  ['hut', 62, -8],
  ['hut', 66, 36],
  ['hut', -52, 52],
  ['hut', 42, 60],
  ['hut', -44, 36],
  ['crystal', -40, -48],
  ['crystal', 12, -52],
  ['crystal', -14, -34],
  ['crystal', 52, -24],
  ['crystal', -56, -4],
  ['crystal', 70, 18],
  ['crystal', -50, 60],
  ['crystal', 20, 40],
  ['crystal', -34, 44],
  ['crystal', 50, 64],
];

/** Tamanho (raio, altura) do colisor de cada estrutura. */
const LANDMARK_SIZE: Record<string, [number, number]> = {
  tower: [1.3, 7],
  ruin: [1.4, 2.4],
  hut: [1.8, 2.6],
  crystal: [0.85, 2.5],
};

/** Linha da grade (ponto mais próximo) para ler superfície e altura. */
function cellOf(x: number, z: number): number {
  const i = Math.round((x - MIN_X) / CELL);
  const j = Math.round((z - MIN_Z) / CELL);
  return j * COLS + i;
}

/** Árvores, pedras e estruturas da ilha, com semente fixa: florestas de palmeiras em manchas, pinheiros nas encostas. */
function scatter() {
  const random = rng(2024);
  const trees: CircleCollider[] = [];
  const rocks: CircleCollider[] = [];
  const hm = ISLAND_TERRAIN;
  const free = (x: number, z: number, wet = 2) => {
    const k = cellOf(x, z);
    const surf = hm.surface[k];
    return (surf === 'g' || surf === 'p' || surf === 'd') && waterFactor(x, z) > wet && hm.data[k] / 100 < 6;
  };

  for (const [kind, x, z] of LANDMARKS) {
    if (!free(x, z, 2.2)) continue;
    const [radius, height] = LANDMARK_SIZE[kind];
    rocks.push({ x, z, radius, height, yaw: random() * Math.PI * 2, kind });
  }

  for (let tries = 0; tries < 9000 && trees.length < 420; tries++) {
    const x = MIN_X + 6 + random() * (COLS - 13);
    const z = MIN_Z + 6 + random() * (ROWS - 13);
    const k = cellOf(x, z);
    if (hm.surface[k] !== 'g' && hm.surface[k] !== 'r') continue;
    const h = hm.data[k] / 100;
    if (hm.surface[k] === 'r' || h > 9) continue;
    if (waterFactor(x, z) < 1.5 || Math.hypot(x, z) < PLAZA_RADIUS + 3) continue;
    if (Math.hypot(x - PORTAL.x, z - PORTAL.z) < 7 || onPath(x, z) || onBridge(x, z)) continue;
    const near = FORESTS.reduce((m, f) => Math.max(m, 1 - Math.hypot(x - f.x, z - f.z) / f.r), 0);
    if (random() > 0.03 + near * 0.95) continue;
    if (trees.some((t) => Math.hypot(t.x - x, t.z - z) < 2.6)) continue;
    if (rocks.some((r) => Math.hypot(r.x - x, r.z - z) < r.radius + 1.5)) continue;
    const scale = 0.85 + random() * 0.5;
    const kind = h > 3.4 ? 'pine' : random() < 0.62 ? 'palm' : random() < 0.8 ? 'broadleaf' : 'pine';
    trees.push({ x, z, radius: 0.8 * scale, height: 8 * scale, yaw: random() * Math.PI * 2, kind });
  }

  const rockKinds = ['balance', 'wedge', 'pebbles', 'arch'];
  for (let tries = 0; tries < 3000 && rocks.length < LANDMARKS.length + 16; tries++) {
    const x = MIN_X + 4 + random() * (COLS - 9);
    const z = MIN_Z + 4 + random() * (ROWS - 9);
    if (!free(x, z, 1.6)) continue;
    const k = cellOf(x, z);
    const onEdge = islandRadius(x, z) > 0.9;
    const onSlope = hm.data[k] / 100 > 3 && hm.data[k] / 100 < 6;
    if (!onEdge && !onSlope) continue;
    if (Math.hypot(x, z) < PLAZA_RADIUS + 4 || rocks.some((r) => Math.hypot(r.x - x, r.z - z) < 8)) continue;
    if (trees.some((t) => Math.hypot(t.x - x, t.z - z) < 3)) continue;
    const size = 1.1 + random() * 1.3;
    rocks.push({
      x,
      z,
      radius: size,
      height: size * 1.1,
      yaw: random() * Math.PI * 2,
      kind: rockKinds[Math.floor(random() * rockKinds.length)],
    });
  }
  return { trees, rocks };
}

export const ISLAND_SCATTER = scatter();
