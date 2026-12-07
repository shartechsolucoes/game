// Recorta a Camada 1 num mapa quadrado com o desenho de um arquipélago de fantasia: a montanha grande no meio, um
// continente de costa recortada em volta (baía do porto a oeste, baía do leste, península ao sul), uma ilha menor
// separada a sudoeste e rochedos soltos no mar do leste. A forma é uma união de manchas (CONTINENTE) menos as baías
// (BAIAS), entortada por ruído; fora dela a terra desce até o mar fundo (a parede natural do mapa).
// Onde a terra passa da beira do relevo original, gera terra nova (planície com colinas suaves) emendada nele. Perto
// da beira do relevo original as baixadas (faixas abaixo do mar que o bake deixou) são preenchidas com terra nova.
// Nascimento, portal, mercador, peças fixas e edições salvas no banco ficam com a altura original.
//
// Roda sobre o mapa original do bake (backup antes-expandir sem `expandido`); depois rode expandir-camada1.mjs 0 e
// biomas-camada1.ts. Os biomas de cada região ficam em shared/src/biomes.ts (SITES), casados com as manchas daqui.
// Uso: node scripts/recortar-camada1.mjs [origem.json]

import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gravarAlturas, lerAlturas } from './layer1-dados.mjs';

const RAIZ = join(dirname(fileURLToPath(import.meta.url)), '..');
const ARQ = join(RAIZ, 'packages', 'shared', 'src', 'layer1-height.json');
const CUSTOM = join(RAIZ, 'packages', 'shared', 'src', 'layer1-custom.json');
const ORIGEM = process.argv[2] ?? ARQ;

/** Centro do mapa (a montanha grande fica em ~(17, -522)) e lado do quadrado (m). */
const CENTRO = { x: 0, z: -480 };
const LADO = 1400;
/** Largura (m) da faixa em que a terra desce até o mar. */
const COSTA = 100;
/** Largura (m) da emenda entre o relevo original e a terra nova. */
const EMENDA = 80;
/** Até quantos metros da beira do relevo original as baixadas abaixo do mar viram terra nova. */
const BEIRA_BAIXA = 230;
/** Quanto (m) as manchas de terra crescem além do contorno delas (a costa fica fora da mancha). */
const CRESCE = 5;
/** Suavidade (m) da união das manchas: sem ela a costa faz bico onde duas manchas se encontram. */
const UNIAO = 45;

/** Manchas de terra (x, z, raio x, raio z, expoente; 2 = oval). Norte = +z. */
const CONTINENTE = [
  // Miolo: a montanha grande no centro e os campos em volta.
  { x: 0, z: -500, rx: 470, rz: 450, p: 2.4 },
  // Norte: campos do nascimento (0, 0), floresta e lagos.
  { x: -10, z: -40, rx: 420, rz: 230, p: 2.6 },
  // Noroeste: montanhas de neve.
  { x: -400, z: -170, rx: 230, rz: 210, p: 2.2 },
  // Nordeste: montanhas de neve e cânions.
  { x: 380, z: -200, rx: 250, rz: 240, p: 2.2 },
  // Oeste: floresta das árvores grandes.
  { x: -470, z: -470, rx: 200, rz: 170, p: 2.2 },
  // Leste: costa de penhascos.
  { x: 470, z: -560, rx: 180, rz: 210, p: 2.2 },
  // Sudeste: campos e jardins.
  { x: 330, z: -860, rx: 240, rz: 170, p: 2.2 },
  // Sul: deserto.
  { x: 80, z: -830, rx: 260, rz: 190, p: 2.2 },
  // Península do sul: floresta sombria.
  { x: -80, z: -1050, rx: 250, rz: 115, p: 2.2 },
  // Ilha separada a sudoeste.
  { x: -560, z: -1060, rx: 110, rz: 85, p: 2 },
  // Rochedos no mar do leste.
  { x: 625, z: -850, rx: 22, rz: 20, p: 2 },
  { x: 600, z: -960, rx: 18, rz: 24, p: 2 },
  { x: 560, z: -1060, rx: 26, rz: 20, p: 2 },
  { x: 640, z: -400, rx: 16, rz: 18, p: 2 },
];
/** Baías que entram na terra. */
const BAIAS = [
  // Baía do porto, a oeste.
  { x: -640, z: -660, rx: 250, rz: 120, p: 2 },
  // Baía do sudoeste, entre a floresta, a península e a ilha.
  { x: -300, z: -930, rx: 150, rz: 135, p: 2 },
  // Baía do leste (entre a neve e a costa de penhascos).
  { x: 680, z: -360, rx: 190, rz: 90, p: 2 },
  // Enseada entre a península e o sudeste.
  { x: 260, z: -1130, rx: 180, rz: 120, p: 2 },
];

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
function fbm(x, y) {
  let v = 0;
  let a = 0.5;
  let n = 0;
  for (let i = 0; i < 4; i++) {
    v += a * noise(x, y);
    n += a;
    const nx = x * 0.8 - y * 0.6;
    y = (x * 0.6 + y * 0.8) * 2.03 + 17.1;
    x = nx * 2.03 + 31.7;
    a *= 0.5;
  }
  return v / n;
}
const smooth = (a, b, x) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};
/** Distância aproximada (m) até a borda da mancha: positiva dentro. */
const blobEdge = (b, x, z) => {
  const r = Math.pow(Math.pow(Math.abs(x - b.x) / b.rx, b.p) + Math.pow(Math.abs(z - b.z) / b.rz, b.p), 1 / b.p);
  return (1 - r) * Math.min(b.rx, b.rz);
};
/** Distância (m, aproximada) até a costa, positiva em terra. */
function coastEdge(x, z) {
  // Máximo suave das manchas (log-soma-exp).
  let acc = 0;
  for (const b of CONTINENTE) acc += Math.exp(Math.max(-30, blobEdge(b, x, z) / UNIAO));
  let e = Math.log(acc) * UNIAO + CRESCE;
  for (const b of BAIAS) e = Math.min(e, -blobEdge(b, x, z));
  // Costa irregular: pontas e enseadas pequenas.
  return e + (fbm(x / 140 + 4, z / 140 - 2) - 0.5) * 90 + (fbm(x / 45 - 9, z / 45 + 3) - 0.5) * 25;
}

const hm = JSON.parse(await readFile(ORIGEM, 'utf8'));
if (hm.expandido || hm.biomas || hm.recorte) {
  console.error(
    'Rode sobre o mapa original do bake (backup antes-expandir sem recorte), antes do relevo e dos biomas.',
  );
  process.exit(1);
}
const pasta = join(RAIZ, 'packages', 'server', 'backups');
await mkdir(pasta, { recursive: true });
await writeFile(join(pasta, `layer1-height-antes-recorte-${Date.now()}.json`), await readFile(ARQ, 'utf8'));

const data = lerAlturas(hm);
const C = hm.cell;
const cols = hm.cols;
const rowsIn = hm.rows;
const maxX = hm.minX + (cols - 1) * C;
const maxZin = hm.minZ + (rowsIn - 1) * C;
const sea = hm.seaLevel;
// Alturas borradas (~15 m): na faixa da costa o mapa original tem listras (pontos fora do modelo preenchidos em
// faixas), que viravam riscas de areia e água. Perto do mar usa a versão borrada.
const BLUR = Math.round(15 / C);
const src = Float64Array.from(data, (v) => v / 100);
const W = cols + 1;
const sat = new Float64Array(W * (rowsIn + 1));
for (let j = 0; j < rowsIn; j++) {
  let acc = 0;
  for (let i = 0; i < cols; i++) {
    acc += src[j * cols + i];
    sat[(j + 1) * W + i + 1] = sat[j * W + i + 1] + acc;
  }
}
const blurred = (i, j) => {
  const a0 = Math.max(0, i - BLUR);
  const a1 = Math.min(cols, i + BLUR + 1);
  const b0 = Math.max(0, j - BLUR);
  const b1 = Math.min(rowsIn, j + BLUR + 1);
  return (sat[b1 * W + a1] - sat[b0 * W + a1] - sat[b1 * W + a0] + sat[b0 * W + a0]) / ((a1 - a0) * (b1 - b0));
};
/**
 * Terra nova (fora do relevo original): planície baixa com colinas suaves (até ~15 m), contínua com a beira do
 * modelo, que termina plana rente ao mar.
 */
const synth = (x, z) =>
  sea +
  1.2 +
  10 * smooth(0.45, 0.8, fbm(x / 180 + 12, z / 180 - 7)) +
  4 * fbm(x / 60 + 9, z / 60 - 3) * smooth(0.35, 0.6, fbm(x / 300 - 4, z / 300 + 6));

// Pontos que não podem mudar de altura (o que está em cima deles foi posto no chão original).
const pontos = [{ x: 0, z: 0, r: 45 }];
if (hm.portal) pontos.push({ x: hm.portal.x, z: hm.portal.z, r: 15 });
const custom = JSON.parse(await readFile(CUSTOM, 'utf8'));
for (const v of Object.values(custom)) {
  if (Array.isArray(v)) {
    for (const o of v) if (o && typeof o.x === 'number') pontos.push({ x: o.x, z: o.z, r: (o.radius ?? 2) + 3 });
  } else if (v && typeof v.x === 'number') pontos.push({ x: v.x, z: v.z, r: 20 });
}
for (const o of await savedEdits()) pontos.push({ x: o.x, z: o.z, r: (o.radius ?? 2) + 3 });
const n = Math.round(LADO / C) + 1;
const minX = CENTRO.x - ((n - 1) * C) / 2;
const minZ = CENTRO.z - ((n - 1) * C) / 2;
/** 1 longe dos pontos protegidos, 0 em cima deles (grade do mapa novo). */
const livreGrid = new Float32Array(n * n).fill(1);
for (const p of pontos) {
  const r1 = p.r + 40;
  const i0 = Math.max(0, Math.floor((p.x - r1 - minX) / C));
  const i1 = Math.min(n - 1, Math.ceil((p.x + r1 - minX) / C));
  const j0 = Math.max(0, Math.floor((p.z - r1 - minZ) / C));
  const j1 = Math.min(n - 1, Math.ceil((p.z + r1 - minZ) / C));
  for (let j = j0; j <= j1; j++)
    for (let i = i0; i <= i1; i++) {
      const k = j * n + i;
      livreGrid[k] = Math.min(livreGrid[k], smooth(p.r + 8, r1, Math.hypot(minX + i * C - p.x, minZ + j * C - p.z)));
    }
}

const out = new Int16Array(n * n);
let nova = 0;
let terra = 0;
let mexidos = 0;
for (let j = 0; j < n; j++) {
  const z = minZ + j * C;
  for (let oi = 0; oi < n; oi++) {
    const x = minX + oi * C;
    // Borda do mapa: sempre mar fundo, mesmo onde uma mancha encostaria nela.
    const border = Math.min(x - minX, minX + (n - 1) * C - x, z - minZ, minZ + (n - 1) * C - z);
    const edge = Math.min(coastEdge(x, z), border - 15);
    const deep = sea - 2 - 6 * (1 - smooth(-10, 40, edge));
    let land = smooth(20, 70, edge);
    const i = Math.round((x - hm.minX) / C);
    const jj = Math.round((z - hm.minZ) / C);
    // Distância até a beira do relevo original (negativa fora dele).
    const dIn = Math.min(x - hm.minX, maxX - x, z - hm.minZ, maxZin - z);
    const keepPt = dIn >= 0 ? 1 - livreGrid[j * n + oi] : 0;
    if (keepPt > 0) land = Math.max(land, keepPt);
    if (land <= 0) {
      out[j * n + oi] = Math.round(deep * 100);
      continue;
    }
    terra++;
    let h;
    if (dIn < 0) {
      h = synth(x, z);
      nova++;
    } else {
      const raw = src[jj * cols + i];
      // Liso só na faixa da costa; o miolo da ilha (nascimento, lagos e rios) fica como era.
      const keep = Math.max(keepPt, smooth(COSTA * 0.7, COSTA + 60, edge));
      h = keep >= 1 ? raw : blurred(i, jj) + (raw - blurred(i, jj)) * keep;
      // Emenda com a terra nova: nos últimos EMENDA m o chão sobe até ela (nunca baixa o relevo original). Perto da
      // beira, as baixadas listradas do bake também sobem até a terra nova.
      const w = Math.max(1 - smooth(0, EMENDA, dIn), 1 - smooth(BEIRA_BAIXA - 60, BEIRA_BAIXA, dIn)) * (1 - keepPt);
      if (w > 0) {
        const lift = Math.max(0, synth(x, z) - h) * w;
        if (lift > 0.05) mexidos++;
        h += lift;
      }
    }
    out[j * n + oi] = Math.round((deep + (Math.max(h, deep) - deep) * land) * 100);
  }
}
hm.cols = n;
hm.rows = n;
hm.minX = minX;
hm.minZ = minZ;
delete hm.deserto;
hm.recorte = { centro: CENTRO, lado: LADO, costa: COSTA, forma: 'arquipelago', terraNova: true };
gravarAlturas(hm, out);
await writeFile(ARQ, JSON.stringify(hm));
const km2 = (k) => ((k * C * C) / 1e6).toFixed(2);
console.log(
  `Mapa ${n} x ${n} (${LADO} m), terra ${km2(terra)} km² (${km2(nova)} km² nova, ${km2(mexidos)} km² de baixadas ` +
    `da beira preenchidas), ${pontos.length} pontos protegidos.`,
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
