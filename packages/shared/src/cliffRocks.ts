import { SLOPE_DEG } from './constants.ts';
import type { LevelLayout } from './level.ts';
import { groundHeight } from './terrain.ts';

/**
 * Rochas desenhadas nos paredões da Camada 1: na faixa "paredão" de inclinação (acima de SLOPE_DEG.cascalho, a mesma
 * regra da textura) o volume de voxels vira lajes de pedra empilhadas em camadas (estilo anime de mundo aberto: face
 * quase em pé, topo plano onde a grama aparece, emenda funda entre uma camada e a outra).
 *
 * Cada laje é um pedaço de camada (estrato) dentro de uma coluna de Voronoi no chão (LAYER_H × BLOCK_W). As camadas
 * são quase horizontais (ondulam devagar pela ilha e um pouco de coluna para coluna) e têm espessuras diferentes. A
 * laje tem uma face da frente mais em pé que o relevo (LEAN), apoiada no ponto do paredão na altura do meio dela, e
 * o topo plano no limite da camada de cima; como a camada de cima tem a face mais para trás, sobra um degrau.
 *
 * A física usa a mesma conta (cliffBaseSpans em terrain.ts): colisão, câmera e desenho batem. As lajes somem perto do
 * topo (onde se pisa na beira) e do pé do paredão (onde se anda encostado), e saem no máximo ROCK_OUT do relevo.
 *
 * Tudo depende só da posição no mundo (e de groundHeight): pedaços vizinhos calculam o mesmo valor na emenda.
 */

/** Desliga as lajes (em dev, `?rochas=0` no cliente, para comparar; a física do cliente fica igual ao desenho). */
let OFF = false;
export function setCliffRocksOff(off: boolean) {
  OFF = off;
}
const RAD = Math.PI / 180;
/** Inclinação (como subida por metro) em que as lajes começam e em que já estão inteiras. */
const STEEP_START = Math.tan((SLOPE_DEG.cascalho - 4) * RAD);
const STEEP_FULL = Math.tan((SLOPE_DEG.cascalho + 6) * RAD);
/** Distância (m) dos pontos usados para medir a inclinação e o alto/baixo do paredão em volta. */
const SLOPE_STEP = 0.75;
const RIM_STEP = 1.6;
/** Largura das colunas de lajes no chão (m) e espessura média das camadas (m). */
const BLOCK_W = 5;
const LAYER_H = 18;
/**
 * As camadas não têm todas a mesma espessura: a altura é entortada por duas ondas (amplitude, comprimento em m). A
 * soma de amplitude × 2π / comprimento fica bem abaixo de 1 (aqui ~0,46), senão a ordem
 * das camadas se inverteria.
 */
const WARP = [
  [1.0, 23],
  [0.15, 5],
] as const;
/** Quanto as camadas ondulam pela ilha (m) e em que distância (m); e o desnível sorteado entre colunas vizinhas (m). */
const TILT_AMP = 2.2;
const TILT_LEN = 55;
const COLUMN_JITTER = 3;
/**
 * Quanto a face da laje fica mais em pé que o relevo (0 = igual ao relevo, 1 = vertical), de uma região para outra
 * (ruído de REGIAO m), e o sorteio por laje (graus).
 */
const LEAN = [0.75, 1.0] as const;
const LEAN_JITTER = 6;
/** Giro sorteado da face de cada laje em volta da vertical (graus). */
const YAW_JITTER = 24;
/** Quanto cada laje pode sair para fora (m, no máximo) e entrar na parede, e o sorteio da posição da face. */
const ROCK_OUT = 1.6;
const ROCK_IN = 3.2;
const FACE_OFF = [-0.9, 0.5] as const;
/** Escala (m) das regiões: cada uma tem o seu jeito de paredão (mais em pé, lajes mais saltadas, emendas mais fundas). */
const REGIAO = 140;
/** Quanto o sorteio da face (FACE_OFF) vale de uma região para outra: rente (0,4) a lajes bem saltadas (1,6). */
const OFF_SPREAD = [1.0, 1.8] as const;
/** Arredonda a quina entre a face e o topo (m). */
const EDGE_ROUND = 0.35;
/** Emenda entre camadas (fundura e meia altura, m) e fresta entre colunas (fundura e meia largura, m). */
const BED_DEPTH = 0.7;
const BED_WIDTH = 0.28;
const JOINT_DEPTH = 1.6;
const JOINT_WIDTH = 0.5;
/** Lascas menores na face (tamanho no chão e na altura, fundura; m). */
const CHIP_W = 1.8;
const CHIP_H = 1.1;
const CHIP_DEPTH = 0.1;
/** Topo e pé do paredão sem lajes (m): a beira onde se pisa fica onde a física diz. */
const TOP_CLEAR = 0.35;
const TOP_FADE = 2.4;
const FOOT_CLEAR = 1.2;
const FOOT_FADE = 4.5;
/** Acima do nível do mar (m) onde começa o pé do paredão que entra na água. */
const WATER_FOOT = 0.6;
/** Limite da conversão de metros para o campo (g - y): na parede vertical do mapa a inclinação é enorme. */
const MAX_STRETCH = 8;
/** Até onde (m) procurar o paredão em volta da semente da coluna. */
const PLANE_SEARCH = 10;

export interface CliffColumn {
  /** Peso das lajes (0 a 1) pela inclinação. */
  w: number;
  /** Quanto o campo (g - y) muda por metro andado para fora da parede. */
  k: number;
  /** Alto e baixo do paredão em volta da coluna. */
  top: number;
  bottom: number;
  /** Coluna de lajes (célula de Voronoi no chão), a semente dela (m) e a distância até a coluna vizinha (m). */
  ci: number;
  cj: number;
  sx: number;
  sz: number;
  edge: number;
  /** Desnível das camadas nesta coluna (m). */
  shift: number;
  /** Jeito da região, medido na semente da coluna (igual em toda a coluna): inclinação da face e sorteio da posição. */
  lean: number;
  spread: number;
  /** Fundura da fresta desta coluna (fração de JOINT_DEPTH). */
  joint: number;
}

const smooth = (a: number, b: number, t: number) => {
  const u = Math.min(1, Math.max(0, (t - a) / (b - a)));
  return u * u * (3 - 2 * u);
};

/** Mínimo suave: a quina entre dois planos sai arredondada (raio ~r). */
const smin = (a: number, b: number, r: number) => {
  const h = Math.max(r - Math.abs(a - b), 0);
  return Math.min(a, b) - (h * h) / (4 * r);
};

function hash(i: number, j: number, k: number, n: number): number {
  let h = Math.imul(i, 374761393) ^ Math.imul(j, 668265263) ^ Math.imul(k, 2147483647) ^ Math.imul(n, 1274126177);
  h = Math.imul(h ^ (h >>> 13), 1103515245);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

/** Ruído de valor 2D suave (0 a 1), para a ondulação das camadas. */
function valueNoise(x: number, z: number, salt: number): number {
  const i = Math.floor(x);
  const j = Math.floor(z);
  const u = x - i;
  const v = z - j;
  const su = u * u * (3 - 2 * u);
  const sv = v * v * (3 - 2 * v);
  const a = hash(i, j, 0, salt);
  const b = hash(i + 1, j, 0, salt);
  const c = hash(i, j + 1, 0, salt);
  const d = hash(i + 1, j + 1, 0, salt);
  return (a * (1 - su) + b * su) * (1 - sv) + (c * (1 - su) + d * su) * sv;
}

/** Altura entortada (as camadas são faixas iguais nela): sobe sempre com y. */
function warpY(y: number): number {
  let w = y;
  for (const [a, l] of WARP) w += a * Math.sin((y * 2 * Math.PI) / l);
  return w;
}

const gh = (layout: LevelLayout, x: number, z: number) => groundHeight(layout, x, z);
function slope(layout: LevelLayout, x: number, z: number): [number, number] {
  const e = SLOPE_STEP;
  return [
    (gh(layout, x + e, z) - gh(layout, x - e, z)) / (2 * e),
    (gh(layout, x, z + e) - gh(layout, x, z - e)) / (2 * e),
  ];
}

/** Dados da coluna (x, z) para as lajes; null onde não é paredão. */
export function cliffColumn(layout: LevelLayout, x: number, z: number): CliffColumn | null {
  if (OFF) return null;
  const e = SLOPE_STEP;
  const xp = gh(layout, x + e, z);
  const xm = gh(layout, x - e, z);
  const zp = gh(layout, x, z + e);
  const zm = gh(layout, x, z - e);
  const s = Math.hypot((xp - xm) / (2 * e), (zp - zm) / (2 * e));
  const w = smooth(STEEP_START, STEEP_FULL, s);
  if (w <= 0) return null;
  const r = RIM_STEP;
  const around = [
    xp,
    xm,
    zp,
    zm,
    gh(layout, x, z),
    gh(layout, x + r, z),
    gh(layout, x - r, z),
    gh(layout, x, z + r),
    gh(layout, x, z - r),
  ];
  // Coluna de Voronoi no chão: a mais perto e a distância até a borda com a segunda.
  const px = x / BLOCK_W;
  const pz = z / BLOCK_W;
  const bi = Math.floor(px);
  const bj = Math.floor(pz);
  let d1 = Infinity;
  let d2 = Infinity;
  let ci = 0;
  let cj = 0;
  let sx = 0;
  let sz = 0;
  for (let dj = -1; dj <= 1; dj++) {
    for (let di = -1; di <= 1; di++) {
      const i = bi + di;
      const j = bj + dj;
      const qx = i + 0.12 + 0.76 * hash(i, j, 0, 51);
      const qz = j + 0.12 + 0.76 * hash(i, j, 0, 52);
      const d = (px - qx) ** 2 + (pz - qz) ** 2;
      if (d < d1) {
        d2 = d1;
        d1 = d;
        ci = i;
        cj = j;
        sx = qx;
        sz = qz;
      } else if (d < d2) d2 = d;
    }
  }
  // Distância até a borda (bissetriz) em metros, aproximada pela diferença das distâncias.
  const edge = ((Math.sqrt(d2) - Math.sqrt(d1)) * BLOCK_W) / 2;
  const shift =
    (valueNoise(x / TILT_LEN, z / TILT_LEN, 61) - 0.5) * 2 * TILT_AMP + (hash(ci, cj, 0, 53) - 0.5) * 2 * COLUMN_JITTER;
  return {
    w,
    k: Math.min(MAX_STRETCH, Math.sqrt(1 + s * s)),
    top: Math.max(...around),
    // Paredão que desce para dentro d'água: o pé conta a partir da água (mar e lagos de vale ficam no nível do mar).
    // Sem isso as frestas e emendas abriam abaixo e logo acima da água e a lâmina aparecia em faixas na parede.
    bottom: Math.max(Math.min(...around), (layout.seaLevel ?? -Infinity) + WATER_FOOT),
    ci,
    cj,
    sx: sx * BLOCK_W,
    sz: sz * BLOCK_W,
    edge,
    shift,
    lean:
      LEAN[0] +
      (LEAN[1] - LEAN[0]) * smooth(0.25, 0.75, valueNoise(sx / (REGIAO / BLOCK_W), sz / (REGIAO / BLOCK_W), 71)),
    spread:
      OFF_SPREAD[0] +
      (OFF_SPREAD[1] - OFF_SPREAD[0]) *
        smooth(0.2, 0.8, valueNoise(sx / (REGIAO / BLOCK_W), sz / (REGIAO / BLOCK_W), 73)),
    joint: 0.4 + 0.9 * hash(ci, cj, 0, 54),
  };
}

/** Faixa do campo (|g - y|) em que vale calcular as lajes: longe da superfície elas não mudam nada. */
export function cliffReach(col: CliffColumn): number {
  return (ROCK_IN + JOINT_DEPTH * 1.3 + CHIP_DEPTH + 1.5) * col.k;
}

/** Célula de Voronoi 3D mais perto de (x, y, z) na escala (sw, sh) e a distância até a borda com a vizinha (na escala). */
function voronoi(x: number, y: number, z: number, sw: number, sh: number, salt: number) {
  const px = x / sw;
  const py = y / sh;
  const pz = z / sw;
  const bi = Math.floor(px);
  const bj = Math.floor(py);
  const bk = Math.floor(pz);
  let d1 = Infinity;
  let d2 = Infinity;
  let ci = 0;
  let cj = 0;
  let ck = 0;
  for (let dk = -1; dk <= 1; dk++) {
    for (let dj = -1; dj <= 1; dj++) {
      for (let di = -1; di <= 1; di++) {
        const i = bi + di;
        const j = bj + dj;
        const k = bk + dk;
        const sx = i + 0.15 + 0.7 * hash(i, j, k, salt);
        const sy = j + 0.15 + 0.7 * hash(i, j, k, salt + 1);
        const sz = k + 0.15 + 0.7 * hash(i, j, k, salt + 2);
        const d = (px - sx) ** 2 + (py - sy) ** 2 + (pz - sz) ** 2;
        if (d < d1) {
          d2 = d1;
          d1 = d;
          ci = i;
          cj = j;
          ck = k;
        } else if (d < d2) d2 = d;
      }
    }
  }
  return { ci, cj, ck, edge: Math.sqrt(d2) - Math.sqrt(d1) };
}

interface SlabFace {
  /** Ponto da face e normal para fora (unitária). */
  ax: number;
  ay: number;
  az: number;
  nx: number;
  ny: number;
  nz: number;
  /** Quanto a face fica para fora (+) ou para dentro (-) do paredão (m). */
  off: number;
}

/** Faces das lajes já calculadas (dependem só do relevo): por coluna e camada. */
const faces = new Map<string, SlabFace | null>();
let facesOf: LevelLayout | undefined;

/**
 * Face da laje (coluna, camada n): o ponto do paredão na altura do meio da camada, procurado na direção morro abaixo
 * a partir da semente da coluna, com a face mais em pé que o relevo ali e um pouco girada ao acaso. Sem paredão
 * naquela altura perto da semente, a laje não tem face (null) e fica o relevo.
 */
function slabFace(layout: LevelLayout, col: CliffColumn, n: number): SlabFace | null {
  if (facesOf !== layout || faces.size > 200_000) {
    faces.clear();
    facesOf = layout;
  }
  const key = `${col.ci},${col.cj},${n}`;
  const cached = faces.get(key);
  if (cached !== undefined) return cached;
  let face: SlabFace | null = null;
  // Meio da camada: (n + 0,5) × LAYER_H na altura entortada; a onda é pequena, então vale como altura de verdade.
  const ym = (n + 0.5) * LAYER_H + col.shift;
  const [gx, gz] = slope(layout, col.sx, col.sz);
  const s = Math.hypot(gx, gz);
  if (s > 0.3) {
    const dx = -gx / s;
    const dz = -gz / s;
    // f(t) = altura do chão - meio da camada: cai ao andar morro abaixo.
    const f = (t: number) => gh(layout, col.sx + dx * t, col.sz + dz * t) - ym;
    let t0 = -PLANE_SEARCH;
    let t1 = PLANE_SEARCH;
    if (f(t0) > 0 && f(t1) < 0) {
      for (let it = 0; it < 14; it++) {
        const tm = (t0 + t1) / 2;
        if (f(tm) > 0) t0 = tm;
        else t1 = tm;
      }
      const t = (t0 + t1) / 2;
      const ax = col.sx + dx * t;
      const az = col.sz + dz * t;
      const [hx, hz] = slope(layout, ax, az);
      const hs = Math.hypot(hx, hz);
      if (hs > 0.2) {
        const r = (m: number) => hash(col.ci, col.cj, n, m) - 0.5;
        // Direção para fora no chão, girada um pouco.
        const yaw = Math.atan2(-hz, -hx) + r(21) * 2 * YAW_JITTER * RAD;
        const ox = Math.cos(yaw);
        const oz = Math.sin(yaw);
        // Inclinação da face: entre a do relevo e a vertical.
        const theta = Math.atan(hs);
        const phi = Math.min(88 * RAD, theta + (Math.PI / 2 - theta) * col.lean + r(22) * 2 * LEAN_JITTER * RAD);
        const sp = Math.sin(phi);
        face = {
          ax,
          ay: ym,
          az,
          nx: ox * sp,
          ny: Math.cos(phi),
          nz: oz * sp,
          off: ((FACE_OFF[0] + FACE_OFF[1]) / 2 + (FACE_OFF[1] - FACE_OFF[0]) * r(23)) * col.spread,
        };
      }
    }
  }
  faces.set(key, face);
  return face;
}

/**
 * Campo g - y (f, já com o relevo) com as lajes: dentro de cada laje a parede vira a face dela e o topo dela, sem
 * sair mais que ROCK_OUT nem entrar mais que ROCK_IN do relevo; emendas entre camadas, frestas entre colunas e lascas.
 */
export function cliffRockAt(layout: LevelLayout, col: CliffColumn, x: number, y: number, z: number, f: number): number {
  const fade = col.w * smooth(TOP_CLEAR, TOP_FADE, col.top - y) * smooth(FOOT_CLEAR, FOOT_FADE, y - col.bottom);
  if (fade <= 0) return f;
  const base = f / col.k; // metros para dentro da parede (aproximado)
  const wy = warpY(y) - col.shift;
  const n = Math.floor(wy / LAYER_H);
  // Distância (m, na altura entortada) até o topo da camada e até a emenda mais perto.
  const toTop = (n + 1) * LAYER_H - wy;
  const toBed = Math.min(toTop, wy - n * LAYER_H);
  const face = slabFace(layout, col, n);
  let d = base;
  if (face) {
    const front = face.nx * (face.ax - x) + face.ny * (face.ay - y) + face.nz * (face.az - z) + face.off;
    d = Math.min(base + ROCK_OUT, Math.max(base - ROCK_IN, smin(front, toTop, EDGE_ROUND)));
  }
  // Emenda: umas camadas bem marcadas, outras quase coladas (sorteio por laje).
  const bed = 0.25 + hash(col.ci, col.cj, n, 25) * 1.1;
  d -= BED_DEPTH * bed * (1 - smooth(0, BED_WIDTH, toBed));
  d -= JOINT_DEPTH * col.joint * (1 - smooth(0, JOINT_WIDTH, col.edge));
  const chip = voronoi(x, y, z, CHIP_W, CHIP_H, 37);
  d -= CHIP_DEPTH * hash(chip.ci, chip.cj, chip.ck, 40) * smooth(0, 0.08, chip.edge);
  return f + (d * col.k - f) * fade;
}

/** Quanto (no campo g - y, em m na vertical) as lajes podem subir acima e descer abaixo do chão da coluna. */
export function cliffSpan(col: CliffColumn): { up: number; down: number } {
  return { up: ROCK_OUT * col.k + 0.5, down: cliffReach(col) };
}
