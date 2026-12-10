// Altura do chão da Camada 1: colinas suaves. Servidor (verdade) e cliente (previsão e visual)
// usam esta mesma função, então a física e o desenho do chão sempre batem.

import {
  CHANNEL_HALF_WIDTH,
  VALLEY_LAKE_DEPTH,
  LAKE_SHORE_SLOPE,
  SEA_WADE_DEPTH,
  TUNNEL_HALF_WIDTH,
  TUNNEL_HEIGHT,
  TUNNEL_LENGTH,
} from './constants.ts';
import { SUBTERRA_TOP } from './subterra.ts';
import { cliffColumn, cliffRockAt, cliffReach, cliffSpan, type CliffColumn } from './cliffRocks.ts';
import { riverBedDepth } from './water.ts';
import type { LevelLayout, TunnelModule } from './level.ts';
import { PLAYER_HEIGHT, WATER_GAP_MIN } from './constants.ts';

/** Degrau que o jogador sobe sem contar como parede (igual a STEP_HEIGHT em movement.ts). */
const DUG_STEP = 0.6;

/** Ruído suave determinístico (soma de senos em várias escalas), valores em aproximadamente [-1, 1]. */
export function reliefNoise(x: number, z: number, seed = 0): number {
  let sum = 0;
  let amp = 1;
  let freq = 0.045;
  let norm = 0;
  for (let o = 0; o < 4; o++) {
    const p = seed * 7.3 + o * 1.7;
    sum +=
      amp *
      Math.sin(x * freq + Math.cos(z * freq * 1.3 + p) * 1.6 + p) *
      Math.cos(z * freq * 0.9 - Math.sin(x * freq * 1.1 + p) * 1.4);
    norm += amp;
    amp *= 0.5;
    freq *= 2.1;
  }
  return sum / norm;
}

const smooth = (t: number) => {
  const c = Math.min(1, Math.max(0, t));
  return c * c * (3 - 2 * c);
};

/** Altura do chão em (x,z). Plana (0) em camadas sem relevo e perto do spawn, do portal e do mercador. */
export function groundHeight(level: LevelLayout, x: number, z: number): number {
  // Nos mapas com água, o leito dos rios é cavado: a água corre num canal, e a física pisa no mesmo chão que se vê.
  if (level.heightmap) {
    // Terreno de voxels (em volta das bolas cavadas): vale a altura do modelo, sem as pinceladas, igual ao visual.
    const base = level.heightmap.baseData;
    if (base && inVoxelRegion(level, x, z)) return heightmapAt(level.heightmap, x, z, base);
    return heightmapAt(level.heightmap, x, z) + bumpSum(level, x, z) - riverBedDepth(level, x, z);
  }
  // Sem mapa de alturas (páginas de teste): chão plano em 0, com os morros do editor por cima.
  return bumps(level, x, z);
}

/**
 * Altura do mapa de alturas em (x,z). Cada célula são dois triângulos planos (diagonal entre os cantos (1,0) e (0,1)),
 * a mesma superfície que o visual low poly desenha. Fora da grade vale o valor da borda.
 */
function heightmapAt(
  hm: NonNullable<LevelLayout['heightmap']>,
  x: number,
  z: number,
  data: ArrayLike<number> = hm.data,
): number {
  const fx = Math.min(hm.cols - 1, Math.max(0, (x - hm.minX) / hm.cell));
  const fz = Math.min(hm.rows - 1, Math.max(0, (z - hm.minZ) / hm.cell));
  const i = Math.min(hm.cols - 2, Math.floor(fx));
  const j = Math.min(hm.rows - 2, Math.floor(fz));
  const tx = fx - i;
  const tz = fz - j;
  const at = (ii: number, jj: number) => data[jj * hm.cols + ii];
  const h00 = at(i, j);
  const h11 = at(i + 1, j + 1);
  const h10 = at(i + 1, j);
  const h01 = at(i, j + 1);
  const h =
    tx + tz <= 1 ? h00 + (h10 - h00) * tx + (h01 - h00) * tz : h11 + (h01 - h11) * (1 - tx) + (h10 - h11) * (1 - tz);
  return h / 100;
}

/**
 * Base do teto de rocha (m) em (x,z), nos mapas com teto (camada subterrânea, `heightmap.ceilingData`): os mesmos dois
 * triângulos por célula do chão. Infinity sem teto: mapa sem o campo, ou algum canto do triângulo é céu aberto (NaN).
 */
export function ceilingHeight(level: LevelLayout, x: number, z: number): number {
  const hm = level.heightmap;
  if (!hm?.ceilingData) return Infinity;
  const c = heightmapAt(hm, x, z, hm.ceilingData);
  return Number.isNaN(c) ? Infinity : c;
}

/**
 * Vão da Subterra na coluna (x,z) do mapa da ilha: chão `lo` e teto `hi` (m). Com hi <= lo a coluna é rocha maciça
 * ali. Null fora da Subterra ou em mapa sem ela.
 */
export function underVoid(level: LevelLayout, x: number, z: number): Span | null {
  const u = level.under;
  if (!u) return null;
  const lx = x - u.x;
  const lz = z - u.z;
  const m = u.map;
  if (lx < m.minX || lz < m.minZ || lx > m.minX + (m.cols - 1) * m.cell || lz > m.minZ + (m.rows - 1) * m.cell)
    return null;
  return { lo: u.y + heightmapAt(m, lx, lz), hi: u.y + heightmapAt(m, lx, lz, m.ceilingData!) };
}

/**
 * Verdadeiro para quem está na altura da Subterra, com rocha da ilha por cima: ali não valem o mar, os rios nem a lava
 * da superfície, que são perguntados só por (x,z).
 */
export function isUnderground(level: LevelLayout, x: number, z: number, y: number): boolean {
  return !!level.under && y < SUBTERRA_TOP && y < groundHeight(level, x, z) - 2;
}

/** Água parada do mar e dos vales cheios (ver seaWater), calculada uma vez por relevo. */
export interface SeaInfo {
  level: number;
  sig: string;
  /** Nível (m) da água em cada ponto da grade; NaN onde é seco. */
  water: Float32Array;
  /** 1 nos pontos com água. */
  mask: Uint8Array;
  /** 1 na água de vale fechado (não ligada ao mar aberto): lagos da ilha, que ganham leito raso (valleyLakeBed). */
  inland: Uint8Array;
  /**
   * 1 na água que só existe por causa de um corte de rocha (Remover): o chão do modelo ali fica acima do nível, mas o
   * canal cavado liga o ponto ao mar ou a um vale cheio e a água entra. Esses pontos não ganham leito nem praia (o
   * fundo é o do corte) e o jogador boia neles. Ver layer1Water.
   */
  cut?: Uint8Array;
  /** 1 nos braços estreitos do mar (rios): fundo do relevo e travessia livre. Ver CHANNEL_HALF_WIDTH. */
  channel: Uint8Array;
}

const seaCache = new WeakMap<number[], SeaInfo>();

type SeaGrid = { cols: number; rows: number; data: number[]; minX: number; minZ: number; cell: number };
type Paint = { x: number; z: number; radius: number; kind: string }[] | undefined;

/**
 * Nível da água parada (m) em cada ponto da grade, NaN onde é seco. Todo chão abaixo do nível do mar é mar, no
 * nível do mar. Exceção: vale fechado abaixo do nível onde foi pintada água (pincel Água) enche até onde
 * transbordaria, acima do mar. Os outros vales ficam como o modelo original: mar por cima.
 */
export function seaWater(hm: SeaGrid, seaLevel: number, paint?: Paint): Float32Array {
  return seaInfo(hm, seaLevel, paint).water;
}

/** Pontos com água parada do mar ou de vale (1). */
export function seaMask(hm: SeaGrid, seaLevel: number, paint?: Paint): Uint8Array {
  return seaInfo(hm, seaLevel, paint).mask;
}

/**
 * Água parada do nível em uso. Na Camada 1 ela vem pronta no mapa (`heightmap.sea`, de layer1Water): foi calculada
 * pelo relevo de antes do fundo dos lagos, e recalcular pelo relevo atual daria outro resultado (o fundo novo fica
 * acima do mar, e o vale deixaria de encher).
 */
export function seaWaterOf(level: LevelLayout): Float32Array | null {
  const hm = level.heightmap;
  if (!hm || level.seaLevel === undefined) return null;
  return hm.sea?.water ?? seaWater(hm, level.seaLevel, level.surfacePaint);
}

/** Pontos de lago de vale fechado (1), com leito raso; null fora da Camada 1. */
export function inlandWaterOf(level: LevelLayout): Uint8Array | null {
  const hm = level.heightmap;
  if (!hm || level.seaLevel === undefined) return null;
  return hm.sea?.inland ?? seaInfo(hm, level.seaLevel, level.surfacePaint).inland;
}

/** Mar e vales cheios de uma vez (nível e máscara), guardados por relevo: só recalcula se a água pintada mudar. */
export function seaInfo(hm: SeaGrid, seaLevel: number, paint: Paint): SeaInfo {
  const wet = (paint ?? []).filter((p) => p.kind === 'w');
  const sig = wet.map((p) => `${p.x},${p.z},${p.radius}`).join(';');
  const hit = seaCache.get(hm.data);
  if (hit && hit.level === seaLevel && hit.sig === sig) return hit;
  const { cols, rows, data } = hm;
  const painted = new Uint8Array(cols * rows);
  for (const p of wet) {
    const r = Math.min(p.radius, 30);
    const i0 = Math.max(0, Math.ceil((p.x - r - hm.minX) / hm.cell));
    const i1 = Math.min(cols - 1, Math.floor((p.x + r - hm.minX) / hm.cell));
    const j0 = Math.max(0, Math.ceil((p.z - r - hm.minZ) / hm.cell));
    const j1 = Math.min(rows - 1, Math.floor((p.z + r - hm.minZ) / hm.cell));
    for (let j = j0; j <= j1; j++)
      for (let i = i0; i <= i1; i++)
        if (Math.hypot(hm.minX + i * hm.cell - p.x, hm.minZ + j * hm.cell - p.z) <= r) painted[j * cols + i] = 1;
  }
  const count = cols * rows;
  const sea = seaLevel * 100;
  const water = new Float32Array(count).fill(NaN);
  const ocean = new Uint8Array(count);
  const stack = new Int32Array(count);
  const each = (k: number, visit: (q: number) => void) => {
    const i = k % cols;
    if (i > 0) visit(k - 1);
    if (i < cols - 1) visit(k + 1);
    if (k >= cols) visit(k - cols);
    if (k < count - cols) visit(k + cols);
  };
  const border = (k: number) => {
    const i = k % cols;
    return i === 0 || i === cols - 1 || k < cols || k >= count - cols;
  };
  // Mar aberto: abaixo do nível e ligado à borda.
  let top = 0;
  for (let k = 0; k < count; k++) {
    if (border(k) && data[k] < sea) {
      ocean[k] = 1;
      stack[top++] = k;
    }
  }
  while (top) {
    each(stack[--top], (q) => {
      if (!ocean[q] && data[q] < sea) {
        ocean[q] = 1;
        stack[top++] = q;
      }
    });
  }
  for (let k = 0; k < count; k++) if (ocean[k]) water[k] = seaLevel;
  // Vales fechados: sobe o nível até o ponto de transbordo (busca binária) e enche tudo abaixo dele.
  const mark = new Int32Array(count);
  let stamp = 0;
  const flood = (seed: number[], level: number, out?: number[]): boolean => {
    stamp++;
    let n = 0;
    for (const k of seed) {
      mark[k] = stamp;
      stack[n++] = k;
    }
    let size = 0;
    while (n) {
      const k = stack[--n];
      out?.push(k);
      if (border(k) || ocean[k] || ++size > 400_000) return false;
      let open = false;
      each(k, (q) => {
        if (mark[q] === stamp || data[q] >= level) return;
        if (ocean[q]) open = true;
        mark[q] = stamp;
        stack[n++] = q;
      });
      if (open) return false;
    }
    return true;
  };
  const done = new Uint8Array(count);
  for (let k = 0; k < count; k++) {
    if (done[k] || ocean[k] || data[k] >= sea) continue;
    const comp: number[] = [];
    flood([k], sea, comp);
    for (const q of comp) done[q] = 1;
    // Todo vale fechado enche até a borda, com ou sem água pintada: no nível do mar a água ficava em filetes no
    // fundo, entre os degraus do modelo (valleyLakeBed dá o leito liso e o jogador boia no fundo).
    let lo = sea;
    let hi = sea + 2000;
    for (let it = 0; it < 14; it++) {
      const mid = (lo + hi) / 2;
      if (flood(comp, mid)) lo = mid;
      else hi = mid;
    }
    // Borda de campo plano: no nível de transbordo a água cobria a grama com um palmo de lâmina e parecia mancha, não
    // lago. Baixa o nível de 20 em 20 cm até a água rasa (menos de FILM_DEPTH m) ser no máximo FILM_SHARE do vale.
    const FILM_DEPTH = 0.4;
    const FILM_SHARE = 0.12;
    // Começa 40 cm abaixo da borda: rente a ela, o campo em volta ficava a poucos centímetros da água e a margem não
    // tinha forma (qualquer saliência da grama decidia onde era água).
    let level = lo / 100 - 0.4;
    let filled: number[] = [];
    for (let step = 0; step < 40; step++) {
      filled = [];
      flood(comp, level * 100, filled);
      let wet = 0;
      let film = 0;
      for (const q of filled) {
        const depth = level * 100 - data[q];
        if (depth <= 0) continue;
        wet++;
        if (depth < FILM_DEPTH * 100) film++;
      }
      if (film <= wet * FILM_SHARE || level - 0.2 < seaLevel + 0.2) break;
      level -= 0.2;
    }
    for (const q of filled) {
      done[q] = 1;
      if (data[q] < level * 100) water[q] = level;
    }
  }
  const mask = new Uint8Array(count);
  const inland = new Uint8Array(count);
  for (let k = 0; k < count; k++) {
    if (Number.isNaN(water[k])) continue;
    mask[k] = 1;
    if (!ocean[k]) inland[k] = 1;
  }
  const channel = channelMask(hm, ocean);
  const info = { level: seaLevel, sig, water, mask, inland, channel };
  seaCache.set(data, info);
  return info;
}

/**
 * Braços estreitos do mar: a água ligada ao mar que some ao afinar o mar em CHANNEL_HALF_WIDTH. O mar aberto é o miolo
 * (longe da terra) ligado à borda do mapa, mais o que fica perto dele; o resto é canal.
 */
function channelMask(hm: SeaGrid, ocean: Uint8Array): Uint8Array {
  const { cols, rows, cell } = hm;
  const count = cols * rows;
  // Distância em terços de célula (chanfro 3-4), em inteiros: o mapa tem milhões de pontos.
  const distance = (target: (k: number) => boolean) => {
    const d = new Uint16Array(count);
    for (let k = 0; k < count; k++) d[k] = target(k) ? 0 : 60_000;
    for (let j = 0, k = 0; j < rows; j++) {
      for (let i = 0; i < cols; i++, k++) {
        let v = d[k];
        if (!v) continue;
        if (i > 0 && d[k - 1] + 3 < v) v = d[k - 1] + 3;
        if (j > 0) {
          if (d[k - cols] + 3 < v) v = d[k - cols] + 3;
          if (i > 0 && d[k - cols - 1] + 4 < v) v = d[k - cols - 1] + 4;
          if (i < cols - 1 && d[k - cols + 1] + 4 < v) v = d[k - cols + 1] + 4;
        }
        d[k] = v;
      }
    }
    for (let j = rows - 1, k = count - 1; j >= 0; j--) {
      for (let i = cols - 1; i >= 0; i--, k--) {
        let v = d[k];
        if (!v) continue;
        if (i < cols - 1 && d[k + 1] + 3 < v) v = d[k + 1] + 3;
        if (j < rows - 1) {
          if (d[k + cols] + 3 < v) v = d[k + cols] + 3;
          if (i < cols - 1 && d[k + cols + 1] + 4 < v) v = d[k + cols + 1] + 4;
          if (i > 0 && d[k + cols - 1] + 4 < v) v = d[k + cols - 1] + 4;
        }
        d[k] = v;
      }
    }
    return d;
  };
  const half = (CHANNEL_HALF_WIDTH / cell) * 3;
  const toLand = distance((k) => !ocean[k]);
  const core = new Uint8Array(count);
  const stack: number[] = [];
  const push = (k: number) => {
    if (core[k] || !ocean[k] || toLand[k] <= half) return;
    core[k] = 1;
    stack.push(k);
  };
  for (let i = 0; i < cols; i++) {
    push(i);
    push(count - 1 - i);
  }
  for (let j = 0; j < rows; j++) {
    push(j * cols);
    push(j * cols + cols - 1);
  }
  while (stack.length) {
    const k = stack.pop()!;
    const i = k % cols;
    if (i > 0) push(k - 1);
    if (i < cols - 1) push(k + 1);
    if (k >= cols) push(k - cols);
    if (k < count - cols) push(k + cols);
  }
  const toCore = distance((k) => core[k] === 1);
  const out = new Uint8Array(count);
  for (let k = 0; k < count; k++) if (ocean[k] && toCore[k] > half * 1.2) out[k] = 1;
  return out;
}

/**
 * Fundo dos vales cheios (água acima do nível do mar): o modelo não tem chão ali e o mapa de alturas sai em faixas,
 * fundas demais para andar. O leito novo desce da margem (LAKE_SHORE_SLOPE por metro) até VALLEY_LAKE_DEPTH, com uma
 * ondulação leve. Devolve a altura (cm) do leito em cada ponto do vale. Perto da margem quem aplica só sobe o chão
 * (o modelo tem a beira ali); longe dela (`replace`) o leito substitui o chão, porque as faixas do mapa de alturas
 * ficavam como cristas debaixo d'água e travavam o jogador. Igual no servidor e no cliente.
 */
export function valleyLakeBed(hm: Omit<SeaGrid, 'data'>, sea: SeaInfo): Map<number, { top: number; replace: boolean }> {
  const { cols, rows, cell, minX, minZ } = hm;
  const water = sea.water;
  // Lagos e também o mar (perto da costa ganha o mesmo leito liso, sem as faixas: as duas águas ficam iguais).
  // Água que entrou por um canal cavado fica com o fundo do corte (sea.cut).
  const lake = (k: number) => sea.mask[k] === 1 && sea.cut?.[k] !== 1;
  /** Mar: só até esta distância (m) da costa, e no máximo esta fundura (m); mais longe fica o fundo do modelo. */
  const OCEAN_REACH = 40;
  const OCEAN_DEPTH = 3.5;
  const border = Math.ceil((OCEAN_REACH + 5) / cell);
  let i0 = cols;
  let i1 = -1;
  let j0 = rows;
  let j1 = -1;
  for (let k = 0; k < water.length; k++) {
    if (!lake(k)) continue;
    const i = k % cols;
    const j = (k - i) / cols;
    i0 = Math.min(i0, i);
    i1 = Math.max(i1, i);
    j0 = Math.min(j0, j);
    j1 = Math.max(j1, j);
  }
  const bed = new Map<number, { top: number; replace: boolean }>();
  if (i1 < 0) return bed;
  /** A partir desta distância (m) da margem, o leito substitui o chão em vez de só subir. */
  const replaceFrom = 2;
  // Distância de cada ponto do lago até a margem (chanfro 3-4: em terços de célula, quase a distância reta).
  const w = i1 - i0 + 3;
  const h = j1 - j0 + 3;
  const dist = new Float32Array(w * h);
  const at = (i: number, j: number) => (j - j0 + 1) * w + (i - i0 + 1);
  for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) if (lake(j * cols + i)) dist[at(i, j)] = 1e9;
  for (let b = 1; b < h - 1; b++) {
    for (let a = 1; a < w - 1; a++) {
      const q = b * w + a;
      if (!dist[q]) continue;
      dist[q] = Math.min(dist[q], dist[q - 1] + 3, dist[q - w] + 3, dist[q - w - 1] + 4, dist[q - w + 1] + 4);
    }
  }
  for (let b = h - 2; b >= 1; b--) {
    for (let a = w - 2; a >= 1; a--) {
      const q = b * w + a;
      if (!dist[q]) continue;
      dist[q] = Math.min(dist[q], dist[q + 1] + 3, dist[q + w] + 3, dist[q + w + 1] + 4, dist[q + w - 1] + 4);
    }
  }
  for (let j = j0; j <= j1; j++) {
    for (let i = i0; i <= i1; i++) {
      const k = j * cols + i;
      if (!lake(k)) continue;
      const fromShore = (dist[at(i, j)] / 3) * cell;
      const x = minX + i * cell;
      const z = minZ + j * cell;
      // Relevo do fundo: morros e covas de 6 a 50 m (ruído em várias escalas), de 35% a 100% da fundura máxima.
      // Um leito quase liso parecia piso, e a água ficava da mesma cor no lago inteiro.
      const relief = 0.675 + 0.325 * Math.max(-1, Math.min(1, reliefNoise(x * 2.5, z * 2.5, 9) * 1.6));
      const ocean = sea.inland[k] !== 1;
      if (sea.channel[k] === 1) continue; // rio: o fundo raso é o do relevo
      // Mar longe da costa ou junto da borda da grade (lá a "margem" seria a borda, não terra): fica como está.
      if (ocean && (fromShore > OCEAN_REACH || i < border || j < border || i >= cols - border || j >= rows - border))
        continue;
      const depth = Math.min((ocean ? OCEAN_DEPTH : VALLEY_LAKE_DEPTH) * relief, fromShore * LAKE_SHORE_SLOPE);
      bed.set(k, { top: Math.round((water[k] - depth) * 100), replace: fromShore > replaceFrom });
    }
  }
  return bed;
}

/**
 * Praia em volta dos lagos de vale, só descendo o chão (barranco alto fica como está). Duas regras:
 * - faixas: o chão seco baixo (até BEACH_MAX acima do lago) perto da água vem do mapa de alturas em faixas, onde o
 *   modelo não tem chão, e aparecia como degraus de areia; vira uma rampa larga (BEACH_SLOPE por metro);
 * - margem: até SHORE_WIDTH m da água e até SHORE_RISE acima dela, o chão desce numa rampa (SHORE_SLOPE por metro),
 *   então a margem entra na água aos poucos em vez de cair num degrau. Ali o cliente tira o modelo do mapa e
 *   desenha a grade (ver `shore` em layer1Water).
 * Devolve a altura nova (cm) de cada ponto que muda.
 */
export function valleyBeach(hm: SeaGrid, sea: SeaInfo): Map<number, number> {
  const BEACH_MAX = 2.5;
  const BEACH_SLOPE = 0.08;
  const SHORE_WIDTH = 5;
  const SHORE_RISE = 1.2;
  const SHORE_SLOPE = 0.2;
  const reach = Math.ceil(BEACH_MAX / BEACH_SLOPE / hm.cell);
  const { cols, rows, cell, data } = hm;
  const out = new Map<number, number>();
  // Distância (chanfro 3-4) de cada ponto seco até a água do lago, e o nível da água mais próxima.
  const dist = new Float32Array(cols * rows).fill(1e9);
  const level = new Float32Array(cols * rows).fill(NaN);
  let i0 = cols;
  let i1 = -1;
  let j0 = rows;
  let j1 = -1;
  for (let k = 0; k < dist.length; k++) {
    // Lagos e mar: a costa vira praia. Canal cavado e rio não (a rampa baixa cortava a margem deles num degrau).
    if (sea.mask[k] !== 1 || sea.cut?.[k] === 1 || sea.channel[k] === 1) continue;
    dist[k] = 0;
    level[k] = sea.water[k];
    const i = k % cols;
    const j = (k - i) / cols;
    i0 = Math.min(i0, i);
    i1 = Math.max(i1, i);
    j0 = Math.min(j0, j);
    j1 = Math.max(j1, j);
  }
  if (i1 < 0) return out;
  i0 = Math.max(1, i0 - reach);
  i1 = Math.min(cols - 2, i1 + reach);
  j0 = Math.max(1, j0 - reach);
  j1 = Math.min(rows - 2, j1 + reach);
  const relax = (k: number, q: number, w: number) => {
    if (dist[q] + w < dist[k]) {
      dist[k] = dist[q] + w;
      level[k] = level[q];
    }
  };
  for (let j = j0; j <= j1; j++) {
    for (let i = i0; i <= i1; i++) {
      const k = j * cols + i;
      if (!dist[k]) continue;
      relax(k, k - 1, 3);
      relax(k, k - cols, 3);
      relax(k, k - cols - 1, 4);
      relax(k, k - cols + 1, 4);
    }
  }
  for (let j = j1; j >= j0; j--) {
    for (let i = i1; i >= i0; i--) {
      const k = j * cols + i;
      if (!dist[k]) continue;
      relax(k, k + 1, 3);
      relax(k, k + cols, 3);
      relax(k, k + cols + 1, 4);
      relax(k, k + cols - 1, 4);
    }
  }
  for (let j = j0; j <= j1; j++) {
    for (let i = i0; i <= i1; i++) {
      const k = j * cols + i;
      if (!dist[k] || Number.isNaN(level[k]) || sea.mask[k]) continue;
      const away = (dist[k] / 3) * cell;
      let top = Infinity;
      // Faixas perto do nível do mar (onde o modelo não tem chão): acima disso é gramado de verdade.
      if (data[k] <= (Math.min(level[k], sea.level) + BEACH_MAX) * 100) top = level[k] + 0.05 + away * BEACH_SLOPE;
      // Margem: rampa curta da água até o campo.
      if (away <= SHORE_WIDTH && data[k] <= (level[k] + SHORE_RISE) * 100)
        top = Math.min(top, level[k] + 0.03 + away * SHORE_SLOPE);
      const cm = Math.round(top * 100);
      if (cm < data[k]) out.set(k, cm);
    }
  }
  return out;
}

/** Quanto (m) o topo da rocha criada precisa ficar acima da água para contar como chão seco (ponte) em isBlockedGround. */
const DRY_ROCK_MARGIN = 0.1;

/**
 * Verdadeiro se o jogador não pode entrar em (x,z) por causa do mar: algum canto da célula é mar fundo, ou está fora da
 * grade num mapa com mar.
 * Com `feetY` (altura dos pés de quem anda), a rocha criada no editor conta como chão: ponte ou caminho de rocha por cima
 * do mar fundo se anda. Sem isso o mar embaixo virava parede invisível em cima da rocha criada.
 */
export function isBlockedGround(level: LevelLayout, x: number, z: number, feetY?: number): boolean {
  const hm = level.heightmap;
  // Sem mar, o terreno não bloqueia (encostas íngremes e o teto de rocha já são paredes, ver movement.ts).
  if (!hm || level.seaLevel === undefined) return false;
  if (feetY !== undefined && isUnderground(level, x, z, feetY)) return false;
  const i = Math.floor((x - hm.minX) / hm.cell);
  const j = Math.floor((z - hm.minZ) / hm.cell);
  if (i < 0 || j < 0 || i >= hm.cols - 1 || j >= hm.rows - 1) return true;
  // Mar e vales cheios (seaWater): fundo demais é parede, o raso se atravessa a pé.
  const sea = seaWaterOf(level);
  const corners = [j * hm.cols + i, j * hm.cols + i + 1, (j + 1) * hm.cols + i, (j + 1) * hm.cols + i + 1];
  if (sea && feetY !== undefined && touchesColumn(level, x, z)) {
    // Em pé na rocha criada, seca (acima da água): não é mar para quem está ali em cima, e a beira dela barra a queda
    // no mar fundo como a costa. Rocha submersa segue a regra do mar: com ela, quem caía numa lasca rente à água
    // cercada de mar fundo ficava preso (o pulo não alcança a ponte de volta).
    const floor = walkFloor(level, x, z, feetY);
    let water = -Infinity;
    for (const k of corners) if (!Number.isNaN(sea[k])) water = Math.max(water, sea[k]);
    if (floor > groundHeight(level, x, z) + 0.05 && floor >= water + DRY_ROCK_MARGIN) return false;
  }
  const inland = sea ? inlandWaterOf(level) : null;
  for (const k of corners) {
    // Lago de vale: no fundo o jogador boia (ver standingHeight em movement.ts), então não é parede.
    if (inland?.[k] === 1) continue;
    // Água que entrou por um canal cavado: também se nada nela (o fundo é o do corte).
    if (hm.sea?.cut?.[k] === 1) continue;
    // Rio (braço estreito do mar): atravessa-se, a pé no raso ou boiando.
    if (hm.sea?.channel?.[k] === 1) continue;
    // Mar aberto: água funda é parede (o jogador não sai da ilha); a rasa (até SEA_WADE_DEPTH) se atravessa a pé.
    if (sea && !Number.isNaN(sea[k]) && hm.data[k] - cutOpening(level, k) * 100 < (sea[k] - SEA_WADE_DEPTH) * 100)
      return true;
  }
  return false;
}

/**
 * Quanto (m) um corte de rocha abre o chão debaixo d'água no ponto k da grade. Sem contar isso, a boca de um corte no
 * fundo raso do lago virava armadilha: o jogador caía no buraco, fundo demais para sair andando ou pulando.
 */
function cutOpening(level: LevelLayout, k: number): number {
  const hm = level.heightmap!;
  if (!level.dug?.length) return 0;
  const i = k % hm.cols;
  const x = hm.minX + i * hm.cell;
  const z = hm.minZ + ((k - i) / hm.cols) * hm.cell;
  const g = groundHeight(level, x, z);
  return Math.max(0, g - walkFloor(level, x, z, g));
}

/** Posição (x,z) no sistema do módulo de túnel: lx para o lado, lz ao longo do vão. */
export function tunnelLocal(m: TunnelModule, x: number, z: number) {
  const dx = x - m.x;
  const dz = z - m.z;
  const sin = Math.sin(m.yaw);
  const cos = Math.cos(m.yaw);
  return { lx: dx * cos - dz * sin, lz: dx * sin + dz * cos };
}

/** Módulo em cujo vão está quem tem os pés em `feetY` (quem anda por cima do morro não está dentro). */
export function tunnelAt(level: LevelLayout, x: number, z: number, feetY: number): TunnelModule | undefined {
  for (const m of level.tunnels ?? []) {
    if (feetY > m.y + TUNNEL_HEIGHT) continue;
    const { lx, lz } = tunnelLocal(m, x, z);
    if (Math.abs(lx) <= TUNNEL_HALF_WIDTH && Math.abs(lz) <= TUNNEL_LENGTH / 2) return m;
  }
  return undefined;
}

/**
 * Chão (m) de um portal ou de quem chega por ele em (x,z): o topo de rocha, com altura livre para o corpo em cima,
 * mais perto de `near` (padrão: o relevo). Na sala da caverna da Camada 1, debaixo do morro, o portal passa a altura
 * da sala em `near`; na Subterra o relevo já é o chão da caverna.
 */
export function portalFloor(level: LevelLayout, x: number, z: number, near?: number): number {
  const tunnel = tunnelAt(level, x, z, near ?? -1e4);
  if (tunnel) return tunnel.y;
  const g = groundHeight(level, x, z);
  const want = near ?? g;
  const spans = solidSpans(level, x, z);
  let best: number | undefined;
  for (let n = 0; n < spans.length; n++) {
    const free = (n + 1 < spans.length ? spans[n + 1].lo : Infinity) - spans[n].hi;
    if (free < PLAYER_HEIGHT) continue;
    if (best === undefined || Math.abs(spans[n].hi - want) < Math.abs(best - want)) best = spans[n].hi;
  }
  return best ?? g;
}

/** Vão livre (m) acima do chão de um portal (ver portalFloor): até a rocha de cima, ou Infinity a céu aberto. */
export function portalClearance(level: LevelLayout, x: number, z: number, near?: number): number {
  const tunnel = tunnelAt(level, x, z, near ?? -1e4);
  if (tunnel) return TUNNEL_HEIGHT;
  const floor = portalFloor(level, x, z, near);
  let top = Infinity;
  for (const sp of solidSpans(level, x, z)) if (sp.lo > floor + 0.1) top = Math.min(top, sp.lo);
  return top - floor;
}

/** Chão onde pisa quem está na altura `feetY`: dentro do túnel é o piso dele; fora, o relevo normal. */
export function walkFloor(level: LevelLayout, x: number, z: number, feetY: number): number {
  return tunnelAt(level, x, z, feetY)?.y ?? digFloor(level, x, z, feetY);
}

// Blocos de 1 m cavados (Remover do editor, Camada 1). Um bloco é sólido se fica abaixo do relevo e não foi cavado.
// O chão só muda nas colunas onde há bloco cavado; no resto vale o relevo normal, sem degraus de 1 m.

/** Chave de um bloco (índices inteiros de 1 m). */
function blockKey(bx: number, by: number, bz: number): string {
  return `${bx},${by},${bz}`;
}

const digCache = new WeakMap<object, { blocks: Set<string>; columns: Set<string> }>();

/** Índice dos blocos cavados do nível (cacheado pela lista do layout). */
const noBlockLists = new WeakSet<object>();

function digIndex(level: LevelLayout): { blocks: Set<string>; columns: Set<string> } | undefined {
  const list = level.dug;
  if (!list || !list.length) return undefined;
  let idx = digCache.get(list);
  // Lista só de pinceladas (o comum): guardada como "sem blocos". Sem isso cada consulta da física percorria a lista
  // inteira (milhares de edições na Camada 1).
  if (noBlockLists.has(list)) return undefined;
  if (!idx && list.every((d) => d.radius)) {
    noBlockLists.add(list);
    return undefined;
  }
  if (!idx) {
    idx = { blocks: new Set(), columns: new Set() };
    for (const d of list) {
      if (d.radius) continue; // bola cavada: ver digSpheres
      const bx = Math.floor(d.x);
      const bz = Math.floor(d.z);
      const by = Math.floor(d.y ?? 0);
      idx.blocks.add(blockKey(bx, by, bz));
      idx.columns.add(`${bx},${bz}`);
    }
    digCache.set(list, idx);
  }
  return idx;
}

/** Verdadeiro se o bloco (bx,by,bz) foi cavado no editor. */
export function isDugBlock(level: LevelLayout, bx: number, by: number, bz: number): boolean {
  return !!digIndex(level)?.blocks.has(blockKey(bx, by, bz));
}

function columnDug(level: LevelLayout, bx: number, bz: number): boolean {
  return !!digIndex(level)?.columns.has(`${bx},${bz}`);
}

/** Verdadeiro se o bloco (bx,by,bz) é sólido: está abaixo do relevo, fora do mapa ou não foi cavado. */
export function blockSolid(level: LevelLayout, bx: number, by: number, bz: number): boolean {
  if (digIndex(level)?.blocks.has(blockKey(bx, by, bz))) return false;
  const hm = level.heightmap;
  if (!hm) return false;
  const x = bx + 0.5;
  const z = bz + 0.5;
  if (x < hm.minX || z < hm.minZ || x > hm.minX + (hm.cols - 1) * hm.cell || z > hm.minZ + (hm.rows - 1) * hm.cell) {
    return true; // fora da grade é parede
  }
  return by + 0.5 < groundHeight(level, x, z);
}

/**
 * Chão sob (x,z) para quem tem os pés em `feetY`: o topo da rocha mais alta que fica até 0,3 m acima dos pés (sobe
 * degraus pequenos). Sem edição de volume na coluna, é o relevo normal (ou o bloco cavado do formato antigo).
 */
export function digFloor(level: LevelLayout, x: number, z: number, feetY: number): number {
  const block = blockDigFloor(level, x, z, feetY);
  if (!touchesColumn(level, x, z)) return block;
  const y0 = columnDug(level, Math.floor(x), Math.floor(z)) ? Math.min(block, feetY + 0.3) : feetY + 0.3;
  const spans = walkSpans(level, x, z);
  let best = -1e4;
  for (const sp of spans) if (sp.lo <= y0 + 1e-4) best = Math.max(best, Math.min(sp.hi, y0));
  return best;
}

/**
 * Altura do topo da rocha que barra quem tem os pés em `feetY`, sem o limite de degrau de digFloor: é o que a
 * física usa para saber se um paredão é parede (limitClimb). Com o limite de 0,3 m, qualquer rocha criada parecia
 * um degrau baixo e o jogador subia por dentro dela. Fora das colunas editadas, é o mesmo valor de walkFloor.
 */
export function climbFloor(level: LevelLayout, x: number, z: number, feetY: number): number {
  if (tunnelAt(level, x, z, feetY) || !touchesColumn(level, x, z)) return walkFloor(level, x, z, feetY);
  let top = -1e4;
  for (const sp of walkSpans(level, x, z)) if (sp.lo <= feetY + PLAYER_HEIGHT) top = Math.max(top, sp.hi);
  return top > -1e4 ? top : digFloor(level, x, z, feetY);
}

/** Espessura (m) abaixo da qual uma faixa de rocha sem espaço em cima é ignorada pelo corpo (ver walkSpans). */
const SLIVER_THICKNESS = 0.5;
/** Espessura (m) abaixo da qual uma faixa de rocha solta no ar (sem chão embaixo) não conta para o corpo. */
const FLOATING_SLIVER = 0.25;
/** Fresta (m) entre duas faixas de rocha abaixo da qual elas contam como uma só para o corpo (ver walkSpans). */
const WALK_GAP_MERGE = 0.3;

/**
 * Faixas de rocha que valem para o corpo do jogador. Lasca fina sem espaço para ficar de pé em cima (sobra entre
 * cortes de alturas diferentes) conta como vazio: pisar nela prendia a cabeça no teto, e na altura da canela ela
 * barrava a passagem. O boneco pisa no chão de baixo.
 */
export function walkSpans(level: LevelLayout, x: number, z: number): Span[] {
  // Faixas separadas por fresta menor que WALK_GAP_MERGE viram uma só antes do filtro: o terreno de voxels (0,5 m) as
  // desenha como uma rocha inteira, mas cada uma sozinha era "lasca fina" e o corpo atravessava a laje (a câmera caía
  // para dentro do boneco por não achar espaço livre).
  const all: Span[] = [];
  for (const sp of solidSpans(level, x, z)) {
    const last = all[all.length - 1];
    if (last && sp.lo - last.hi < WALK_GAP_MERGE) last.hi = Math.max(last.hi, sp.hi);
    else all.push({ lo: sp.lo, hi: sp.hi });
  }
  return all.filter((sp, i) => {
    const above = all[i + 1];
    const thick = sp.hi - sp.lo;
    // Lasca solta no ar mais fina que meio voxel: o terreno de voxels (grade de 0,5 m) quase não a desenha, mas ela
    // barrava o corpo como parede invisível na altura do joelho, entre cortes de alturas diferentes.
    if (i > 0 && thick < FLOATING_SLIVER) return false;
    return thick >= SLIVER_THICKNESS || !above || above.lo - sp.hi >= PLAYER_HEIGHT;
  });
}

/**
 * Teto de caverna (edições de volume) sobre quem tem os pés em `feetY`: a base da rocha mais baixa acima dos pés, no
 * centro e na borda do corpo. Infinity fora das colunas editadas (céu aberto).
 */
export function caveCeiling(level: LevelLayout, x: number, z: number, feetY: number, radius: number): number {
  let ceiling = Infinity;
  for (const [ox, oz] of CEILING_PROBES) {
    const px = x + ox * radius;
    const pz = z + oz * radius;
    if (!touchesColumn(level, px, pz)) continue;
    for (const sp of walkSpans(level, px, pz)) if (sp.lo > feetY + 0.05) ceiling = Math.min(ceiling, sp.lo);
  }
  return ceiling;
}

const CEILING_PROBES: [number, number][] = [
  [0, 0],
  [1, 0],
  [-1, 0],
  [0, 1],
  [0, -1],
];

// Edições de volume (Camada 1): entradas de `dug` com `radius`, aplicadas na ordem em que foram feitas. Cada uma tira
// rocha (corte), põe rocha (Criar, Elevar) ou acerta o chão num plano (Aplainar, Alisar), sempre dentro de um volume
// de contorno irregular em volta do ponto. A física lê as faixas de rocha de cada coluna (solidSpans); o cliente
// desenha o mesmo volume como terreno de voxels (editField).

/** Operação de volume já interpretada. */
export interface EditShape {
  op: 'cut' | 'add' | 'flat';
  x: number;
  y: number;
  z: number;
  radius: number;
  /** Escala vertical do volume (1 = redondo; menos = achatado). */
  v: number;
  /** Corte: chão reto a `cap` raios abaixo do centro. Criar: topo reto a `cap` raios acima. Infinity = sem corte reto. */
  cap: number;
  /** Plano de Aplainar/Alisar: inclinação em x e em z (m por m). */
  sx: number;
  sz: number;
  /**
   * Aplainar novo (kind 'level'): a metade de baixo só vira rocha nas colunas que já têm rocha nessa faixa de altura.
   * O Aplainar antigo ('flat') enchia a bola toda e criava chão sobre a água e fora da beira; continua assim para
   * não mudar o que já foi salvo.
   */
  support?: boolean;
  /**
   * Caixa (kind 'box', ponte de madeira): planta retangular ao longo de (ax, az), meio comprimento `hl` e meia largura
   * `hw`, sem contorno irregular. O topo é o plano (y, sx, sz) e a rocha desce `thick` abaixo dele.
   */
  box?: { ax: number; az: number; hl: number; hw: number; thick: number };
}

/** Quanto a forma passa do raio nominal no máximo (contorno irregular): use para caixas e limites. */
export const DIG_EXTENT = 1.3;
/** Chão do corte (e topo da rocha criada): reto, a esta fração do raio do centro. */
const DIG_FLOOR = 0.3;
/** Meia altura (fração do raio) do volume de Alisar: só acerta o relevo perto do plano, o resto fica. */
export const SMOOTH_BAND = 0.45;
/** Meia altura padrão (fração do raio) de cada pincelada de Elevar e Rebaixar. */
export const VOLUME_STEP = 0.3;

/**
 * Operações de volume do nível, na ordem: os cortes fixos do mapa (fixedDug) e depois as edições (dug). Sem `kind` é
 * o corte de rocha da Remover bloco.
 */
export function editShapes(level: Pick<LevelLayout, 'dug' | 'fixedDug'>): EditShape[] {
  const out: EditShape[] = [];
  for (const d of level.fixedDug?.length ? [...level.fixedDug, ...(level.dug ?? [])] : (level.dug ?? [])) {
    if (!d.radius) continue;
    const r = d.radius;
    const base = { x: d.x, y: d.y ?? 0, z: d.z, radius: r, v: 1, cap: DIG_FLOOR, sx: 0, sz: 0 };
    const v = Math.min(1, Math.max(0.05, (d.height ?? VOLUME_STEP * r) / r));
    switch (d.kind) {
      case 'add':
        out.push({ ...base, op: 'add' });
        break;
      case 'raise':
        out.push({ ...base, op: 'add', v, cap: Infinity });
        break;
      case 'lower':
        out.push({ ...base, op: 'cut', v, cap: Infinity });
        break;
      case 'flat':
        out.push({ ...base, op: 'flat' });
        break;
      case 'level':
        out.push({ ...base, op: 'flat', support: true });
        break;
      case 'ramp': {
        // Estrada da Trilha (trailRoad.ts): Aplainar inclinado e alto, que corta o morro acima da pista e aterra
        // abaixo dela só onde já há rocha (como o Aplainar novo).
        const slope = Math.min(1.5, Math.max(0, d.delta ?? 0));
        const yaw = d.yaw ?? 0;
        const tall = Math.min(ROAD_MAX_V, Math.max(0.3, (d.height ?? r) / r));
        out.push({
          ...base,
          op: 'flat',
          v: tall,
          sx: slope * Math.sin(yaw),
          sz: slope * Math.cos(yaw),
          support: true,
        });
        break;
      }
      case 'box': {
        // Tábua da ponte de madeira (stonework.ts): `radius` é a meia largura, `length` o meio comprimento ao longo de
        // `yaw`, `delta` a subida por metro nesse sentido, `y` o topo no centro e `height` a espessura.
        const hl = Math.min(20, Math.max(0.05, d.length ?? r));
        const hw = r;
        const thick = Math.min(60, Math.max(0.05, d.height ?? 0.5));
        const slope = Math.min(1.5, Math.max(-1.5, d.delta ?? 0));
        const ax = Math.sin(d.yaw ?? 0);
        const az = Math.cos(d.yaw ?? 0);
        out.push({
          ...base,
          op: 'add',
          radius: Math.hypot(hl, hw),
          cap: 0,
          sx: slope * ax,
          sz: slope * az,
          box: { ax, az, hl, hw, thick },
        });
        break;
      }
      case 'smooth': {
        const slope = Math.min(1.5, Math.max(0, d.delta ?? 0));
        const yaw = d.yaw ?? 0;
        out.push({ ...base, op: 'flat', v: SMOOTH_BAND, sx: slope * Math.sin(yaw), sz: slope * Math.cos(yaw) });
        break;
      }
      default:
        out.push({ ...base, op: 'cut' });
    }
  }
  return out;
}

/** Escala vertical máxima da pincelada `ramp` (estrada da Trilha): corte fundo sem deixar teto de rocha. */
export const ROAD_MAX_V = 14;

/** Nome antigo: as operações de volume do nível (cortes e as demais). */
export const digSpheres = editShapes;

/** Lado (m) dos ladrilhos do índice das pinceladas: cada consulta de coluna só percorre as do seu ladrilho. */
const SHAPE_TILE = 8;
interface ShapeIndex {
  all: EditShape[];
  tiles: Map<number, EditShape[]>;
}
const NO_SHAPES: ShapeIndex = { all: [], tiles: new Map() };
const shapeCache = new WeakMap<object, ShapeIndex>();
const tileKey = (tx: number, tz: number) => tx * 65536 + tz;

function shapeIndex(level: LevelLayout): ShapeIndex {
  // Guardadas pela lista de edições (o editor e o servidor trocam a lista inteira a cada edição); sem edições, pela
  // dos cortes fixos.
  const list = level.dug?.length ? level.dug : level.fixedDug;
  if (!list || !list.length) return NO_SHAPES;
  let idx = shapeCache.get(list);
  if (!idx) {
    const all = editShapes(level);
    const tiles = new Map<number, EditShape[]>();
    // Cada pincelada entra nos ladrilhos que a caixa dela (raio × DIG_EXTENT) toca, na ordem original.
    for (const s of all) {
      const R = s.radius * DIG_EXTENT;
      for (let tx = Math.floor((s.x - R) / SHAPE_TILE); tx <= Math.floor((s.x + R) / SHAPE_TILE); tx++)
        for (let tz = Math.floor((s.z - R) / SHAPE_TILE); tz <= Math.floor((s.z + R) / SHAPE_TILE); tz++) {
          const k = tileKey(tx, tz);
          const t = tiles.get(k);
          if (t) t.push(s);
          else tiles.set(k, [s]);
        }
    }
    idx = { all, tiles };
    shapeCache.set(list, idx);
  }
  return idx;
}

function shapesOf(level: LevelLayout): EditShape[] {
  return shapeIndex(level).all;
}

/**
 * Pinceladas que podem alcançar a coluna (x,z), na ordem em que se aplicam. As outras não mudam nada ali (shapeHalf
 * é 0 fora da caixa), então editSpans e editField dão o mesmo resultado com a lista curta.
 */
function shapesAt(level: LevelLayout, x: number, z: number): EditShape[] {
  const idx = shapeIndex(level);
  if (!idx.all.length) return idx.all;
  return idx.tiles.get(tileKey(Math.floor(x / SHAPE_TILE), Math.floor(z / SHAPE_TILE))) ?? NO_SHAPES.all;
}

/** Raio do volume na direção de (x,z): contorno irregular de rocha, fixo (mesmo ruído no servidor e no cliente). */
export function digRadiusAt(s: EditShape, x: number, z: number): number {
  return s.radius * (1 + 0.18 * reliefNoise(x * 30, z * 30, 11) + 0.08 * reliefNoise(x * 80, z * 80, 12));
}

/** Altura do plano de Aplainar/Alisar em (x,z). */
function planeAt(s: EditShape, x: number, z: number): number {
  return s.y + s.sx * (x - s.x) + s.sz * (z - s.z);
}

/** Meia altura do volume na coluna (x,z), ou 0 fora do contorno. */
function shapeHalf(s: EditShape, x: number, z: number): number {
  const R = s.radius * DIG_EXTENT;
  if (Math.abs(x - s.x) > R || Math.abs(z - s.z) > R) return 0;
  if (s.box) return boxInside(s.box, x - s.x, z - s.z) <= 0 ? s.box.thick / 2 : 0;
  const rr = digRadiusAt(s, x, z);
  const d2 = rr * rr - (x - s.x) ** 2 - (z - s.z) ** 2;
  return d2 > 0 ? Math.sqrt(d2) * s.v : 0;
}

/** Distância (m) de (dx, dz) até a beira da planta da caixa: negativa dentro. */
function boxInside(b: NonNullable<EditShape['box']>, dx: number, dz: number): number {
  const along = dx * b.ax + dz * b.az;
  const across = dz * b.ax - dx * b.az;
  return Math.max(Math.abs(along) - b.hl, Math.abs(across) - b.hw);
}

/** Faixa de altura que o volume pode alcançar (para as caixas do terreno de voxels). */
export function shapeBounds(s: EditShape): { minY: number; maxY: number } {
  const R = s.radius * DIG_EXTENT;
  const tilt = (Math.abs(s.sx) + Math.abs(s.sz)) * R;
  if (s.box) return { minY: s.y - tilt - s.box.thick, maxY: s.y + tilt };
  return { minY: s.y - tilt - R * s.v, maxY: s.y + tilt + R * s.v };
}

/** Vão vertical [lo, hi] que um corte abre na coluna (x,z), ou null. O chão do vão é reto. */
export function digSpan(s: EditShape, x: number, z: number): { lo: number; hi: number } | null {
  const h = shapeHalf(s, x, z);
  if (h <= 0) return null;
  const lo = Math.max(s.y - h, s.y - s.cap * s.radius);
  const hi = s.y + h;
  return hi > lo ? { lo, hi } : null;
}

/**
 * Aplica a operação ao valor do terreno `f` em (x,y,z) (positivo = rocha, negativo = vazio). O sinal bate com
 * editSpans: o que a física pisa é o que o terreno de voxels desenha.
 */
export function editField(
  s: EditShape,
  f: number,
  x: number,
  y: number,
  z: number,
  rr = digRadiusAt(s, x, z),
  /** Aplainar novo (`support`): se a metade de baixo enche nesta coluna (ver levelFills). */
  fill = true,
): number {
  if (s.box) {
    const top = planeAt(s, x, z);
    const d = Math.max(boxInside(s.box, x - s.x, z - s.z), y - top, top - s.box.thick - y);
    return Math.max(f, -d);
  }
  const dxz2 = (x - s.x) ** 2 + (z - s.z) ** 2;
  const k = Math.min(1, s.v);
  if (s.op === 'flat') {
    const p = planeAt(s, x, z);
    const e = (Math.sqrt(dxz2 + ((y - p) / s.v) ** 2) - rr) * k;
    // Metade de baixo do volume vira rocha (no Aplainar novo, só onde a coluna já tem chão nela); a de cima, vazio.
    const filled = fill ? Math.max(f, -Math.max(e, y - p)) : f;
    return Math.min(filled, Math.max(e, p - y));
  }
  const e = (Math.sqrt(dxz2 + ((y - s.y) / s.v) ** 2) - rr) * k;
  if (s.op === 'cut') return Math.min(f, Math.max(e, s.y - s.cap * s.radius - y));
  return Math.max(f, -Math.max(e, y - (s.y + s.cap * s.radius)));
}

/** Valor do corte em (x,y,z): negativo dentro (vazio), positivo fora. O sinal bate com digSpan. */
export function digCarve(s: EditShape, x: number, y: number, z: number): number {
  return editField({ ...s, op: 'cut' }, Infinity, x, y, z);
}

type Span = { lo: number; hi: number };

function subtractSpan(spans: Span[], lo: number, hi: number): Span[] {
  const out: Span[] = [];
  for (const sp of spans) {
    if (sp.hi <= lo || sp.lo >= hi) {
      out.push(sp);
      continue;
    }
    if (sp.lo < lo) out.push({ lo: sp.lo, hi: lo });
    if (sp.hi > hi) out.push({ lo: hi, hi: sp.hi });
  }
  return out;
}

function unionSpan(spans: Span[], lo: number, hi: number): Span[] {
  const out: Span[] = [];
  let nlo = lo;
  let nhi = hi;
  for (const sp of spans) {
    if (sp.hi < nlo || sp.lo > nhi) out.push(sp);
    else {
      nlo = Math.min(nlo, sp.lo);
      nhi = Math.max(nhi, sp.hi);
    }
  }
  out.push({ lo: nlo, hi: nhi });
  return out.sort((a, b) => a.lo - b.lo);
}

/** Altura (m) que conta como "sem fim" nas faixas de rocha: abaixo do fundo e acima do teto. */
const SPAN_END = 1e4;

/**
 * Faixas de rocha da coluna antes das edições: o chão `g` e, com teto (`c` finito, ver ceilingHeight), a rocha de
 * cima a partir dele. Teto no chão ou abaixo dele é a coluna toda de rocha (parede da caverna).
 */
function baseSpans(g: number, c: number): Span[] {
  if (c === Infinity) return [{ lo: -SPAN_END, hi: g }];
  if (c <= g) return [{ lo: -SPAN_END, hi: SPAN_END }];
  return [
    { lo: -SPAN_END, hi: g },
    { lo: c, hi: SPAN_END },
  ];
}

/** Faixas de rocha [lo, hi] na coluna (x,z) com relevo `g` (e teto `c`), depois das operações na ordem. */
export function editSpans(shapes: EditShape[], x: number, z: number, g: number, c = Infinity, base?: Span[]): Span[] {
  let spans: Span[] = base ?? baseSpans(g, c);
  for (const s of shapes) {
    const h = shapeHalf(s, x, z);
    if (h <= 0) continue;
    if (s.box) {
      const top = planeAt(s, x, z);
      spans = unionSpan(spans, top - s.box.thick, top);
    } else if (s.op === 'cut') {
      const lo = Math.max(s.y - h, s.y - s.cap * s.radius);
      const hi = s.y + h;
      if (hi > lo) spans = subtractSpan(spans, lo, hi);
    } else if (s.op === 'add') {
      const lo = s.y - h;
      const hi = Math.min(s.y + h, s.y + s.cap * s.radius);
      if (hi > lo) spans = unionSpan(spans, lo, hi);
    } else {
      const p = planeAt(s, x, z);
      const fill = !s.support || spans.some((sp) => sp.lo < p && sp.hi > p - h);
      spans = subtractSpan(spans, p, p + h);
      if (fill) spans = unionSpan(spans, p - h, p);
    }
  }
  return spans;
}

/**
 * Se a pincelada `shapes[i]` (Aplainar novo) enche a metade de baixo na coluna (x,z): só quando as edições anteriores
 * deixam rocha nessa faixa. Mesma regra de editSpans, para o desenho (editField) bater com a física.
 */
export function levelFills(shapes: EditShape[], i: number, x: number, z: number, g: number): boolean {
  const s = shapes[i];
  if (s.op !== 'flat' || !s.support) return true;
  const h = shapeHalf(s, x, z);
  if (h <= 0) return true;
  const p = planeAt(s, x, z);
  return editSpans(shapes.slice(0, i), x, z, g).some((sp) => sp.lo < p && sp.hi > p - h);
}

/** Topo da rocha mais alta na coluna depois das edições (o chão que a água vê). */
export function editedTop(shapes: EditShape[], x: number, z: number, g: number): number {
  let top = -1e4;
  for (const sp of editSpans(shapes, x, z, g)) top = Math.max(top, sp.hi);
  return top;
}

/**
 * Chão da água simulada na coluna (x,z) depois das edições: o fundo do vão mais baixo com pelo menos WATER_GAP_MIN de
 * altura (túnel, arco, ponte criada), ou o topo da rocha se não há vão. `ceil` é a rocha de cima do vão e `roof` o
 * topo da rocha mais alta (Infinity os dois quando é o céu): a água corre por baixo como num cano, e a superfície
 * mostrada fica no teto, a não ser que o nível passe do topo da rocha (aí a água cobre tudo).
 */
export function waterFloorSpan(
  shapes: EditShape[],
  x: number,
  z: number,
  g: number,
): { floor: number; ceil: number; roof: number } {
  const spans = editSpans(shapes, x, z, g);
  for (let n = 0; n < spans.length; n++) {
    const ceil = n + 1 < spans.length ? spans[n + 1].lo : Infinity;
    if (ceil - spans[n].hi >= WATER_GAP_MIN)
      return { floor: spans[n].hi, ceil, roof: ceil === Infinity ? Infinity : spans[spans.length - 1].hi };
  }
  return { floor: spans.length ? spans[spans.length - 1].hi : g, ceil: Infinity, roof: Infinity };
}

/**
 * Superfície da água em que se nada (física): no túnel cheio, o teto; acima do topo da rocha, o próprio nível. O desenho
 * usa o nível sem limite (a rocha esconde a água de dentro dela).
 */
export function shownWaterLevel(level: number, ceil: number, roof: number): number {
  return level > roof ? level : Math.min(level, ceil);
}

/**
 * Valor do terreno de voxels em (x,y,z), com a mesma conta que o cliente desenha (buildVoxelChunk): positivo é rocha,
 * negativo é ar, e o valor é mais ou menos a distância até a superfície. A física usa faixas exatas; o desenho sai de
 * uma grade de 0,5 m suavizada, então a parede desenhada pode ficar até meio voxel para dentro do vão. A câmera usa
 * este valor para nunca ficar dentro da rocha desenhada (lá se via o mapa por dentro).
 */
export function volumeField(level: LevelLayout, x: number, y: number, z: number): number {
  const g = groundHeight(level, x, z);
  // Com teto (camada subterrânea), também é rocha acima da base dele.
  let f = Math.max(g - y, y - ceilingHeight(level, x, z));
  const v = underVoid(level, x, z);
  if (v) f = Math.min(f, Math.max(v.lo - y, y - v.hi));
  const col = cliffColumnAt(level, x, z);
  if (col && Math.abs(f) < cliffReach(col)) f = cliffRockAt(level, col, x, y, z, f);
  const shapes = shapesAt(level, x, z);
  for (let i = 0; i < shapes.length; i++) {
    const s = shapes[i];
    const R = s.radius * DIG_EXTENT + 1;
    if (Math.abs(x - s.x) > R || Math.abs(z - s.z) > R) continue;
    f = editField(s, f, x, y, z, undefined, levelFills(shapes, i, x, z, g));
  }
  return f;
}

/**
 * Verdadeiro se a coluna (x,z) tem mais que o chão simples: alguma operação de volume a alcança, ou há teto de rocha
 * (camada subterrânea). Nessas colunas a física lê as faixas de rocha (solidSpans) em vez de só groundHeight.
 */
function touchesColumn(level: LevelLayout, x: number, z: number): boolean {
  if (ceilingHeight(level, x, z) < Infinity) return true;
  const v = underVoid(level, x, z);
  if (v && v.hi > v.lo) return true;
  if (cliffColumnAt(level, x, z)) return true;
  for (const s of shapesAt(level, x, z)) if (shapeHalf(s, x, z) > 0) return true;
  return false;
}

/** Faixas de rocha [lo, hi] da coluna (x,z), em ordem de altura: o relevo com as edições de volume. */
export function solidSpans(level: LevelLayout, x: number, z: number): Span[] {
  const g = groundHeight(level, x, z);
  const c = ceilingHeight(level, x, z);
  const col = cliffColumnAt(level, x, z);
  let base = col ? cliffBaseSpansCached(level, col, x, z, g) : undefined;
  const v = underVoid(level, x, z);
  if (v && v.hi > v.lo) base = subtractSpan(base ?? baseSpans(g, c), v.lo, v.hi);
  return editSpans(shapesAt(level, x, z), x, z, g, c, base);
}

/** Passo (m) da amostragem das lajes dos paredões na coluna. */
const CLIFF_SAMPLE = 0.2;

/**
 * Coluna de lajes dos paredões (cliffRocks.ts) em (x,z), só nos mapas marcados com `cliffRocks` (Camada 1, onde são
 * desenhadas). Guardada por ponto: a física pergunta pela mesma coluna muitas vezes por passo.
 */
const cliffCache = new Map<number, CliffColumn | null>();
let cliffCacheLevel: LevelLayout | null = null;
function cliffColumnAt(level: LevelLayout, x: number, z: number): CliffColumn | null {
  const hm = level.heightmap;
  if (!hm || hm.ceilingData || !level.cliffRocks) return null;
  if (cliffCacheLevel !== level || cliffCache.size > 50000) {
    cliffCache.clear();
    cliffCacheLevel = level;
  }
  const key = Math.round(x * 20) * 1e6 + Math.round(z * 20);
  let col = cliffCache.get(key);
  if (col === undefined) {
    col = cliffColumn(level, x, z);
    cliffCache.set(key, col);
  }
  return col;
}

/**
 * Faixas das lajes guardadas num ponto a cada CLIFF_GRID m (servidor e cliente arredondam igual, então batem): a
 * física consulta a mesma volta do jogador dezenas de vezes por passo, e cada coluna custa ~40 contas da laje.
 */
const CLIFF_GRID = 0.1;
const cliffSpanCache = new Map<number, Span[]>();
let cliffSpanLevel: LevelLayout | null = null;
function cliffBaseSpansCached(level: LevelLayout, col: CliffColumn, x: number, z: number, g: number): Span[] {
  if (cliffSpanLevel !== level || cliffSpanCache.size > 200000) {
    cliffSpanCache.clear();
    cliffSpanLevel = level;
  }
  const i = Math.round(x / CLIFF_GRID);
  const k = Math.round(z / CLIFF_GRID);
  const key = i * 1e6 + k;
  let spans = cliffSpanCache.get(key);
  if (!spans) {
    const qx = i * CLIFF_GRID;
    const qz = k * CLIFF_GRID;
    const base = cliffBaseSpans(level, col, qx, qz, groundHeight(level, qx, qz));
    // Guardadas em relação ao chão do ponto: no ponto pedido somam o chão dele (a laje segue o relevo).
    spans = base.map((sp) => ({ lo: sp.lo - groundHeight(level, qx, qz), hi: sp.hi - groundHeight(level, qx, qz) }));
    cliffSpanCache.set(key, spans);
  }
  return spans.map((sp) => ({ lo: sp.lo + g, hi: sp.hi + g }));
}

/** Faixas de rocha do relevo com as lajes do paredão (a mesma conta do desenho), antes das edições. */
function cliffBaseSpans(level: LevelLayout, col: CliffColumn, x: number, z: number, g: number): Span[] {
  const { up, down } = cliffSpan(col);
  const lo = g - down;
  const hi = g + up;
  const spans: Span[] = [];
  let start = -SPAN_END;
  let prevY = lo;
  let prevF = cliffRockAt(level, col, x, lo, z, g - lo);
  if (prevF <= 0) {
    spans.push({ lo: -SPAN_END, hi: lo });
    start = NaN;
  }
  for (let y = lo + CLIFF_SAMPLE; y <= hi + 1e-6; y += CLIFF_SAMPLE) {
    const f = cliffRockAt(level, col, x, y, z, g - y);
    if (f > 0 !== prevF > 0) {
      const t = prevF / (prevF - f);
      const yc = prevY + (y - prevY) * t;
      if (prevF > 0) spans.push({ lo: start, hi: yc });
      else start = yc;
    }
    prevY = y;
    prevF = f;
  }
  if (prevF > 0) spans.push({ lo: start, hi: hi });
  return spans.filter((sp) => sp.hi - sp.lo > 0.02);
}

/** Vãos verticais [lo, hi] que os cortes abrem na coluna (x,z). */
export function sphereSpans(level: LevelLayout, x: number, z: number): { lo: number; hi: number }[] {
  const out: { lo: number; hi: number }[] = [];
  for (const s of shapesAt(level, x, z)) {
    if (s.op !== 'cut') continue;
    const span = digSpan(s, x, z);
    if (span) out.push(span);
  }
  return out;
}

/** Verdadeiro se o ponto ficou vazio por uma edição de volume (fora da rocha numa coluna editada). */
export function insideDigSphere(level: LevelLayout, x: number, y: number, z: number, margin = 0): boolean {
  if (!touchesColumn(level, x, z)) return false;
  return !solidSpans(level, x, z).some((sp) => y > sp.lo - margin && y < sp.hi + margin);
}

/** Verdadeiro se o ponto é rocha: abaixo do relevo (com as edições de volume) e fora de bloco cavado. */
export function pointSolid(level: LevelLayout, x: number, y: number, z: number): boolean {
  const bx = Math.floor(x);
  const bz = Math.floor(z);
  if (isDugBlock(level, bx, Math.floor(y), bz)) return false;
  if (columnDug(level, bx, bz)) return blockSolid(level, bx, Math.floor(y), bz);
  const hm = level.heightmap;
  if (!hm) return false;
  if (x < hm.minX || z < hm.minZ || x > hm.minX + (hm.cols - 1) * hm.cell || z > hm.minZ + (hm.rows - 1) * hm.cell) {
    return true; // fora da grade é parede
  }
  if (!touchesColumn(level, x, z)) return y < groundHeight(level, x, z);
  return solidSpans(level, x, z).some((sp) => y > sp.lo && y < sp.hi);
}

/**
 * Rocha na altura do corpo, entre `from` e `to`, depois das edições de volume. Usa todas as faixas (solidSpans), as
 * mesmas que o empurrão para fora da rocha enxerga: com walkSpans, uma lasca fina solta no ar na altura do peito
 * deixava andar e o empurrão devolvia o boneco, que ficava indo e voltando parado. A lasca da canela não entra aqui
 * (`from` já começa acima do degrau).
 */
function sphereBodyBlocked(level: LevelLayout, x: number, z: number, from: number, to: number): boolean {
  return solidSpans(level, x, z).some((sp) => sp.lo < to && sp.hi > from);
}

/**
 * Verdadeiro se alguma rocha das edições de volume ocupa a faixa de altura [from, to] na coluna (x,z). É a mesma conta
 * de bodyBlocked, para o empurrão para fora da rocha (movement.ts) enxergar a laje fina que barra a passagem: com
 * pontos soltos, ela passava entre dois deles e o boneco ficava preso dentro dela sem ser empurrado.
 */
export function rockInBody(level: LevelLayout, x: number, z: number, from: number, to: number): boolean {
  return touchesColumn(level, x, z) && sphereBodyBlocked(level, x, z, from, to);
}

function blockDigFloor(level: LevelLayout, x: number, z: number, feetY: number): number {
  const base = groundHeight(level, x, z);
  const bx = Math.floor(x);
  const bz = Math.floor(z);
  if (!columnDug(level, bx, bz)) return base;
  // Bloco mais alto do terreno nesta coluna (o que está logo sob a superfície).
  const top = Math.ceil(base - 0.5) - 1;
  let by = Math.floor(feetY + 0.3) - 1;
  const lowest = by - 80;
  while (by > lowest && !blockSolid(level, bx, by, bz)) by--;
  // Chão da superfície intacta: a altura exata do relevo. Se o bloco do topo foi cavado, o chão é o bloco sólido abaixo.
  if (by === top) return base;
  return by + 1;
}

/**
 * Verdadeiro se há bloco sólido na altura do corpo da coluna de destino, quando a coluna ou a de origem foi cavada.
 * Degraus baixos (até STEP_HEIGHT) não contam: só a rocha em volta de um túnel ou de uma escavação bloqueia.
 */
export function bodyBlocked(
  level: LevelLayout,
  fromX: number,
  fromZ: number,
  toX: number,
  toZ: number,
  feetY: number,
  height = PLAYER_HEIGHT,
): boolean {
  if (shapesOf(level).length || level.heightmap?.ceilingData) {
    // Só conta onde há edição de volume (ou teto) na origem ou no destino: no resto vale o relevo normal.
    const near = touchesColumn(level, toX, toZ) || touchesColumn(level, fromX, fromZ);
    if (near && sphereBodyBlocked(level, toX, toZ, feetY + DUG_STEP + 0.05, feetY + height - 0.05)) return true;
  }
  if (!digIndex(level)) return false;
  const bx = Math.floor(toX);
  const bz = Math.floor(toZ);
  if (!columnDug(level, bx, bz) && !columnDug(level, Math.floor(fromX), Math.floor(fromZ))) return false;
  const from = feetY + DUG_STEP + 0.05;
  const to = feetY + height - 0.05;
  for (let by = Math.floor(from); by <= Math.floor(to); by++) {
    if (blockSolid(level, bx, by, bz)) return true;
  }
  return false;
}

/** Soma dos ajustes de Elevar/Rebaixar em (x,z). */
export function terrainBumpAt(level: Pick<LevelLayout, 'terrain'>, x: number, z: number): number {
  return bumpSum(level as LevelLayout, x, z);
}

function bumpSum(level: LevelLayout, x: number, z: number): number {
  let h = 0;
  for (const b of level.terrain ?? []) {
    const d = Math.hypot(x - b.x, z - b.z);
    if (d < b.radius) h += b.delta * smooth(1 - d / b.radius);
  }
  return h;
}

function bumps(level: LevelLayout, x: number, z: number): number {
  return Math.max(-0.9, bumpSum(level, x, z));
}

/**
 * Altura para assentar um objeto de base larga no relevo: o ponto mais baixo do chão sob a base (centro e dois anéis
 * de 8 pontos), um pouco abaixo. Em encosta ou no alto de um morro a base afunda de um lado em vez de flutuar do
 * outro. Com raio 0, é a altura do chão no ponto.
 */
export function settleHeight(level: LevelLayout, x: number, z: number, radius: number): number {
  let low = groundHeight(level, x, z);
  if (radius <= 0) return low;
  for (const r of [radius * 0.5, radius]) {
    for (let k = 0; k < 8; k++) {
      const a = (k / 8) * Math.PI * 2;
      low = Math.min(low, groundHeight(level, x + Math.cos(a) * r, z + Math.sin(a) * r));
    }
  }
  return low - Math.min(0.15, radius * 0.05);
}

// Terreno de voxels (Camada 1): caixas em volta das edições de volume. Ali o cliente desenha o volume "abaixo do relevo e
// fora das bolas" como malha lisa, e a física usa a mesma altura (a do modelo, sem as pinceladas do editor).

/** Caixa (em x,z) do terreno de voxels. */
export interface VoxelRegion {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}

/** Margem (m) em volta das bolas: o terreno de voxels cobre um pedaço do morro além da caverna. */
export const VOXEL_MARGIN = 3;
/** Lado (m) dos pedaços do terreno de voxels: as caixas seguem essa grade, e o cliente refaz só os pedaços que mudam. */
export const VOXEL_CHUNK = 8;

const regionCache = new WeakMap<object, VoxelRegion[]>();

/** Caixas do terreno de voxels: uma por grupo de bolas cavadas que se encostam (com a margem). */
export function voxelRegions(level: Pick<LevelLayout, 'dug'>): VoxelRegion[] {
  const key = level.dug;
  if (!key || !key.length) return [];
  const hit = regionCache.get(key);
  if (hit) return hit;
  const boxes: VoxelRegion[] = editShapes(level).map((s) => ({
    minX: s.x - s.radius * DIG_EXTENT - VOXEL_MARGIN,
    maxX: s.x + s.radius * DIG_EXTENT + VOXEL_MARGIN,
    minZ: s.z - s.radius * DIG_EXTENT - VOXEL_MARGIN,
    maxZ: s.z + s.radius * DIG_EXTENT + VOXEL_MARGIN,
  }));
  for (let i = 0; i < boxes.length; i++) {
    for (let j = i + 1; j < boxes.length; j++) {
      const a = boxes[i];
      const b = boxes[j];
      if (a.minX <= b.maxX && b.minX <= a.maxX && a.minZ <= b.maxZ && b.minZ <= a.maxZ) {
        boxes[i] = {
          minX: Math.min(a.minX, b.minX),
          maxX: Math.max(a.maxX, b.maxX),
          minZ: Math.min(a.minZ, b.minZ),
          maxZ: Math.max(a.maxZ, b.maxZ),
        };
        boxes.splice(j, 1);
        j = i; // a caixa cresceu: confere de novo as outras
      }
    }
  }
  // Alinha à grade dos pedaços (só cresce): cada caixa é um conjunto inteiro de pedaços.
  const snapped = boxes.map((b) => ({
    minX: Math.floor(b.minX / VOXEL_CHUNK) * VOXEL_CHUNK,
    maxX: Math.ceil(b.maxX / VOXEL_CHUNK) * VOXEL_CHUNK,
    minZ: Math.floor(b.minZ / VOXEL_CHUNK) * VOXEL_CHUNK,
    maxZ: Math.ceil(b.maxZ / VOXEL_CHUNK) * VOXEL_CHUNK,
  }));
  boxes.length = 0;
  boxes.push(...snapped);
  regionCache.set(key, boxes);
  return boxes;
}

/** Verdadeiro se (x,z) está no terreno de voxels, recuado `inset` m da borda da caixa. */
export function inVoxelRegion(level: Pick<LevelLayout, 'dug'>, x: number, z: number, inset = 0): boolean {
  for (const r of voxelRegions(level)) {
    if (x >= r.minX + inset && x <= r.maxX - inset && z >= r.minZ + inset && z <= r.maxZ - inset) return true;
  }
  return false;
}

/**
 * Altura de um item do editor em relação ao relevo, corrigida para cavernas: um `y` negativo (item posto dentro de
 * um corte) vira a distância até o chão real da caverna embaixo do item, e não um valor fixo medido no ponto da mira.
 */
export function caveOffset(level: LevelLayout, x: number, z: number, y: number | undefined): number {
  const off = y ?? 0;
  if (off > -0.3) return off;
  const g = groundHeight(level, x, z);
  // O chão de vão (caverna) mais perto da altura guardada: se ela caiu dentro da rocha (item antigo ou mira na
  // parede), o item vai para o chão aberto mais próximo em vez de ficar enterrado.
  const target = g + off;
  let best: number | null = null;
  for (const sp of solidSpans(level, x, z)) {
    if (sp.hi < -1e3) continue;
    const lo = walkFloor(level, x, z, sp.hi + 0.3);
    if (best === null || Math.abs(lo - target) < Math.abs(best - target)) best = lo;
  }
  return (best ?? walkFloor(level, x, z, target + 0.6)) - g;
}
