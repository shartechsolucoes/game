// Gera o mapa de alturas da Camada 1 a partir do mapa de referência desenhado (assets-src/mapa/referencia-camada1.webp,
// 735 × 575 px, norte para cima; a anterior ficou em referencia-camada1-antiga.webp): a costa, as baías, as ilhotas e
// os rochedos saem das cores da imagem (azul = água). Os biomas saem das regiões (REGIOES) e da floresta escura da
// imagem. Prédios, pontes, ruínas, o esqueleto e as árvores não entram: só o terreno.
//
// Regiões da imagem: noroeste de mesas e pilares de topo gramado (MESAS, TERRACOS), nordeste vulcânico (VULCOES sobre
// um planalto escuro com a bacia de lava, BACIA, que fica seca: lava só no desenho do minimapa), cânion em ferradura no
// centro (CRISTA) com o vale do nascimento dentro, campos e rios no oeste (RIOS e os lagos que a imagem pinta), deserto
// de mesas de arenito no sul e serra de neve com lago gelado no sudeste (SERRAS, LAGO_GELADO). A costa é de paredões
// (FALESIAS). Os rios são braços rasos no nível do mar, ligados a ele; a água parada da imagem vira lago de vale
// (bacia abaixo do mar, que a física enche). O nascimento (0, 0) fica no vale do cânion.
//
// Depois rode: npx tsx scripts/pintar-mapa-camada1.ts (minimapa).
// Grava packages/shared/src/layer1-height.json (backup do anterior em packages/server/backups/) e a grade dos biomas
// em packages/shared/src/layer1-biomes.json (lida por shared/biomes.ts).
//
// Uso: node scripts/gerar-camada1.mjs
//      node scripts/gerar-camada1.mjs --previa <saida.png>   (só desenha uma prévia, 2 m por pixel, sem gravar nada)

import sharp from 'sharp';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gravarAlturas } from './layer1-dados.mjs';

const RAIZ = join(dirname(fileURLToPath(import.meta.url)), '..');
const ARQ = join(RAIZ, 'packages', 'shared', 'src', 'layer1-height.json');
const BIOMAS = join(RAIZ, 'packages', 'shared', 'src', 'layer1-biomes.json');
const IMAGEM = join(RAIZ, 'assets-src', 'mapa', 'referencia-camada1.webp');
/** Só os dados do bake original (nível do mar, escala, portal) saem daqui. */
const MONTANHA = join(RAIZ, 'assets-src', 'mapa', 'montanha-camada1.json');
const PREVIA = process.argv[2] === '--previa' ? process.argv[3] : null;
if (process.argv[2] === '--previa' && !PREVIA) throw new Error('Informe o arquivo da prévia.');

/** Célula (m) do mapa de alturas. */
const C = 0.75;
/** Raio (m) dos cantos arredondados da borda de mar. */
const CANTO = 230;
/** Retângulo do mundo (m; norte = +z). A imagem fica dentro dele, com mar em volta. */
const MUNDO = { minX: -1070, maxX: 920, minZ: -770, maxZ: 850 };
/** Metros por pixel da imagem de referência. */
const ESCALA = 2.35;
/** Pixel da imagem que fica no nascimento (0, 0): o vale dentro do cânion. */
const NASC_PX = { x: 400, y: 305 };
/** Altura (m, relativa ao nascimento) do platô do nascimento e o raio dele. */
const NASC_ALTURA = 0;
const NASC_RAIO = 30;

/**
 * Serras da imagem (pixels): `n` picos pontudos espalhados na elipse, com altura de `h0` a `h1` m (os maiores no meio)
 * e raio de `esbelto` × altura.
 */
const SERRAS = [
  // Sudeste: montanhas de neve e gelo.
  { px: 620, py: 335, rx: 80, ry: 85, n: 32, h0: 38, h1: 100, esbelto: 0.7, s: 1 },
  // Morros marrons pontudos entre o vulcão e a neve, e a leste do vale.
  { px: 570, py: 250, rx: 60, ry: 30, n: 14, h0: 20, h1: 44, esbelto: 0.75, s: 2 },
  { px: 500, py: 272, rx: 22, ry: 14, n: 4, h0: 16, h1: 28, esbelto: 0.8, s: 3 },
  // Picos sem cratera entre os vulcões.
  { px: 452, py: 96, rx: 30, ry: 20, n: 5, h0: 22, h1: 36, esbelto: 0.75, s: 4 },
];
/** Cânion em ferradura do centro: picos ao longo da crista (pixels), a cada `passo` px, abrindo para leste. */
// prettier-ignore
const CRISTA = {
  p: [[412, 232], [385, 236], [355, 244], [325, 256], [300, 272], [284, 295], [285, 320], [300, 340], [322, 352], [345, 365], [362, 378]],
  passo: 7, h0: 34, h1: 66, esbelto: 0.62, s: 9,
};
/** Mesas e pilares de topo plano (pixels; raio `r` em px, altura `h` m acima do chão). */
// prettier-ignore
const MESAS = [
  // Noroeste: pilares altos com topo gramado.
  { px: 192, py: 38, r: 12, h: 46 }, { px: 236, py: 48, r: 19, h: 40 }, { px: 296, py: 32, r: 16, h: 52 },
  { px: 324, py: 56, r: 10, h: 38 }, { px: 152, py: 52, r: 19, h: 44 }, { px: 128, py: 86, r: 24, h: 58 },
  { px: 144, py: 112, r: 16, h: 50 }, { px: 204, py: 72, r: 14, h: 36 }, { px: 176, py: 80, r: 12, h: 42 },
  { px: 192, py: 98, r: 10, h: 30 }, { px: 276, py: 68, r: 16, h: 34 }, { px: 268, py: 96, r: 16, h: 28 },
  { px: 180, py: 128, r: 16, h: 32 }, { px: 228, py: 128, r: 14, h: 26 }, { px: 96, py: 156, r: 16, h: 40 },
  { px: 124, py: 156, r: 10, h: 30 }, { px: 88, py: 120, r: 8, h: 34 }, { px: 112, py: 200, r: 14, h: 24 },
  { px: 100, py: 72, r: 6, h: 28 }, { px: 228, py: 96, r: 18, h: 18 },
  // Morro redondo de pedra ao norte do cânion.
  { px: 300, py: 190, r: 26, h: 30 },
  // Sul: mesas de arenito no deserto.
  { px: 264, py: 400, r: 16, h: 18 }, { px: 252, py: 444, r: 22, h: 22 }, { px: 380, py: 408, r: 16, h: 22 },
  { px: 396, py: 413, r: 10, h: 18 }, { px: 416, py: 432, r: 18, h: 16 }, { px: 460, py: 420, r: 12, h: 24 },
  { px: 476, py: 452, r: 12, h: 14 }, { px: 380, py: 488, r: 12, h: 18 }, { px: 396, py: 497, r: 10, h: 14 },
  { px: 388, py: 512, r: 10, h: 12 }, { px: 232, py: 488, r: 8, h: 10 }, { px: 256, py: 508, r: 8, h: 10 },
];
/** Patamares baixos em degraus (pixels): `n` mesas pequenas de raio `r` px e altura de `h0` a `h1` m. */
const TERRACOS = [
  { px: 330, py: 130, rx: 48, ry: 30, n: 16, r: 10, h0: 4, h1: 14, s: 21 },
  { px: 420, py: 312, rx: 40, ry: 28, n: 10, r: 7, h0: 1.5, h1: 4, s: 22 },
];
/** Vulcões (pixels; raio em px, altura em m): cone com cratera, sem lava. */
// prettier-ignore
const VULCOES = [
  { px: 512, py: 140, r: 44, h: 90 }, { px: 576, py: 124, r: 24, h: 48 }, { px: 468, py: 96, r: 22, h: 44 },
  { px: 460, py: 132, r: 20, h: 40 }, { px: 412, py: 152, r: 16, h: 28 }, { px: 424, py: 180, r: 20, h: 32 },
  { px: 488, py: 204, r: 22, h: 34 }, { px: 552, py: 196, r: 26, h: 42 }, { px: 624, py: 152, r: 20, h: 24 },
];
/** Terras altas com paredão no mar (pixels, `h` m acima da planície). */
const FALESIAS = [
  { px: 360, py: 462, rx: 150, ry: 78, h: 10 }, // deserto
  { px: 618, py: 370, rx: 95, ry: 125, h: 12 }, // neve
  { px: 515, py: 140, rx: 150, ry: 105, h: 14 }, // vulcões
  { px: 110, py: 335, rx: 100, ry: 110, h: 6 }, // campos do oeste
  { px: 92, py: 305, rx: 42, ry: 48, h: 18 },
  { px: 148, py: 382, rx: 38, ry: 24, h: 14 },
  { px: 205, py: 120, rx: 130, ry: 100, h: 7 }, // noroeste
  { px: 200, py: 196, rx: 70, ry: 42, h: 16 },
  { px: 95, py: 505, rx: 65, ry: 45, h: 7 }, // ilha do sudoeste
];
/** Bacia da lava (pixels): o planalto vulcânico desce até `h` m em volta do vulcão grande. */
const BACIA = { px: 505, py: 158, rx: 98, ry: 62, h: 2 };
/** Lago gelado do sudeste (pixels): bacia rasa abaixo do mar; a serra e o planalto descem até ele (sem paredão). */
const LAGO_GELADO = { px: 603, py: 403, rx: 34, ry: 22 };
/** Consertos da imagem (pixels): `c` é a classe que fica no lugar (n terra de neve, w mar). */
const CONSERTOS = [
  // As sombras azuis do gelo do sudeste são terra.
  { px: 614, py: 362, rx: 86, ry: 116, c: 'n' },
  // Redemoinho no mar do oeste: mar.
  { px: 30, py: 95, rx: 38, ry: 30, c: 'w' },
];
/** Rios da imagem (pixels), com a meia largura em m: braços rasos no nível do mar, ligados a ele. */
// prettier-ignore
const RIOS = [
  // Oeste: desce dos pilares, passa pela ponte e pelo lago e chega ao mar no sul.
  { w: 8, p: [[258, 242], [240, 262], [226, 282], [212, 305], [195, 330], [188, 350], [198, 375], [210, 400], [212, 425], [205, 452], [196, 476]] },
];
/** Regiões de bioma (pixels): d deserto, n neve, v vulcão; a floresta sai do verde escuro da imagem e o resto é campo. */
const REGIOES = [
  { px: 515, py: 135, rx: 155, ry: 108, b: 'v' },
  { px: 618, py: 370, rx: 105, ry: 140, b: 'n' },
  { px: 705, py: 470, rx: 40, ry: 70, b: 'n' },
  { px: 360, py: 465, rx: 150, ry: 82, b: 'd' },
];

// ---------------------------------------------------------------------------------------------------------------------

if (!existsSync(MONTANHA)) throw new Error('Falta assets-src/mapa/montanha-camada1.json (dados do bake original).');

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
function fbm(x, y, oct = 4) {
  let v = 0;
  let a = 0.5;
  let n = 0;
  for (let i = 0; i < oct; i++) {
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
const toWorld = (px, py) => ({ x: (px - NASC_PX.x) * ESCALA, z: (NASC_PX.y - py) * ESCALA });
const toPx = (x, z) => ({ px: NASC_PX.x + x / ESCALA, py: NASC_PX.y - z / ESCALA });
const inEllipse = (px, py, e) => ((px - e.px) / e.rx) ** 2 + ((py - e.py) / e.ry) ** 2;

// --- Imagem: classe de cada pixel -------------------------------------------------------------------------------------
// w água, n neve, f floresta, c campo, u outro (areia, rocha, lava, prédios). Só a água e a floresta importam.
const { data: rgb, info } = await sharp(IMAGEM).raw().toBuffer({ resolveWithObject: true });
const IW = info.width;
const IH = info.height;
function pixelClass(px, py) {
  const p = (py * IW + px) * info.channels;
  const r = rgb[p];
  const g = rgb[p + 1];
  const b = rgb[p + 2];
  const mx = Math.max(r, g, b);
  const mn = Math.min(r, g, b);
  if (b > r + 25 && b >= g - 10 && mn <= 170) return 'w';
  if (mn > 165 && mx - mn < 60) return 'n';
  if (g >= r && g > b + 5) return (r + g + b) / 3 < 80 ? 'f' : 'c';
  return 'u';
}

// --- Grade de campos (um ponto por pixel da imagem, cobrindo o mundo todo) -----------------------------------------------
const F = ESCALA;
const FC = Math.ceil((MUNDO.maxX - MUNDO.minX) / F) + 1;
const FR = Math.ceil((MUNDO.maxZ - MUNDO.minZ) / F) + 1;
const FN = FC * FR;
const fx = (i) => MUNDO.minX + i * F;
const fz = (j) => MUNDO.minZ + j * F;
const cls = new Array(FN);
for (let j = 0; j < FR; j++)
  for (let i = 0; i < FC; i++) {
    const { px, py } = toPx(fx(i), fz(j));
    const cx = Math.round(px);
    const cy = Math.round(py);
    // Fora da imagem é mar.
    let c = cx < 0 || cy < 0 || cx >= IW || cy >= IH ? 'w' : pixelClass(cx, cy);
    for (const e of CONSERTOS) if (inEllipse(px, py, e) < 1 && (e.c === 'w' || c === 'w')) c = e.c;
    if (Math.sqrt(inEllipse(px, py, LAGO_GELADO)) + (fbm(px / 9 + 4, py / 9 - 2, 3) - 0.5) * 0.6 < 1) c = 'k';
    cls[j * FC + i] = c;
  }

/** Distância (em células) até a célula mais próxima com `alvo[k]` verdadeiro (chanfro). */
function distanceTo(alvo) {
  const d = new Float32Array(FN).fill(1e9);
  for (let k = 0; k < FN; k++) if (alvo[k]) d[k] = 0;
  const pass = (k, nk, w) => {
    if (d[nk] + w < d[k]) d[k] = d[nk] + w;
  };
  for (let j = 0; j < FR; j++)
    for (let i = 0; i < FC; i++) {
      const k = j * FC + i;
      if (i > 0) pass(k, k - 1, 1);
      if (j > 0) {
        pass(k, k - FC, 1);
        if (i > 0) pass(k, k - FC - 1, Math.SQRT2);
        if (i < FC - 1) pass(k, k - FC + 1, Math.SQRT2);
      }
    }
  for (let j = FR - 1; j >= 0; j--)
    for (let i = FC - 1; i >= 0; i--) {
      const k = j * FC + i;
      if (i < FC - 1) pass(k, k + 1, 1);
      if (j < FR - 1) {
        pass(k, k + FC, 1);
        if (i < FC - 1) pass(k, k + FC + 1, Math.SQRT2);
        if (i > 0) pass(k, k + FC - 1, Math.SQRT2);
      }
    }
  return d;
}
/** Componentes ligados (vizinhança 4) das células `dentro`; devolve o rótulo e o tamanho de cada um. */
function components(dentro) {
  const label = new Int32Array(FN).fill(-1);
  const sizes = [];
  const stack = [];
  for (let s = 0; s < FN; s++) {
    if (!dentro[s] || label[s] >= 0) continue;
    const id = sizes.length;
    let n = 0;
    label[s] = id;
    stack.push(s);
    while (stack.length) {
      const k = stack.pop();
      n++;
      const i = k % FC;
      for (const nk of [i > 0 ? k - 1 : -1, i < FC - 1 ? k + 1 : -1, k - FC, k + FC]) {
        if (nk < 0 || nk >= FN || !dentro[nk] || label[nk] >= 0) continue;
        label[nk] = id;
        stack.push(nk);
      }
    }
    sizes.push(n);
  }
  return { label, sizes };
}
const blurField = (src, r) => {
  const tmp = new Float32Array(FN);
  const out = new Float32Array(FN);
  for (let j = 0; j < FR; j++)
    for (let i = 0; i < FC; i++) {
      let a = 0;
      let n = 0;
      for (let q = Math.max(0, i - r); q <= Math.min(FC - 1, i + r); q++, n++) a += src[j * FC + q];
      tmp[j * FC + i] = a / n;
    }
  for (let j = 0; j < FR; j++)
    for (let i = 0; i < FC; i++) {
      let a = 0;
      let n = 0;
      for (let q = Math.max(0, j - r); q <= Math.min(FR - 1, j + r); q++, n++) a += tmp[q * FC + i];
      out[j * FC + i] = a / n;
    }
  return out;
};

// --- Mesas, picos e vulcões (antes da água: os laguinhos em cima dos pilares não viram lago) --------------------------
const mesas = [
  ...MESAS.map((m, i) => ({ ...toWorld(m.px, m.py), r: m.r * ESCALA, h: m.h, s: i * 1.7 + 3 })),
  ...TERRACOS.flatMap((g) =>
    Array.from({ length: g.n }, (_, i) => {
      const q = Math.sqrt((i + 0.5) / g.n);
      const t = i * 2.39996 + g.s;
      const c = toWorld(g.px + Math.cos(t) * q * g.rx, g.py + Math.sin(t) * q * g.ry);
      const r = g.r * ESCALA * (0.8 + 0.4 * hash(i * 7, g.s));
      return { ...c, r, h: g.h0 + (g.h1 - g.h0) * hash(i * 13 + 5, g.s * 3), s: i * 2.3 + g.s };
    }),
  ),
];
/** Peças espalhadas numa grade de 40 m, para cada ponto olhar só as próximas. */
function bucket(items, raio) {
  const S = 40;
  const cols = Math.ceil((MUNDO.maxX - MUNDO.minX) / S) + 1;
  const rows = Math.ceil((MUNDO.maxZ - MUNDO.minZ) / S) + 1;
  const cells = Array.from({ length: cols * rows }, () => []);
  for (const it of items) {
    const R = raio(it) + 20;
    const i0 = Math.max(0, Math.floor((it.x - R - MUNDO.minX) / S));
    const i1 = Math.min(cols - 1, Math.floor((it.x + R - MUNDO.minX) / S));
    const j0 = Math.max(0, Math.floor((it.z - R - MUNDO.minZ) / S));
    const j1 = Math.min(rows - 1, Math.floor((it.z + R - MUNDO.minZ) / S));
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) cells[j * cols + i].push(it);
  }
  const vazio = [];
  return (x, z) => {
    const i = Math.floor((x - MUNDO.minX) / S);
    const j = Math.floor((z - MUNDO.minZ) / S);
    return i < 0 || j < 0 || i >= cols || j >= rows ? vazio : cells[j * cols + i];
  };
}
const mesasPerto = bucket(mesas, (m) => m.r * 1.1);
/** Altura (m) das mesas em (x, z): topo plano, paredão em pé e contorno torto. */
function mesaAt(x, z) {
  let best = 0;
  for (const m of mesasPerto(x, z)) {
    const dx = x - m.x;
    const dz = z - m.z;
    if (dx * dx + dz * dz > m.r * m.r * 1.2) continue;
    const ang = Math.atan2(dz, dx);
    const torto =
      (fbm(x / 14 + m.s, z / 14 - m.s, 2) - 0.5) * 0.22 + 0.05 * Math.sin(ang * 6 + m.s) * smooth(20, 40, m.r);
    const d = Math.sqrt(dx * dx + dz * dz) / m.r + torto;
    if (d >= 1) continue;
    const topo = m.h * (1 + (fbm(x / 22 + m.s, z / 22, 2) - 0.5) * 0.06);
    // Paredão em dois lances, com um degrau no meio.
    const v = topo * (1 - 0.55 * smooth(0.8, 0.88, d) - 0.45 * smooth(0.93, 1, d));
    if (v > best) best = v;
  }
  return best;
}
function picosDe(g) {
  return Array.from({ length: g.n }, (_, i) => {
    // Espiral de ângulo áureo com sorteio: espalha sem amontoar.
    const q = Math.sqrt((i + 0.5) / g.n);
    const t = i * 2.39996 + g.s;
    const jx = (hash(i * 7 + 1, g.s * 13) - 0.5) * 0.35;
    const jy = (hash(i * 11 + 3, g.s * 17) - 0.5) * 0.35;
    const c = toWorld(g.px + (Math.cos(t) * q + jx) * g.rx, g.py + (Math.sin(t) * q + jy) * g.ry);
    const alto = (1 - q * 0.75) * (0.6 + 0.4 * hash(i * 5 + 2, g.s * 19));
    const h = g.h0 + (g.h1 - g.h0) * Math.min(1, alto * 1.15);
    return { ...c, h, r: h * g.esbelto * (0.9 + 0.35 * hash(i * 3 + 9, g.s)) + 8, seed: i * 3.7 + g.s * 11 };
  });
}
function picosDaCrista(g) {
  const pts = g.p;
  const out = [];
  let total = 0;
  const seg = [];
  for (let s = 0; s < pts.length - 1; s++) {
    const l = Math.hypot(pts[s + 1][0] - pts[s][0], pts[s + 1][1] - pts[s][1]);
    seg.push(l);
    total += l;
  }
  const n = Math.floor(total / g.passo);
  for (let i = 0; i <= n; i++) {
    let d = i * g.passo;
    let s = 0;
    while (s < seg.length - 1 && d > seg[s]) d -= seg[s++];
    const t = Math.min(1, d / seg[s]);
    const px = pts[s][0] + (pts[s + 1][0] - pts[s][0]) * t + (hash(i * 3, g.s) - 0.5) * 6;
    const py = pts[s][1] + (pts[s + 1][1] - pts[s][1]) * t + (hash(i * 5, g.s + 1) - 0.5) * 6;
    // Mais alto no meio da ferradura, mais baixo nas pontas.
    const meio = Math.sin(Math.PI * (i / n));
    const h = g.h0 + (g.h1 - g.h0) * (0.35 + 0.65 * meio) * (0.75 + 0.25 * hash(i * 9, g.s + 2));
    out.push({
      ...toWorld(px, py),
      h,
      r: h * g.esbelto * (0.9 + 0.3 * hash(i * 7, g.s + 3)) + 8,
      seed: i * 3.7 + g.s * 11,
    });
  }
  return out;
}
const picos = [...SERRAS.flatMap(picosDe), ...picosDaCrista(CRISTA)];
const picosPerto = bucket(picos, (p) => p.r * 1.31 + 15);
/** Altura (m) da serra em (x, z): o maior pico, com arestas descendo do cume. */
function serraAt(x, z) {
  const wx = x + (fbm(x / 38 + 5, z / 38 - 8, 3) - 0.5) * 26;
  const wz = z + (fbm(x / 38 - 4, z / 38 + 6, 3) - 0.5) * 26;
  let best = 0;
  for (const p of picosPerto(x, z)) {
    const dx = wx - p.x;
    const dz = wz - p.z;
    const d2 = (dx * dx + dz * dz) / (p.r * p.r * 1.7);
    if (d2 >= 1) continue;
    const d = Math.sqrt(d2);
    // Arestas: dobras em volta do cume, mais fortes no meio da encosta.
    const aresta =
      Math.abs((((Math.atan2(dz, dx) / (2 * Math.PI)) * 7 + p.seed + fbm(x / 30, z / 30, 2) * 1.5) % 1) - 0.5) * 2;
    const v = p.h * Math.pow(1 - d, 1.25) * (1 - 0.32 * Math.abs(aresta) * smooth(0, 0.35, d));
    if (v > best) best = v;
  }
  if (best > 4) best *= 0.9 + 0.22 * fbm(x / 11, z / 11, 3);
  return best;
}
/**
 * Talha a encosta em blocos: dentro de cada bloco (células tortas de `size` m) o chão puxa para a altura do centro do
 * bloco, então a ladeira lisa vira degraus, quinas e patamares. Em dois tamanhos.
 */
function talhar(base, x, z) {
  const bloco = (f, size, k, seed) => (px, pz) => {
    const wx = px + (fbm(px / (size * 1.4) + seed, pz / (size * 1.4) - seed, 2) - 0.5) * size * 0.7;
    const wz = pz + (fbm(px / (size * 1.4) - seed, pz / (size * 1.4) + seed, 2) - 0.5) * size * 0.7;
    const ci = Math.floor(wx / size);
    const cj = Math.floor(wz / size);
    let d1 = 1e9;
    let d2 = 1e9;
    let sx = 0;
    let sz = 0;
    let r = 0;
    for (let j = cj - 1; j <= cj + 1; j++)
      for (let i = ci - 1; i <= ci + 1; i++) {
        const qx = (i + 0.15 + 0.7 * hash(i, j * 3 + seed)) * size;
        const qz = (j + 0.15 + 0.7 * hash(i * 5 + seed, j)) * size;
        const d = Math.hypot(wx - qx, wz - qz);
        if (d < d1) {
          d2 = d1;
          d1 = d;
          sx = qx;
          sz = qz;
          r = hash(i + seed * 7, j - seed * 3);
        } else if (d < d2) d2 = d;
      }
    const h = f(px, pz);
    const c = f(sx + px - wx, sz + pz - wz);
    if (h < 1 && c < 1) return h;
    // Quina um pouco gasta na divisa, e só onde já é encosta (o pé da serra continua suave).
    const quina = smooth(0, size * 0.12, d2 - d1);
    const alvo = c + (r - 0.5) * size * 0.35;
    return h + (alvo - h) * k * quina * smooth(2, 14, Math.max(h, c));
  };
  return bloco(bloco(base, 20, 0.78, 1), 8, 0.6, 2)(x, z);
}
const vulcoes = VULCOES.map((v, i) => ({ ...toWorld(v.px, v.py), r: v.r * ESCALA, h: v.h, s: i * 5.1 }));
/** Altura (m) que os vulcões somam em (x, z): cone com cratera. */
function vulcaoAt(x, z) {
  let best = 0;
  for (const v of vulcoes) {
    const r = Math.hypot(x - v.x, z - v.z) / v.r;
    if (r >= 1) continue;
    const wob = 0.85 + 0.3 * fbm(x / 35 + 7 + v.s, z / 35 - 1, 3);
    const cone = v.h * Math.pow(1 - smooth(0, 1, r), 1.4) * wob;
    const add = cone - v.h * 0.42 * (1 - smooth(0.1, 0.2, r));
    if (add > best) best = add;
  }
  return best;
}

// --- Água: mar, lagos e rios ---------------------------------------------------------------------------------------------
// Mar: a água da imagem que sobra depois de afinar e liga na borda.
const water = Uint8Array.from(cls, (c) => (c === 'w' ? 1 : 0));
const eroded = Uint8Array.from(distanceTo(Uint8Array.from(water, (v) => 1 - v)), (d) => (d > 3 ? 1 : 0));
const openComp = components(eroded);
const touchesBorder = new Set();
for (let i = 0; i < FC; i++) touchesBorder.add(openComp.label[i]).add(openComp.label[(FR - 1) * FC + i]);
for (let j = 0; j < FR; j++) touchesBorder.add(openComp.label[j * FC]).add(openComp.label[j * FC + FC - 1]);
const seaCore = Uint8Array.from(openComp.label, (l) => (l >= 0 && touchesBorder.has(l) ? 1 : 0));
const nearSea = distanceTo(seaCore);
const sea = Uint8Array.from(water, (v, k) => (v && nearSea[k] <= 4 ? 1 : 0));
// Terra fina (píeres, pontes, espuma) e pedaços pequenos (barcos) viram mar.
{
  const core = Uint8Array.from(distanceTo(sea), (d) => (d > 3 ? 1 : 0));
  const near = distanceTo(core);
  for (let k = 0; k < FN; k++) if (!sea[k] && near[k] > 4) sea[k] = 1;
  const solta = components(Uint8Array.from(sea, (v) => 1 - v));
  for (let k = 0; k < FN; k++) if (!sea[k] && solta.sizes[solta.label[k]] < 110) sea[k] = 1;
}
// Lagos: a água parada da imagem que não é mar, em manchas grandes, fora dos pilares (os laguinhos de cima viram
// grama) e fora da neve (lá só o lago gelado).
const naNeve = (x, z) => {
  const { px, py } = toPx(x, z);
  return REGIOES.some((r) => r.b === 'n' && inEllipse(px, py, r) < 1.2);
};
const lake = new Uint8Array(FN);
{
  const parada = Uint8Array.from(cls, (c, k) => ((c === 'w' || c === 'k') && !sea[k] ? 1 : 0));
  const comp = components(parada);
  for (let k = 0; k < FN; k++) {
    if (!parada[k]) continue;
    const x = fx(k % FC);
    const z = fz(Math.floor(k / FC));
    if (cls[k] === 'k' || (comp.sizes[comp.label[k]] >= 40 && mesaAt(x, z) < 3 && !naNeve(x, z))) lake[k] = 1;
  }
}
// Terra (para a costa) é tudo que não é mar. Rochedos: pedaços pequenos de terra soltos no mar.
const land = Uint8Array.from(sea, (v) => 1 - v);
const landComp = components(land);
const STACK_MAX = 1500; // células de 4 m² (~6.000 m²)
const stack = Uint8Array.from(landComp.label, (l) => (l >= 0 && landComp.sizes[l] < STACK_MAX ? 1 : 0));
const dIn = distanceTo(sea); // em terra: até o mar
const dOut = distanceTo(land); // no mar: até a terra
const edgeField = Float32Array.from(dIn, (v, k) => (land[k] ? v : -dOut[k]) * F);
const lakeIn = distanceTo(Uint8Array.from(lake, (v) => 1 - v));
const forestFrac = blurField(
  Float32Array.from(cls, (v) => (v === 'f' ? 1 : 0)),
  8,
);

// Rios: distância (m) até a margem do traçado (o resto do mapa fica longe).
const riverField = new Float32Array(FN).fill(999);
for (const { w, p: traco } of RIOS) {
  const p = [...traco, ...ateOMar(traco[traco.length - 1])];
  const pts = p.map(([x, y]) => toWorld(x, y));
  for (let s = 0; s < pts.length - 1; s++) {
    const a = pts[s];
    const b = pts[s + 1];
    const R = 140;
    const i0 = Math.max(0, Math.floor((Math.min(a.x, b.x) - R - MUNDO.minX) / F));
    const i1 = Math.min(FC - 1, Math.ceil((Math.max(a.x, b.x) + R - MUNDO.minX) / F));
    const j0 = Math.max(0, Math.floor((Math.min(a.z, b.z) - R - MUNDO.minZ) / F));
    const j1 = Math.min(FR - 1, Math.ceil((Math.max(a.z, b.z) + R - MUNDO.minZ) / F));
    const l2 = (b.x - a.x) ** 2 + (b.z - a.z) ** 2;
    for (let j = j0; j <= j1; j++)
      for (let i = i0; i <= i1; i++) {
        // Curvas tortas: o ponto é empurrado pelo ruído antes de medir.
        const x = fx(i) + (fbm(fx(i) / 45 + 8, fz(j) / 45 - 3, 3) - 0.5) * 30;
        const z = fz(j) + (fbm(fx(i) / 45 - 6, fz(j) / 45 + 9, 3) - 0.5) * 30;
        const t = Math.min(1, Math.max(0, ((x - a.x) * (b.x - a.x) + (z - a.z) * (b.z - a.z)) / l2));
        const d = Math.hypot(x - a.x - t * (b.x - a.x), z - a.z - t * (b.z - a.z)) - w;
        const k = j * FC + i;
        if (d < riverField[k]) riverField[k] = d;
      }
  }
}

/** Pontos (pixels) que levam o fim do rio até o mar mais perto, se ele não termina no mar. */
function ateOMar([px, py]) {
  const { x, z } = toWorld(px, py);
  const i0 = Math.round((x - MUNDO.minX) / F);
  const j0 = Math.round((z - MUNDO.minZ) / F);
  if (sea[j0 * FC + i0]) return [];
  let best = null;
  for (let r = 1; r < 120 && !best; r++)
    for (let j = j0 - r; j <= j0 + r; j++)
      for (let i = i0 - r; i <= i0 + r; i++) {
        if (Math.max(Math.abs(i - i0), Math.abs(j - j0)) !== r || i < 0 || j < 0 || i >= FC || j >= FR) continue;
        if (!sea[j * FC + i] || (best && Math.hypot(i - i0, j - j0) >= best.d)) continue;
        best = { i, j, d: Math.hypot(i - i0, j - j0) };
      }
  if (!best) throw new Error(`O rio que termina em (${px}, ${py}) não acha o mar.`);
  // Passa um pouco do primeiro ponto de mar, para a boca do rio abrir.
  const k = (best.d + 6) / best.d;
  const p = toPx(fx(i0 + (best.i - i0) * k), fz(j0 + (best.j - j0) * k));
  return [[p.px, p.py]];
}

/** Amostra bilinear de um campo no ponto (x, z). */
function sample(field, x, z) {
  const u = Math.min(FC - 1.001, Math.max(0, (x - MUNDO.minX) / F));
  const v = Math.min(FR - 1.001, Math.max(0, (z - MUNDO.minZ) / F));
  const i = Math.floor(u);
  const j = Math.floor(v);
  const a = u - i;
  const b = v - j;
  const k = j * FC + i;
  return (
    field[k] * (1 - a) * (1 - b) + field[k + 1] * a * (1 - b) + field[k + FC] * (1 - a) * b + field[k + FC + 1] * a * b
  );
}
const stackF = Float32Array.from(stack);
const lakeF = Float32Array.from(lake);

const mt = JSON.parse(await readFile(MONTANHA, 'utf8'));
const SEA = mt.meta.seaLevel;

/** 0 no lago gelado e na margem dele, 1 longe: a serra e o planalto descem até a água. */
function margemLago(x, z) {
  const { px, py } = toPx(x, z);
  return smooth(1.1, 2.2, Math.sqrt(inEllipse(px, py, LAGO_GELADO)) + (fbm(x / 30 + 2, z / 30, 2) - 0.5) * 0.4);
}

/** Altura (m) da terra alta em (x, z), com a bacia da lava afundada no planalto dos vulcões. */
function falesiaAt(x, z) {
  const { px, py } = toPx(x, z);
  const w = (fbm(x / 60 + 1, z / 60 + 4, 3) - 0.5) * 0.3;
  let v = 0;
  for (const g of FALESIAS) v = Math.max(v, g.h * (1 - smooth(0.78, 1.02, Math.sqrt(inEllipse(px, py, g)) + w)));
  const bacia = 1 - smooth(0.8, 1, Math.sqrt(inEllipse(px, py, BACIA)) + w * 0.5);
  return (v + (Math.min(v, BACIA.h) - v) * bacia) * margemLago(x, z);
}

/** Distância (px) do ponto à linha da crista do cânion. */
function distCrista(px, py) {
  let best = 1e9;
  for (let s = 0; s < CRISTA.p.length - 1; s++) {
    const [ax, ay] = CRISTA.p[s];
    const [bx, by] = CRISTA.p[s + 1];
    const l2 = (bx - ax) ** 2 + (by - ay) ** 2;
    const t = Math.min(1, Math.max(0, ((px - ax) * (bx - ax) + (py - ay) * (by - ay)) / l2));
    best = Math.min(best, Math.hypot(px - ax - t * (bx - ax), py - ay - t * (by - ay)));
  }
  return best;
}

/** Bioma (antes do filtro de moda) em (x, z): d deserto, n neve, v vulcão, f floresta, c campo. */
function biomaAt(x, z) {
  const { px, py } = toPx(x, z);
  const torto = 1 + (fbm(x / 130 + 6, z / 130 - 4, 3) - 0.5) * 0.5;
  let best = sample(forestFrac, x, z) > 0.3 ? 'f' : 'c';
  for (const r of REGIOES) if (Math.sqrt(inEllipse(px, py, r)) < torto) best = r.b;
  // O cânion é de arenito, como na imagem.
  if (distCrista(px, py) < 24 * torto) best = 'd';
  return best;
}

/** Altura (m, relativa ao nascimento) em (x, z). */
function heightAt(x, z) {
  const edge = sample(edgeField, x, z) + (fbm(x / 70 + 2, z / 70 - 6, 3) - 0.5) * 16;
  const isStack = sample(stackF, x, z) > 0.3;
  // Borda do mundo: retângulo de cantos bem redondos, com a costa torta.
  const cx = Math.max(0, Math.abs(x - (MUNDO.minX + MUNDO.maxX) / 2) - (MUNDO.maxX - MUNDO.minX) / 2 + CANTO);
  const cz = Math.max(0, Math.abs(z - (MUNDO.minZ + MUNDO.maxZ) / 2) - (MUNDO.maxZ - MUNDO.minZ) / 2 + CANTO);
  const border = CANTO - Math.hypot(cx, cz);
  const e = Math.min(edge, border - 25 - 60 * smooth(0.32, 0.68, fbm(x / 95 + 5, z / 95 + 1, 4)));
  // Costa alta: paredão em vez de praia.
  const alta = falesiaAt(x, z);
  const parede = smooth(2, 7, alta);
  const landF = isStack ? smooth(-3, 4, e) : smooth(-12 + 10 * parede, 28 - 22 * parede, e);
  const deep = SEA - 2 - 6 * (1 - smooth(-45, 5, e));
  if (landF <= 0) return deep;

  // Planície com colinas suaves, subindo um pouco longe da costa.
  let h =
    SEA +
    1.2 +
    9 * smooth(0.45, 0.8, fbm(x / 180 + 12, z / 180 - 7)) +
    4 * fbm(x / 60 + 9, z / 60 - 3) * smooth(0.35, 0.6, fbm(x / 300 - 4, z / 300 + 6)) +
    6 * smooth(20, 200, e) * fbm(x / 250 + 1, z / 250 + 2);
  const forest = sample(forestFrac, x, z);
  h += smooth(0.25, 0.6, forest) * 7 * smooth(0.4, 0.75, fbm(x / 90 + 3, z / 90 - 8));
  // Deserto e planalto vulcânico: chão mais plano.
  const bio = biomaAt(x, z);
  if (bio === 'd' || bio === 'v') h += (SEA + 2.2 + 1.5 * fbm(x / 120 - 2, z / 120 + 5) - h) * 0.8;
  h += alta;
  const costa = smooth(0, 40, e);
  h += Math.max(talhar(serraAt, x, z), mesaAt(x, z)) * costa * margemLago(x, z);
  h += vulcaoAt(x, z) * costa;
  // Rochedos no mar: pilares de paredes retas.
  if (isStack) h = SEA + (24 + 26 * fbm(x / 22, z / 22, 2)) * smooth(0, 11, e);
  // Lagos: bacia abaixo do mar, que a física enche como lago de vale.
  const lk = sample(lakeF, x, z);
  if (lk > 0.02) {
    const depthIn = sample(lakeIn, x, z) * F;
    const bed = SEA - 0.5 - 2 * smooth(0, 14, depthIn);
    h += (Math.min(h, bed) - h) * smooth(0.02, 0.5, lk);
  }
  // Rios: fundo raso abaixo do mar e margens suaves (barranco mais em pé quanto mais longe).
  const rd = sample(riverField, x, z);
  if (rd < 120) h = Math.min(h, SEA - 0.95 + Math.max(0, rd) * 0.2 + (Math.max(0, rd - 14) / 13) ** 2);
  // Platô do nascimento.
  const dn = Math.hypot(x, z);
  if (dn < NASC_RAIO + 40) h += (NASC_ALTURA - h) * (1 - smooth(NASC_RAIO, NASC_RAIO + 40, dn));
  return deep + (Math.max(h, deep) - deep) * landF;
}

if (PREVIA) {
  await previa(PREVIA);
  process.exit(0);
}

// --- Mapa de alturas ---------------------------------------------------------------------------------------------------
const cols = Math.round((MUNDO.maxX - MUNDO.minX) / C) + 1;
const rows = Math.round((MUNDO.maxZ - MUNDO.minZ) / C) + 1;
const out = new Int16Array(cols * rows);
for (let j = 0; j < rows; j++) {
  const z = MUNDO.minZ + j * C;
  for (let i = 0; i < cols; i++) out[j * cols + i] = Math.round(heightAt(MUNDO.minX + i * C, z) * 100);
}

const pasta = join(RAIZ, 'packages', 'server', 'backups');
await mkdir(pasta, { recursive: true });
if (existsSync(ARQ)) await writeFile(join(pasta, `layer1-height-antes-gerar-${Date.now()}.json`), await readFile(ARQ));
const hm = {
  cell: C,
  cols,
  rows,
  minX: MUNDO.minX,
  minZ: MUNDO.minZ,
  scale: mt.meta.scale,
  seaLevel: SEA,
  offset: mt.meta.offset,
  portal: mt.meta.portal,
  gerado: { imagem: 'assets-src/mapa/referencia-camada1.webp', escala: ESCALA, nascimento: NASC_PX },
};
gravarAlturas(hm, out);
await writeFile(ARQ, JSON.stringify(hm));

// --- Biomas: grade de 8 m ---------------------------------------------------
const BC = 8;
const bCols = Math.ceil((MUNDO.maxX - MUNDO.minX) / BC) + 1;
const bRows = Math.ceil((MUNDO.maxZ - MUNDO.minZ) / BC) + 1;
let grid = new Array(bCols * bRows).fill('');
for (let j = 0; j < bRows; j++)
  for (let i = 0; i < bCols; i++) grid[j * bCols + i] = biomaAt(MUNDO.minX + i * BC, MUNDO.minZ + j * BC);
// Filtro de moda (3×3): tira pontinhos soltos.
{
  const next = grid.slice();
  for (let j = 1; j < bRows - 1; j++)
    for (let i = 1; i < bCols - 1; i++) {
      const cnt = {};
      for (let b = -1; b <= 1; b++)
        for (let a = -1; a <= 1; a++)
          cnt[grid[(j + b) * bCols + i + a]] = (cnt[grid[(j + b) * bCols + i + a]] ?? 0) + 1;
      let best = grid[j * bCols + i];
      for (const [id, n] of Object.entries(cnt)) if (n > (cnt[best] ?? 0)) best = id;
      next[j * bCols + i] = best;
    }
  grid = next;
}
await writeFile(
  BIOMAS,
  JSON.stringify({
    minX: MUNDO.minX,
    minZ: MUNDO.minZ,
    cell: BC,
    cols: bCols,
    rows: bRows,
    data: grid.map((v) => v || 'c').join(''),
  }),
);

const terra = out.reduce((n, v) => n + (v / 100 > SEA ? 1 : 0), 0);
console.log(
  `Mapa ${cols} x ${rows} (${MUNDO.maxX - MUNDO.minX} x ${MUNDO.maxZ - MUNDO.minZ} m), terra ${((terra * C * C) / 1e6).toFixed(2)} km², ` +
    `${landComp.sizes.filter((s) => s < STACK_MAX).length} rochedos/ilhotas, ${mesas.length} mesas, ${picos.length} picos, ` +
    `biomas ${bCols} x ${bRows}.`,
);

/** Prévia rápida (2 m por pixel): relevo sombreado com a cor do bioma, sem gravar o mapa. */
async function previa(arq) {
  const S = 2;
  const W = Math.round((MUNDO.maxX - MUNDO.minX) / S);
  const H = Math.round((MUNDO.maxZ - MUNDO.minZ) / S);
  const hs = new Float32Array(W * H);
  for (let j = 0; j < H; j++)
    for (let i = 0; i < W; i++) hs[j * W + i] = heightAt(MUNDO.minX + i * S, MUNDO.maxZ - j * S);
  const cor = { c: [110, 180, 70], f: [40, 120, 50], d: [225, 190, 110], n: [235, 240, 250], v: [70, 50, 45] };
  const px = Buffer.alloc(W * H * 3);
  for (let j = 0; j < H; j++)
    for (let i = 0; i < W; i++) {
      const k = j * W + i;
      const h = hs[k];
      let c;
      if (h < SEA) {
        const f = smooth(-8, 0, h - SEA);
        c = [20 + 60 * f, 80 + 110 * f, 160 + 70 * f];
      } else {
        const dx = hs[k + (i < W - 1 ? 1 : 0)] - hs[k - (i > 0 ? 1 : 0)];
        const dz = hs[k - (j > 0 ? W : 0)] - hs[k + (j < H - 1 ? W : 0)];
        const luz =
          Math.max(0.3, Math.min(1.5, 1 + (-dx * 1.6 + dz * 1.6) / (2 * S))) * (0.8 + 0.4 * smooth(0, 90, h - SEA));
        const base = cor[biomaAt(MUNDO.minX + i * S, MUNDO.maxZ - j * S)];
        const alto = smooth(30, 90, h - SEA) * (base === cor.c || base === cor.f ? 1 : 0);
        c = base.map((v, q) => (v * (1 - alto) + [150, 110, 80][q] * alto) * luz);
      }
      px[k * 3] = Math.max(0, Math.min(255, c[0]));
      px[k * 3 + 1] = Math.max(0, Math.min(255, c[1]));
      px[k * 3 + 2] = Math.max(0, Math.min(255, c[2]));
    }
  await sharp(px, { raw: { width: W, height: H, channels: 3 } }).png().toFile(arq);
  console.log(`Prévia ${W} x ${H} em ${arq}.`);
}
