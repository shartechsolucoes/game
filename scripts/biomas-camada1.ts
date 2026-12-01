// Relevo próprio dos biomas da Camada 1 (shared/biomes.ts), só somando altura (a montanha grande e o resto do relevo
// ficam): platôs verdes em degraus na floresta, pilares de rocha no deserto (só nas áreas planas) e cristas nas montanhas de neve.
//
// Roda depois de expandir-camada1.mjs, sobre packages/shared/src/layer1-height.json.
// Guarda backup em packages/server/backups/layer1-height-antes-biomas-*.json e marca `biomas` (só roda uma vez).
// Nada muda perto do nascimento, do portal, do mercador, das peças fixas nem do que está salvo no banco.
//
// Uso: npx tsx scripts/biomas-camada1.ts

import { gravarAlturas, lerAlturas } from './layer1-dados.mjs';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { biomeMap, biomeNoise, BIOME_IDS } from '@ambar/shared';

const RAIZ = join(dirname(fileURLToPath(import.meta.url)), '..');
const ARQ = join(RAIZ, 'packages', 'shared', 'src', 'layer1-height.json');
const CUSTOM = join(RAIZ, 'packages', 'shared', 'src', 'layer1-custom.json');

/** Altura (m sobre o mar) a partir da qual as cristas de neve começam a subir. */
const CRISTA_MIN = Number(process.env.CRISTA_MIN ?? 12);

/** Quanto (0–1) dos morros do deserto é tirado: o deserto é plano, as montanhas ficam nos campos verdes. */
const DESERTO_ACHATA = 0.7;

const hm = JSON.parse(await readFile(ARQ, 'utf8'));
hm.data = lerAlturas(hm); // formato compacto (data16) ou lista
if (hm.biomas) {
  console.error('O relevo dos biomas já foi aplicado (campo `biomas`). Restaure o backup antes de rodar de novo.');
  process.exit(1);
}
const pasta = join(RAIZ, 'packages', 'server', 'backups');
await mkdir(pasta, { recursive: true });
await writeFile(join(pasta, `layer1-height-antes-biomas-${Date.now()}.json`), JSON.stringify(hm));

const smooth = (a: number, b: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};
const {
  cell: C,
  cols,
  rows,
  minX,
  minZ,
  seaLevel: sea,
} = hm as {
  cell: number;
  cols: number;
  rows: number;
  minX: number;
  minZ: number;
  seaLevel: number;
};
const data = hm.data as number[];
const cells = (m: number) => Math.max(1, Math.round(m / C));

function boxMean(src: Float32Array, r: number): Float32Array {
  const W = cols + 1;
  const sat = new Float64Array(W * (rows + 1));
  for (let j = 0; j < rows; j++) {
    let row = 0;
    for (let i = 0; i < cols; i++) {
      row += src[j * cols + i];
      sat[(j + 1) * W + i + 1] = sat[j * W + i + 1] + row;
    }
  }
  const out = new Float32Array(cols * rows);
  for (let j = 0; j < rows; j++) {
    const j0 = Math.max(0, j - r);
    const j1 = Math.min(rows, j + r + 1);
    for (let i = 0; i < cols; i++) {
      const i0 = Math.max(0, i - r);
      const i1 = Math.min(cols, i + r + 1);
      out[j * cols + i] =
        (sat[j1 * W + i1] - sat[j0 * W + i1] - sat[j1 * W + i0] + sat[j0 * W + i0]) / ((j1 - j0) * (i1 - i0));
    }
  }
  return out;
}

// Longe da costa (os platôs não caem no mar).
const isLand = new Float32Array(cols * rows);
for (let k = 0; k < data.length; k++) isLand[k] = data[k] / 100 > sea + 1 ? 1 : 0;
const landFrac = boxMean(isLand, cells(40));

// Áreas protegidas.
const prot = new Float32Array(cols * rows).fill(1);
function protect(x: number, z: number, r: number) {
  const r0 = r + 8;
  const r1 = r + 40;
  const i0 = Math.max(0, Math.floor((x - r1 - minX) / C));
  const i1 = Math.min(cols - 1, Math.ceil((x + r1 - minX) / C));
  const j0 = Math.max(0, Math.floor((z - r1 - minZ) / C));
  const j1 = Math.min(rows - 1, Math.ceil((z + r1 - minZ) / C));
  for (let j = j0; j <= j1; j++)
    for (let i = i0; i <= i1; i++) {
      const k = j * cols + i;
      prot[k] = Math.min(prot[k], smooth(r0, r1, Math.hypot(minX + i * C - x, minZ + j * C - z)));
    }
}
const pontos: { x: number; z: number; r: number }[] = [{ x: 0, z: 0, r: 45 }];
if (hm.portal) pontos.push({ x: hm.portal.x, z: hm.portal.z, r: 15 });
const custom = JSON.parse(await readFile(CUSTOM, 'utf8')) as Record<string, unknown>;
for (const v of Object.values(custom)) {
  if (Array.isArray(v))
    for (const o of v) if (o && typeof o.x === 'number') pontos.push({ x: o.x, z: o.z, r: (o.radius ?? 2) + 3 });
  const o = v as { x?: number; z?: number };
  if (o && !Array.isArray(v) && typeof o.x === 'number') pontos.push({ x: o.x, z: o.z!, r: 20 });
}
const salvos = await savedEdits();
for (const o of salvos) pontos.push({ x: o.x, z: o.z, r: (o.radius ?? 2) + 3 });
for (const p of pontos) protect(p.x, p.z, p.r);

// Áreas planas (os pilares e platôs só nascem nelas; morros e a montanha grande ficam como estão).
const H = Float32Array.from(data, (v) => v / 100);
const Hb = boxMean(H, cells(8));
const g = cells(4);
const flat = new Float32Array(cols * rows);
for (let j = 0; j < rows; j++)
  for (let i = 0; i < cols; i++) {
    const ia = Math.max(0, i - g);
    const ib = Math.min(cols - 1, i + g);
    const ja = Math.max(0, j - g);
    const jb = Math.min(rows - 1, j + g);
    const dx = (Hb[j * cols + ib] - Hb[j * cols + ia]) / ((ib - ia) * C || 1);
    const dz = (Hb[jb * cols + i] - Hb[ja * cols + i]) / ((jb - ja) * C || 1);
    flat[j * cols + i] = 1 - smooth(0.08, 0.25, Math.hypot(dx, dz));
  }
const flatMask = boxMean(flat, cells(10));

const map = biomeMap(minX, minZ, (cols - 1) * C, (rows - 1) * C);
const nB = BIOME_IDS.length;
const idx = (id: (typeof BIOME_IDS)[number]) => BIOME_IDS.indexOf(id);
const [iF, iD, iN] = [idx('floresta'), idx('deserto'), idx('neve')];
const area = { platos: 0, pilares: 0, cristas: 0 };
for (let j = 0; j < rows; j++) {
  const z = minZ + j * C;
  for (let i = 0; i < cols; i++) {
    const k = j * cols + i;
    const coast = smooth(0.9, 1, landFrac[k]);
    const p = prot[k];
    if (p < 0.002) continue;
    const x = minX + i * C;
    const bi = Math.min(map.cols - 1, Math.round((x - map.minX) / map.step));
    const bj = Math.min(map.rows - 1, Math.round((z - map.minZ) / map.step));
    const bw = (b: number) => map.weights[(bj * map.cols + bi) * nB + b];
    let add = 0;
    const fl = flatMask[k] * coast;
    // Floresta: platôs verdes em degraus (um degrau baixo que se sobe a pé e um topo de penhasco).
    const wF = smooth(0.45, 0.85, bw(iF)) * fl;
    if (wF > 0.002) {
      const q = biomeNoise(x / 130 + 40, z / 130 - 25, 4);
      const pl = 9 * smooth(0.48, 0.56, q) + 12 * smooth(0.62, 0.645, q);
      if (pl * wF > 0.1) area.platos++;
      add += pl * wF;
    }
    // Deserto plano: os morros que já existiam ali baixam (DESERTO_ACHATA da altura sobre o mar), a praia fica.
    const wDesert = smooth(0.45, 0.85, bw(iD)) * coast;
    if (wDesert > 0.002) add -= Math.max(0, data[k] / 100 - sea) * DESERTO_ACHATA * wDesert;
    // Deserto: pilares e mesas de rocha (topo plano, paredes retas).
    const wD = smooth(0.45, 0.85, bw(iD)) * fl;
    if (wD > 0.002) {
      const q = biomeNoise(x / 55 - 13, z / 55 + 21, 3);
      const pil = 18 * smooth(0.7, 0.73, q) + 8 * smooth(0.6, 0.66, biomeNoise(x / 140 + 3, z / 140 + 8, 3));
      if (pil * wD > 0.1) area.pilares++;
      add += pil * wD;
    }
    // Neve: cristas de montanha (somam aos morros que já existem).
    const wN = smooth(0.4, 0.85, bw(iN)) * coast;
    if (wN > 0.002) {
      const r = 1 - Math.abs(2 * biomeNoise(x / 170 + 9, z / 170 - 4, 4) - 1);
      const cr = 32 * smooth(0.55, 0.95, r * r);
      if (cr * wN > 0.1) area.cristas++;
      // Cristas só nos morros (chão acima de CRISTA_MIN sobre o mar): nas baixadas elas fechavam a saída do lago do
      // centro e a água subia até o nascimento.
      add += cr * wN * smooth(sea + CRISTA_MIN, sea + CRISTA_MIN + 8, data[k] / 100);
    }
    // Baixadas e leitos de rio ficam como estão: uma crista ali fechava a saída do lago do centro e a água subia até
    // o nascimento.
    const low = smooth(sea + 1.5, sea + 4.5, data[k] / 100);
    data[k] += Math.round(add * p * low * 100);
  }
}

const km2 = (n: number) => ((n * C * C) / 1e6).toFixed(2);
console.log(
  `Platôs ${km2(area.platos)} km², pilares ${km2(area.pilares)} km², ` +
    `cristas de neve ${km2(area.cristas)} km² (${pontos.length} pontos protegidos).`,
);
hm.biomas = { platos: true, pilares: true, cristas: true };
gravarAlturas(hm, hm.data);
await writeFile(ARQ, JSON.stringify(hm));

/** Itens com posição salvos no banco para a Camada 1 (só leitura). Sem banco, segue sem eles. */
async function savedEdits(): Promise<{ x: number; z: number; radius?: number }[]> {
  try {
    const require = createRequire(join(RAIZ, 'packages', 'server', 'package.json'));
    const mysql = require('mysql2/promise');
    const env: Record<string, string> = {};
    for (const l of (await readFile(join(RAIZ, '.env'), 'utf8')).split(/\r?\n/)) {
      const m = l.match(/^\s*([A-Z_]+)\s*=\s*(.*)$/);
      if (m) env[m[1]] = m[2].replace(/^["']|["']$/g, '');
    }
    const pool = mysql.createPool({
      host: env.DB_HOST,
      port: Number(env.DB_PORT ?? 3306),
      user: env.DB_USER,
      password: env.DB_PASSWORD,
      database: env.DB_NAME,
      connectionLimit: 1,
    });
    const [r] = await pool.query('SELECT data FROM layer_custom WHERE layer_id = 1');
    await pool.end();
    if (!r.length) return [];
    const d = typeof r[0].data === 'string' ? JSON.parse(r[0].data) : r[0].data;
    const out: { x: number; z: number; radius?: number }[] = [];
    for (const [chave, v] of Object.entries(d)) {
      if (chave === 'openCells' || !Array.isArray(v)) continue;
      for (const o of v) if (o && typeof o.x === 'number' && typeof o.z === 'number') out.push(o);
    }
    return out;
  } catch (e) {
    console.warn('Sem acesso ao banco; só as áreas fixas ficam protegidas.', (e as Error).message);
    return [];
  }
}
