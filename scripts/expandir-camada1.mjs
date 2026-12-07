// Aumenta a Camada 1: junta uma faixa nova de terra a leste (+X) e põe colinas e morros nas áreas planas.
//
// Lê packages/shared/src/layer1-height.json (o mapa de alturas de scripts/bake-layer1-height.mjs) e grava por cima,
// com cópia em packages/server/backups/layer1-height-antes-expandir-*.json. Roda uma vez só (marca `expandido`).
// Se o mapa for refeito pelo bake, rode este script de novo.
//
// - Terra nova: `LESTE_M` metros a mais no lado +X. Começa emendando no perfil da beira atual, vira planície com
//   litoral irregular e desce para o mar no fim (mar fundo = parede, a borda natural do mapa).
// - Deserto: na terra nova, a partir de DESERTO_X, o chão vira dunas (cristas tortas de 3 a 12 m) em vez de colinas.
// - Relevo: onde o chão é plano e longe da costa, soma colinas suaves (0–8 m) e alguns morros (até ~30 m). A máscara
//   é borrada para não haver degrau. Nada muda perto do nascimento, do portal, do mercador, das peças fixas e das
//   edições salvas no banco (cortes, pinturas, árvores...), para nada ficar enterrado ou flutuando.
//
// Uso: node scripts/expandir-camada1.mjs [metros_a_leste] (0 = só o relevo)

import { gravarAlturas, lerAlturas } from './layer1-dados.mjs';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const RAIZ = join(dirname(fileURLToPath(import.meta.url)), '..');
const ARQ = join(RAIZ, 'packages', 'shared', 'src', 'layer1-height.json');
const CUSTOM = join(RAIZ, 'packages', 'shared', 'src', 'layer1-custom.json');

/** Metros de terra nova a leste (argumento; 0 = só o relevo nas áreas planas, sem aumentar o mapa). */
const LESTE_M = Number(process.argv[2] ?? 500);
/** Começo do deserto (x, m): o mesmo LAYER1_DESERT_X de shared/constants.ts, que pinta a areia no terreno. */
const DESERTO_X = 560;

const hm = JSON.parse(await readFile(ARQ, 'utf8'));
hm.data = lerAlturas(hm); // formato compacto (data16) ou lista
if (hm.expandido) {
  console.error('O mapa já foi expandido (campo `expandido`). Refaça pelo bake antes de rodar de novo.');
  process.exit(1);
}
const pasta = join(RAIZ, 'packages', 'server', 'backups');
await mkdir(pasta, { recursive: true });
await writeFile(join(pasta, `layer1-height-antes-expandir-${Date.now()}.json`), JSON.stringify(hm));

// ---------- ruído ----------
function hash(x, y) {
  let h = (Math.imul(x | 0, 374761393) + Math.imul(y | 0, 668265263)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}
function noise(x, y) {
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
function fbm(x, y, oct = 5) {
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
function ridged(x, y) {
  let v = 0;
  let a = 0.5;
  let norm = 0;
  for (let i = 0; i < 4; i++) {
    const n = 1 - Math.abs(2 * noise(x, y) - 1);
    v += a * n * n;
    norm += a;
    const nx = x * 0.8 - y * 0.6;
    y = (x * 0.6 + y * 0.8) * 2.1 + 5.3;
    x = nx * 2.1 + 9.1;
    a *= 0.5;
  }
  return v / norm;
}
const smooth = (a, b, x) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};
/** 0 fora do deserto, 1 dentro (a mesma borda ondulada do shader do terreno). */
const desertAt = (x, z) => smooth(DESERTO_X, DESERTO_X + 80, x + Math.sin(z * 0.013) * 25);
/** Dunas: cristas de lado suave (barlavento) e lado curto (sotavento), tortas pelo ruído, sobre ondas largas. */
function dunes(x, z) {
  const u = x / 48 + 6 * fbm(z / 220 + 2, x / 220, 3) + z / 400;
  const w = u - Math.floor(u);
  const prof = w < 0.72 ? w / 0.72 : (1 - w) / 0.28;
  const crest = prof * prof * (3 - 2 * prof);
  const alt = 3 + 9 * fbm(x / 110 + 5, z / 110 - 8, 3);
  return 2 + crest * alt * (0.4 + 0.6 * fbm(z / 70, x / 70, 3)) + 5 * fbm(x / 300 - 3, z / 300, 3);
}

// ---------- terra nova a leste ----------
const C = hm.cell;
const sea = hm.seaLevel;
const rows = hm.rows;
const cols0 = hm.cols;
const N = Math.round(LESTE_M / C);
const cols = cols0 + N;
const H = new Float32Array(cols * rows);
for (let j = 0; j < rows; j++) for (let i = 0; i < cols0; i++) H[j * cols + i] = hm.data[j * cols0 + i] / 100;

// Perfil da beira atual, suavizado ao longo da beira (10 m) e dos últimos 3 m, para a emenda não ter listras.
const EDGE_W = Math.round(10 / C);
const edge = new Float32Array(rows);
for (let j = 0; j < rows; j++) {
  let s = 0;
  let n = 0;
  for (let dj = -EDGE_W; dj <= EDGE_W; dj++) {
    const jj = Math.min(rows - 1, Math.max(0, j + dj));
    for (let di = 0; di < 4; di++) {
      s += hm.data[jj * cols0 + cols0 - 1 - di] / 100;
      n++;
    }
  }
  edge[j] = s / n;
}
const maxX0 = hm.minX + (cols0 - 1) * C;
for (let j = 0; j < rows; j++) {
  const z = hm.minZ + j * C;
  for (let i = cols0; i < cols; i++) {
    const x = hm.minX + i * C;
    const d = x - maxX0;
    const coastD = d + (fbm(z / 170 + 3.7, x / 170 - 1.2, 4) - 0.5) * 220;
    const land = 1 - smooth(300, 420, coastD);
    // Planície baixa e ondulada, com uma ou outra baixada (vira lago de vale se ficar abaixo do mar).
    const landH =
      sea +
      1.8 +
      6 * fbm(x / 150, z / 150) -
      3.5 * smooth(0.66, 0.78, fbm(x / 120 + 9, z / 120 - 4, 3)) * (1 - desertAt(x, z));
    const seaH = sea - 1.6 - 7 * smooth(380, 490, coastD);
    const hp = seaH + (landH - seaH) * land;
    const w = smooth(0, 90, d);
    H[j * cols + i] = edge[j] * (1 - w) + hp * w;
  }
}

// ---------- médias em caixa (tabela de somas) ----------
function boxMean(src, r) {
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
      const s = sat[j1 * W + i1] - sat[j0 * W + i1] - sat[j1 * W + i0] + sat[j0 * W + i0];
      out[j * cols + i] = s / ((j1 - j0) * (i1 - i0));
    }
  }
  return out;
}
const cells = (m) => Math.max(1, Math.round(m / C));

// ---------- onde pode ter relevo ----------
const isLand = new Float32Array(cols * rows);
for (let k = 0; k < H.length; k++) isLand[k] = H[k] > sea + 1 ? 1 : 0;
const landFrac = boxMean(isLand, cells(30));
const Hb = boxMean(H, cells(8));
const g = cells(4);
const mask0 = new Float32Array(cols * rows);
for (let j = 0; j < rows; j++) {
  for (let i = 0; i < cols; i++) {
    const k = j * cols + i;
    const ia = Math.max(0, i - g);
    const ib = Math.min(cols - 1, i + g);
    const ja = Math.max(0, j - g);
    const jb = Math.min(rows - 1, j + g);
    const dx = (Hb[j * cols + ib] - Hb[j * cols + ia]) / ((ib - ia) * C || 1);
    const dz = (Hb[jb * cols + i] - Hb[ja * cols + i]) / ((jb - ja) * C || 1);
    const flat = 1 - smooth(0.07, 0.22, Math.hypot(dx, dz));
    mask0[k] = flat * smooth(0.88, 1, landFrac[k]);
  }
}
const mask = boxMean(boxMean(mask0, cells(18)), cells(18));

// Áreas protegidas: nascimento, portal, mercador, peças fixas e tudo que está salvo no banco.
const prot = new Float32Array(cols * rows).fill(1);
function protect(x, z, r) {
  const r0 = r + 8;
  const r1 = r + 35;
  const i0 = Math.max(0, Math.floor((x - r1 - hm.minX) / C));
  const i1 = Math.min(cols - 1, Math.ceil((x + r1 - hm.minX) / C));
  const j0 = Math.max(0, Math.floor((z - r1 - hm.minZ) / C));
  const j1 = Math.min(rows - 1, Math.ceil((z + r1 - hm.minZ) / C));
  for (let j = j0; j <= j1; j++)
    for (let i = i0; i <= i1; i++) {
      const d = Math.hypot(hm.minX + i * C - x, hm.minZ + j * C - z);
      const k = j * cols + i;
      prot[k] = Math.min(prot[k], smooth(r0, r1, d));
    }
}
const pontos = [{ x: 0, z: 0, r: 45 }];
if (hm.portal) pontos.push({ x: hm.portal.x, z: hm.portal.z, r: 15 });
const custom = JSON.parse(await readFile(CUSTOM, 'utf8'));
for (const [, v] of Object.entries(custom)) {
  if (Array.isArray(v))
    for (const o of v) if (o && typeof o.x === 'number') pontos.push({ x: o.x, z: o.z, r: (o.radius ?? 2) + 3 });
  if (v && typeof v === 'object' && !Array.isArray(v) && typeof v.x === 'number')
    pontos.push({ x: v.x, z: v.z, r: 20 });
}
const salvos = await savedEdits();
for (const o of salvos) pontos.push({ x: o.x, z: o.z, r: (o.radius ?? 2) + 3 });
for (const p of pontos) protect(p.x, p.z, p.r);
console.log(`${pontos.length} pontos protegidos (${salvos.length} do banco)`);

// ---------- colinas e morros ----------
let maxAdd = 0;
let touched = 0;
for (let j = 0; j < rows; j++) {
  const z = hm.minZ + j * C;
  for (let i = 0; i < cols; i++) {
    const k = j * cols + i;
    const m = mask[k] * prot[k];
    if (m < 0.002) continue;
    const x = hm.minX + i * C;
    const colinas = 1.5 + 6.5 * smooth(0.38, 0.68, fbm(x / 80 + 40, z / 80 - 12));
    const morros = 30 * smooth(0.52, 0.8, ridged(x / 240 - 7, z / 240 + 3)) * (0.7 + 0.6 * fbm(x / 60, z / 60, 3));
    const des = desertAt(x, z);
    const add = m * ((colinas + morros) * (1 - des) + dunes(x, z) * des);
    H[k] += add;
    if (add > 0.1) touched++;
    maxAdd = Math.max(maxAdd, add);
  }
}

hm.cols = cols;
hm.deserto = { x: DESERTO_X };
hm.data = Array.from(H, (v) => Math.round(v * 100));
hm.expandido = { lesteM: LESTE_M, relevo: true };
gravarAlturas(hm, hm.data);
await writeFile(ARQ, JSON.stringify(hm));
console.log(
  `Mapa: ${cols} x ${rows} (${((cols - 1) * C).toFixed(0)} x ${((rows - 1) * C).toFixed(0)} m), ` +
    `relevo em ${((touched * C * C) / 1e6).toFixed(2)} km², até ${maxAdd.toFixed(1)} m.`,
);

/** Itens com posição salvos no banco para a Camada 1 (só leitura). Sem banco, segue sem eles. */
async function savedEdits() {
  try {
    const require = createRequire(join(RAIZ, 'packages', 'server', 'package.json'));
    const mysql = require('mysql2/promise');
    const env = {};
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
    const out = [];
    for (const [chave, v] of Object.entries(d)) {
      if (chave === 'openCells' || !Array.isArray(v)) continue;
      for (const o of v) if (o && typeof o.x === 'number' && typeof o.z === 'number') out.push(o);
    }
    return out;
  } catch (e) {
    console.warn('Sem acesso ao banco; só as áreas fixas ficam protegidas.', e.message);
    return [];
  }
}
