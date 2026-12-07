// Lê um modelo Meshy de montanha (só referência: o GLB não vai para o jogo) e grava o que o código precisa para
// desenhar o mesmo relevo no mapa de alturas e pintar as mesmas cores:
//   assets-src/mapa/montanhas/<nome>.json   caixa do modelo, grade de alturas vista de cima (topo da superfície mais
//                                          alta, 0 a 1 da altura do modelo; -1 = vazio) e paleta de cores por faixa
//                                          de inclinação (topo plano, encosta, paredão) e por altura
//   assets-src/mapa/montanhas/<nome>-cor.png      cor vista de cima (alfa 0 = vazio), na mesma grade das alturas
//   assets-src/mapa/montanhas/<nome>-parede.png   cor dos paredões em volta de cada ponto (média das faces íngremes,
//                                                borrada) e, no alfa, a lava (laranja que brilha na textura)
//   assets-src/mapa/montanhas/<nome>-previa.png   vista de cima com sombra, de frente e de lado (para conferir)
//
// Uso: node --max-old-space-size=8192 scripts/referencia-montanha.mjs <modelo.glb> <nome> [colunas=400]

import { NodeIO } from '@gltf-transform/core';
import sharp from 'sharp';
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const RAIZ = join(dirname(fileURLToPath(import.meta.url)), '..');
const PASTA = join(RAIZ, 'assets-src', 'mapa', 'montanhas');
const [SRC, NOME, NARG] = process.argv.slice(2);
if (!SRC || !NOME) throw new Error('Uso: referencia-montanha.mjs <modelo.glb> <nome> [colunas]');
const N = Number(NARG ?? 600);

const doc = await new NodeIO().read(SRC);
const prim = doc.getRoot().listMeshes()[0].listPrimitives()[0];
const tex = prim.getMaterial().getBaseColorTexture();
const { data: img, info } = await sharp(Buffer.from(tex.getImage())).raw().toBuffer({ resolveWithObject: true });
const pos = prim.getAttribute('POSITION').getArray();
const uv = prim.getAttribute('TEXCOORD_0').getArray();
const idx = prim.getIndices().getArray();
const box = { min: [1e9, 1e9, 1e9], max: [-1e9, -1e9, -1e9] };
for (let i = 0; i < pos.length; i += 3)
  for (let a = 0; a < 3; a++) {
    box.min[a] = Math.min(box.min[a], pos[i + a]);
    box.max[a] = Math.max(box.max[a], pos[i + a]);
  }
const H = box.max[1] - box.min[1];
const cor = (u, v) => {
  const x = Math.min(info.width - 1, Math.max(0, Math.floor((u - Math.floor(u)) * info.width)));
  const y = Math.min(info.height - 1, Math.max(0, Math.floor((v - Math.floor(v)) * info.height)));
  const k = (y * info.width + x) * info.channels;
  return [img[k], img[k + 1], img[k + 2]];
};

/**
 * Projeta os triângulos num plano (eixos a, b; profundidade d, maior = mais perto) e guarda em cada ponto a
 * profundidade, a cor e a normal do triângulo mais perto.
 */
function projetar(ea, eb, ed, cols, rows, a0, a1, b0, b1) {
  const fundo = new Float32Array(cols * rows).fill(-1e9);
  const rgb = new Uint8Array(cols * rows * 3);
  const nor = new Float32Array(cols * rows * 3);
  const sa = (cols - 1) / (a1 - a0);
  const sb = (rows - 1) / (b1 - b0);
  for (let t = 0; t < idx.length; t += 3) {
    const V = [idx[t], idx[t + 1], idx[t + 2]];
    const P = V.map((i) => [pos[i * 3], pos[i * 3 + 1], pos[i * 3 + 2]]);
    const A = P.map((p) => (p[ea] - a0) * sa);
    const B = P.map((p) => (p[eb] - b0) * sb);
    const D = P.map((p) => p[ed]);
    const e1 = [P[1][0] - P[0][0], P[1][1] - P[0][1], P[1][2] - P[0][2]];
    const e2 = [P[2][0] - P[0][0], P[2][1] - P[0][1], P[2][2] - P[0][2]];
    let n = [e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0]];
    const ln = Math.hypot(...n) || 1;
    n = n.map((v) => v / ln);
    const det = (B[1] - B[2]) * (A[0] - A[2]) + (A[2] - A[1]) * (B[0] - B[2]);
    if (Math.abs(det) < 1e-12) continue;
    const i0 = Math.max(0, Math.ceil(Math.min(...A)));
    const i1 = Math.min(cols - 1, Math.floor(Math.max(...A)));
    const j0 = Math.max(0, Math.ceil(Math.min(...B)));
    const j1 = Math.min(rows - 1, Math.floor(Math.max(...B)));
    for (let j = j0; j <= j1; j++)
      for (let i = i0; i <= i1; i++) {
        const w0 = ((B[1] - B[2]) * (i - A[2]) + (A[2] - A[1]) * (j - B[2])) / det;
        const w1 = ((B[2] - B[0]) * (i - A[2]) + (A[0] - A[2]) * (j - B[2])) / det;
        const w2 = 1 - w0 - w1;
        if (w0 < -1e-6 || w1 < -1e-6 || w2 < -1e-6) continue;
        const d = w0 * D[0] + w1 * D[1] + w2 * D[2];
        const k = j * cols + i;
        if (d <= fundo[k]) continue;
        fundo[k] = d;
        const u = w0 * uv[V[0] * 2] + w1 * uv[V[1] * 2] + w2 * uv[V[2] * 2];
        const v = w0 * uv[V[0] * 2 + 1] + w1 * uv[V[1] * 2 + 1] + w2 * uv[V[2] * 2 + 1];
        rgb.set(cor(u, v), k * 3);
        nor.set(n, k * 3);
      }
  }
  return { fundo, rgb, nor };
}

// Vista de cima: a = x, b = z (linha 0 = menor z), profundidade = y.
const cols = N;
const rows = Math.round(((box.max[2] - box.min[2]) / (box.max[0] - box.min[0])) * (N - 1)) + 1;
const cima = projetar(0, 2, 1, cols, rows, box.min[0], box.max[0], box.min[2], box.max[2]);
// De frente (olhando para +z... a câmera fica no -z): a = x, b = -y, profundidade = -z.
const NF = N;
const rf = Math.round((H / (box.max[0] - box.min[0])) * (NF - 1)) + 1;
const frente = projetar(0, 1, 2, NF, rf, box.min[0], box.max[0], box.min[1], box.max[1]);
const lado = projetar(2, 1, 0, rows, rf, box.min[2], box.max[2], box.min[1], box.max[1]);
// A profundidade da frente é +z: inverte para olhar do lado de -z (o maior z ficaria escondido). Basta usar a de +z.

// Alturas (0 a 1) e inclinação de cada ponto da grade de cima.
const alt = new Float32Array(cols * rows);
const cel = (box.max[0] - box.min[0]) / (cols - 1);
for (let k = 0; k < cols * rows; k++) alt[k] = cima.fundo[k] < -1e8 ? -1 : (cima.fundo[k] - box.min[1]) / H;
const incl = new Float32Array(cols * rows);
for (let j = 1; j < rows - 1; j++)
  for (let i = 1; i < cols - 1; i++) {
    const k = j * cols + i;
    if (alt[k] < 0 || alt[k - 1] < 0 || alt[k + 1] < 0 || alt[k - cols] < 0 || alt[k + cols] < 0) continue;
    const gx = ((alt[k + 1] - alt[k - 1]) * H) / (2 * cel);
    const gz = ((alt[k + cols] - alt[k - cols]) * H) / (2 * cel);
    incl[k] = (Math.atan(Math.hypot(gx, gz)) * 180) / Math.PI;
  }

// Paleta: cor média (e escura/clara) por faixa de inclinação, lida da vista de cima e das laterais (paredões).
const faixas = [
  ['topo', 0, 20],
  ['encosta', 20, 40],
  ['barranco', 40, 60],
  ['paredao', 60, 91],
];
const paleta = {};
const juntar = (lista) => {
  if (!lista.length) return null;
  lista.sort((a, b) => a[0] + a[1] + a[2] - (b[0] + b[1] + b[2]));
  const media = (de, ate) => {
    const s = [0, 0, 0];
    const p = lista.slice(
      Math.floor(lista.length * de),
      Math.max(Math.floor(lista.length * de) + 1, Math.floor(lista.length * ate)),
    );
    for (const c of p) for (let a = 0; a < 3; a++) s[a] += c[a];
    return s.map((v) => +(v / p.length / 255).toFixed(3));
  };
  return { escura: media(0.05, 0.25), media: media(0.35, 0.65), clara: media(0.75, 0.95), fracao: lista.length };
};
for (const [nome, a, b] of faixas) {
  const lista = [];
  for (let k = 0; k < cols * rows; k++)
    if (alt[k] >= 0 && incl[k] >= a && incl[k] < b) lista.push([...cima.rgb.subarray(k * 3, k * 3 + 3)]);
  paleta[nome] = juntar(lista);
}
// Paredões vistos de lado: pontos cuja normal é quase horizontal.
const parede = [];
for (const v of [frente, lado])
  for (let k = 0; k < v.fundo.length; k++)
    if (v.fundo[k] > -1e8 && Math.abs(v.nor[k * 3 + 1]) < 0.4) parede.push([...v.rgb.subarray(k * 3, k * 3 + 3)]);
paleta.paredeLateral = juntar(parede);
// Cor por altura (dez faixas da base ao topo), só do que se vê de cima.
paleta.porAltura = [];
for (let f = 0; f < 10; f++) {
  const lista = [];
  for (let k = 0; k < cols * rows; k++)
    if (alt[k] >= f / 10 && alt[k] < (f + 1) / 10 + (f === 9 ? 0.01 : 0))
      lista.push([...cima.rgb.subarray(k * 3, k * 3 + 3)]);
  paleta.porAltura.push(juntar(lista)?.media ?? null);
}
// Distribuição das inclinações (para comparar com o mapa).
const hist = new Array(10).fill(0);
let total = 0;
for (let k = 0; k < cols * rows; k++)
  if (alt[k] >= 0.02) {
    hist[Math.min(9, Math.floor(incl[k] / 10))]++;
    total++;
  }

await mkdir(PASTA, { recursive: true });
// Cor de cima e cor dos paredões (média das faces acima de 50° num raio de ~3% da largura) com a lava no alfa.
const corCima = Buffer.alloc(cols * rows * 4);
const soma = new Float64Array(cols * rows * 4);
for (let k = 0; k < cols * rows; k++) {
  if (alt[k] < 0) continue;
  const [r, g, b] = cima.rgb.subarray(k * 3, k * 3 + 3);
  corCima.set([r, g, b, 255], k * 4);
  if (incl[k] > 50) soma.set([r, g, b, 1], k * 4);
}
const borrar = (A, raio) => {
  const B = new Float64Array(A.length);
  for (let j = 0; j < rows; j++) {
    const acc = [0, 0, 0, 0];
    for (let i = -raio; i < cols + raio; i++) {
      if (i + raio < cols) for (let c = 0; c < 4; c++) acc[c] += A[(j * cols + i + raio) * 4 + c];
      if (i - raio - 1 >= 0) for (let c = 0; c < 4; c++) acc[c] -= A[(j * cols + i - raio - 1) * 4 + c];
      if (i >= 0 && i < cols) for (let c = 0; c < 4; c++) B[(j * cols + i) * 4 + c] = acc[c];
    }
  }
  const C = new Float64Array(A.length);
  for (let i = 0; i < cols; i++) {
    const acc = [0, 0, 0, 0];
    for (let j = -raio; j < rows + raio; j++) {
      if (j + raio < rows) for (let c = 0; c < 4; c++) acc[c] += B[((j + raio) * cols + i) * 4 + c];
      if (j - raio - 1 >= 0) for (let c = 0; c < 4; c++) acc[c] -= B[((j - raio - 1) * cols + i) * 4 + c];
      if (j >= 0 && j < rows) for (let c = 0; c < 4; c++) C[(j * cols + i) * 4 + c] = acc[c];
    }
  }
  return C;
};
const b1 = borrar(soma, Math.round(cols * 0.03));
const b2 = borrar(soma, Math.round(cols * 0.12));
const geral = (paleta.paredeLateral ?? paleta.paredao ?? paleta.topo).media.map((v) => v * 255);
const paredeImg = Buffer.alloc(cols * rows * 4);
for (let k = 0; k < cols * rows; k++) {
  let c = geral;
  if (b1[k * 4 + 3] > 3) c = [0, 1, 2].map((a) => b1[k * 4 + a] / b1[k * 4 + 3]);
  else if (b2[k * 4 + 3] > 3) c = [0, 1, 2].map((a) => b2[k * 4 + a] / b2[k * 4 + 3]);
  // Lava: laranja forte e claro.
  let lava = 0;
  if (alt[k] >= 0) {
    const [r, g, b] = [...cima.rgb.subarray(k * 3, k * 3 + 3)].map((v) => v / 255);
    lava =
      Math.min(1, Math.max(0, (r - b - 0.35) * 4)) * Math.min(1, Math.max(0, (r - 0.55) * 5)) * (g < r * 0.85 ? 1 : 0);
  }
  paredeImg.set([...c.map((v) => Math.round(v)), Math.round(lava * 255)], k * 4);
}
await sharp(corCima, { raw: { width: cols, height: rows, channels: 4 } })
  .png()
  .toFile(join(PASTA, `${NOME}-cor.png`));
await sharp(paredeImg, { raw: { width: cols, height: rows, channels: 4 } })
  .png()
  .toFile(join(PASTA, `${NOME}-parede.png`));
const b64 = Buffer.from(Int16Array.from(alt, (v) => (v < 0 ? -1 : Math.round(v * 30000))).buffer).toString('base64');
await writeFile(
  join(PASTA, `${NOME}.json`),
  JSON.stringify({
    fonte: SRC.split(/[\\/]/).pop(),
    caixa: box,
    proporcao: { largura: box.max[0] - box.min[0], fundo: box.max[2] - box.min[2], altura: H },
    cols,
    rows,
    alturas16: b64,
    paleta,
    inclinacoes: hist.map((v) => +(v / total).toFixed(3)),
  }),
);

// Prévia: cima (cor com sombra), frente e lado (cor com luz pela normal).
const luz = [-0.5, 0.75, -0.45];
const ln = Math.hypot(...luz);
const pintar = (v, w, h, sombraCima) => {
  const out = Buffer.alloc(w * h * 3, 40);
  for (let k = 0; k < w * h; k++) {
    if (v.fundo[k] < -1e8) continue;
    let s;
    if (sombraCima) {
      const i = k % w;
      const j = Math.floor(k / w);
      const a = alt[Math.min(k + 1, w * h - 1)] - alt[Math.max(0, k - 1)];
      const b = alt[Math.min(k + w, w * h - 1)] - alt[Math.max(0, k - w)];
      s = i && j ? Math.max(0.35, Math.min(1.3, 0.85 - (a * 0.9 + b * 0.6) * (H / cel) * 0.5)) : 1;
    } else {
      const n = v.nor.subarray(k * 3, k * 3 + 3);
      s = 0.35 + 0.75 * Math.abs((n[0] * luz[0] + n[1] * luz[1] + n[2] * luz[2]) / ln);
    }
    for (let a = 0; a < 3; a++) out[k * 3 + a] = Math.min(255, v.rgb[k * 3 + a] * s);
  }
  return sharp(out, { raw: { width: w, height: h, channels: 3 } });
};
// Frente e lado: linha 0 = topo (b = y crescente para baixo na grade), então inverte na vertical.
const W = cols + NF + rows + 40;
const Hh = Math.max(rows, rf);
const partes = [
  { input: await pintar(cima, cols, rows, true).png().toBuffer(), left: 0, top: 0 },
  { input: await pintar(frente, NF, rf, false).flip().png().toBuffer(), left: cols + 20, top: 0 },
  { input: await pintar(lado, rows, rf, false).flip().png().toBuffer(), left: cols + NF + 40, top: 0 },
];
await sharp({ create: { width: W, height: Hh, channels: 3, background: { r: 25, g: 25, b: 30 } } })
  .composite(partes)
  .png()
  .toFile(join(PASTA, `${NOME}-previa.png`));
console.log(
  NOME,
  `largura ${(box.max[0] - box.min[0]).toFixed(2)} fundo ${(box.max[2] - box.min[2]).toFixed(2)} altura ${H.toFixed(2)}`,
  'inclinações',
  hist.map((v) => Math.round((v / total) * 100)).join(' '),
);
