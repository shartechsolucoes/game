// Biomas da Camada 1: cada ponto do mapa pertence (com mistura nas bordas) a uma região. As regiões vêm do mapa de
// referência desenhado: scripts/gerar-camada1.mjs grava a grade layer1-biomes.json (um caractere por célula: c campos,
// f floresta, d deserto, n neve, v vulcão), e aqui ela é amaciada e tem a borda entortada por ruído.
// Usado pelo shader do terreno (textura de pesos), pelo minimapa e por scripts/biomas-camada1.ts (relevo de cada bioma).
// `lava` no mesmo arquivo: máscara de 4 m (1 = lava) que o shader pinta e acende; só visual.

import gridRaw from './layer1-biomes.json' with { type: 'json' };

export type BiomeId = 'campos' | 'floresta' | 'deserto' | 'neve' | 'vulcao';

/** Quanto (m) o ruído entorta as bordas. */
const WARP = 14;
/** Células do amaciado entre regiões (grade de 8 m). */
const SOFTEN = 1;

function hash(x: number, y: number): number {
  let h = (Math.imul(x | 0, 374761393) + Math.imul(y | 0, 668265263)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}
function noise(x: number, y: number): number {
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  const fx = x - xi;
  const fy = y - yi;
  const ux = fx * fx * (3 - 2 * fx);
  const uy = fy * fy * (3 - 2 * fy);
  const a = hash(xi, yi);
  const b = hash(xi + 1, yi);
  const c = hash(xi, yi + 1);
  const d = hash(xi + 1, yi + 1);
  return a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy;
}
/** Ruído fractal 0–1 (média ~0,5), o mesmo dos scripts de relevo. */
export function biomeNoise(x: number, y: number, oct = 4): number {
  let v = 0;
  let a = 0.5;
  let norm = 0;
  for (let i = 0; i < oct; i++) {
    v += a * noise(x, y);
    norm += a;
    const nx = x * 0.8 - y * 0.6;
    y = (x * 0.6 + y * 0.8) * 2.03 + 17.1;
    x = nx * 2.03 + 31.7;
    a *= 0.5;
  }
  return v / norm;
}

export type BiomeWeights = Record<BiomeId, number>;
export const BIOME_IDS: readonly BiomeId[] = ['campos', 'floresta', 'deserto', 'neve', 'vulcao'];
/** Letra de cada bioma na grade, na ordem de BIOME_IDS. */
const LETTERS = 'cfdnv';

let softGrids: Float32Array[] | undefined;

/** Uma grade amaciada (0–1) por bioma, na ordem de BIOME_IDS. */
function biomeGrids(): Float32Array[] {
  if (softGrids) return softGrids;
  const { cols, rows, data } = gridRaw;
  softGrids = BIOME_IDS.map((_, b) => {
    const out = new Float32Array(cols * rows);
    for (let j = 0; j < rows; j++) {
      for (let i = 0; i < cols; i++) {
        let hit = 0;
        let n = 0;
        for (let q = Math.max(0, j - SOFTEN); q <= Math.min(rows - 1, j + SOFTEN); q++) {
          for (let p = Math.max(0, i - SOFTEN); p <= Math.min(cols - 1, i + SOFTEN); p++, n++) {
            if (data[q * cols + p] === LETTERS[b]) hit++;
          }
        }
        out[j * cols + i] = hit / n;
      }
    }
    return out;
  });
  return softGrids;
}

let uniform: BiomeId | undefined;

/**
 * Um bioma só no mapa inteiro, sem lava: os mundos dos jogadores não seguem o desenho da ilha principal. Vale para a
 * página toda, então só o cliente usa (o servidor tem a ilha e os mundos no mesmo processo).
 */
export function setUniformBiome(id: BiomeId | undefined): void {
  uniform = id;
}

/** Peso (0–1, somam 1) de cada bioma em (x, z). */
export function biomeWeights(x: number, z: number): BiomeWeights {
  if (uniform) return { campos: 0, floresta: 0, deserto: 0, neve: 0, vulcao: 0, [uniform]: 1 };
  const wx = x + (biomeNoise(x / 45 + 3.1, z / 45 - 7.4) - 0.5) * 2 * WARP;
  const wz = z + (biomeNoise(x / 45 - 11.2, z / 45 + 5.6) - 0.5) * 2 * WARP;
  const { cols, rows, cell, minX, minZ } = gridRaw;
  const u = Math.min(cols - 1.001, Math.max(0, (wx - minX) / cell));
  const v = Math.min(rows - 1.001, Math.max(0, (wz - minZ) / cell));
  const i = Math.floor(u);
  const j = Math.floor(v);
  const a = u - i;
  const b = v - j;
  const k = j * cols + i;
  const w: BiomeWeights = { campos: 0, floresta: 0, deserto: 0, neve: 0, vulcao: 0 };
  const grids = biomeGrids();
  BIOME_IDS.forEach((id, n) => {
    const g = grids[n];
    w[id] = (g[k] * (1 - a) + g[k + 1] * a) * (1 - b) + (g[k + cols] * (1 - a) + g[k + cols + 1] * a) * b;
  });
  return w;
}

/** Máscara da lava (grade própria, 1 caractere por célula: 1 = lava), gravada por scripts/gerar-camada1.mjs. */
const lavaRaw = (
  gridRaw as { lava?: { minX: number; minZ: number; cell: number; cols: number; rows: number; data: string } }
).lava;

/** 1 onde o chão da Camada 1 é lava (só visual), 0 fora; vizinho mais próximo. */
export function lavaAt(x: number, z: number): number {
  if (!lavaRaw || uniform) return 0;
  const i = Math.round((x - lavaRaw.minX) / lavaRaw.cell);
  const j = Math.round((z - lavaRaw.minZ) / lavaRaw.cell);
  if (i < 0 || j < 0 || i >= lavaRaw.cols || j >= lavaRaw.rows) return 0;
  return lavaRaw.data.charCodeAt(j * lavaRaw.cols + i) === 49 ? 1 : 0;
}

/** Bioma dominante em (x, z). */
export function biomeAt(x: number, z: number): BiomeId {
  const w = biomeWeights(x, z);
  let best: BiomeId = 'campos';
  for (const id of BIOME_IDS) if (w[id] > w[best]) best = id;
  return best;
}

/** Grade de pesos dos biomas (BIOME_IDS.length por célula), para o shader e o minimapa lerem sem recalcular. */
export interface BiomeMap {
  minX: number;
  minZ: number;
  step: number;
  cols: number;
  rows: number;
  weights: Float32Array;
}

let cachedMap: { key: string; map: BiomeMap } | undefined;

/** Grade dos biomas sobre o retângulo dado (célula `step` m), guardada em cache pelo retângulo. */
export function biomeMap(minX: number, minZ: number, width: number, depth: number, step = 4): BiomeMap {
  const key = `${minX},${minZ},${width},${depth},${step}`;
  if (cachedMap?.key === key) return cachedMap.map;
  const cols = Math.ceil(width / step) + 1;
  const rows = Math.ceil(depth / step) + 1;
  const n = BIOME_IDS.length;
  const weights = new Float32Array(cols * rows * n);
  for (let j = 0; j < rows; j++) {
    for (let i = 0; i < cols; i++) {
      const x = minX + i * step;
      const z = minZ + j * step;
      const w = biomeWeights(x, z);
      const k = j * cols + i;
      BIOME_IDS.forEach((id, b) => (weights[k * n + b] = w[id]));
    }
  }
  const map = { minX, minZ, step, cols, rows, weights };
  cachedMap = { key, map };
  return map;
}

/** Bioma dominante lido da grade (vizinho mais próximo). */
export function biomeOfMap(map: BiomeMap, x: number, z: number): BiomeId {
  const i = Math.min(map.cols - 1, Math.max(0, Math.round((x - map.minX) / map.step)));
  const j = Math.min(map.rows - 1, Math.max(0, Math.round((z - map.minZ) / map.step)));
  const n = BIOME_IDS.length;
  const k = (j * map.cols + i) * n;
  let best = 0;
  for (let b = 1; b < n; b++) if (map.weights[k + b] > map.weights[k + best]) best = b;
  return BIOME_IDS[best];
}
