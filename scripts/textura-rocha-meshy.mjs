// Tira do paredão do Meshy (Mine Rock Wall Massive) a textura das pedras e montanhas da Camada 1
// (camada1/textures/rocha-mina.webp, lida por TerrainMaterial.ts).
//
// O atlas do modelo vem picotado em ilhas e não repete. Aqui o paredão é projetado de frente, como uma foto reta, ganha
// a sombra da própria forma (a profundidade do modelo: faces viradas para cima claras, frestas escuras), perde as
// manchas largas de claro e escuro (elas denunciariam a repetição) e as bordas são costuradas pelo caminho de menor
// diferença. O shader usa a cor dividida pela média (`MINE_MEAN`, impressa no fim) e aplica o tom do bioma.
//
// Uso: node --max-old-space-size=8192 scripts/textura-rocha-meshy.mjs [--previa pasta]
import sharp from 'sharp';
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const GLB = join(ROOT, 'assets-src/meshy/originais/Meshy_AI_Mine_Rock_Wall_Massive_20261204_texture.glb');
const N = 3072;
const previa = process.argv.includes('--previa') ? process.argv[process.argv.indexOf('--previa') + 1] : null;

const doc = await new NodeIO().registerExtensions(ALL_EXTENSIONS).read(GLB);
const prim = doc.getRoot().listMeshes()[0].listPrimitives()[0];
const pos = prim.getAttribute('POSITION').getArray();
const uv = prim.getAttribute('TEXCOORD_0').getArray();
const idx = prim.getIndices().getArray();
const tex = await sharp(prim.getMaterial().getBaseColorTexture().getImage())
  .removeAlpha()
  .raw()
  .toBuffer({ resolveWithObject: true });

/** Vista reta de frente (ortográfica), com a profundidade: `lado` 1 olha de +z, -1 de -z. */
function projetar(lado) {
  const cor = new Float32Array(N * N * 3);
  const prof = new Float32Array(N * N).fill(-1e9);
  const [x0, x1, y0, y1] = [-0.952, 0.952, -0.904, 0.904];
  const sx = (x) => ((lado > 0 ? x - x0 : x1 - x) / (x1 - x0)) * N;
  const sy = (y) => ((y1 - y) / (y1 - y0)) * N;
  const { width: W, height: H } = tex.info;
  for (let t = 0; t < idx.length; t += 3) {
    const [a, b, c] = [idx[t], idx[t + 1], idx[t + 2]];
    const ax = sx(pos[a * 3]),
      ay = sy(pos[a * 3 + 1]),
      az = pos[a * 3 + 2] * lado;
    const bx = sx(pos[b * 3]),
      by = sy(pos[b * 3 + 1]),
      bz = pos[b * 3 + 2] * lado;
    const cx = sx(pos[c * 3]),
      cy = sy(pos[c * 3 + 1]),
      cz = pos[c * 3 + 2] * lado;
    const area = (bx - ax) * (cy - ay) - (cx - ax) * (by - ay);
    if (Math.abs(area) < 1e-9) continue;
    const i0 = Math.max(0, Math.ceil(Math.min(ax, bx, cx) - 0.5)),
      i1 = Math.min(N - 1, Math.floor(Math.max(ax, bx, cx) - 0.5));
    const j0 = Math.max(0, Math.ceil(Math.min(ay, by, cy) - 0.5)),
      j1 = Math.min(N - 1, Math.floor(Math.max(ay, by, cy) - 0.5));
    for (let j = j0; j <= j1; j++)
      for (let i = i0; i <= i1; i++) {
        const px = i + 0.5,
          py = j + 0.5;
        const wb = ((px - ax) * (cy - ay) - (cx - ax) * (py - ay)) / area;
        const wc = ((bx - ax) * (py - ay) - (px - ax) * (by - ay)) / area;
        const wa = 1 - wb - wc;
        if (wa < -1e-6 || wb < -1e-6 || wc < -1e-6) continue;
        const z = wa * az + wb * bz + wc * cz;
        const k = j * N + i;
        if (z <= prof[k]) continue;
        prof[k] = z;
        const u = wa * uv[a * 2] + wb * uv[b * 2] + wc * uv[c * 2];
        const v = wa * uv[a * 2 + 1] + wb * uv[b * 2 + 1] + wc * uv[c * 2 + 1];
        const q = (Math.min(H - 1, Math.max(0, (v * H) | 0)) * W + Math.min(W - 1, Math.max(0, (u * W) | 0))) * 3;
        cor[k * 3] = tex.data[q];
        cor[k * 3 + 1] = tex.data[q + 1];
        cor[k * 3 + 2] = tex.data[q + 2];
      }
  }
  return { cor, prof };
}

const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
const smooth = (a, b, x) => {
  const t = clamp((x - a) / (b - a));
  return t * t * (3 - 2 * t);
};
/** Média em janela (2r+1)², com a borda repetida. */
function borrar(src, w, h, r) {
  const tmp = new Float32Array(w * h);
  const out = new Float32Array(w * h);
  const n = 2 * r + 1;
  for (let y = 0; y < h; y++) {
    let acc = 0;
    for (let q = -r; q <= r; q++) acc += src[y * w + clamp(q, 0, w - 1)];
    for (let x = 0; x < w; x++) {
      tmp[y * w + x] = acc / n;
      acc += src[y * w + Math.min(w - 1, x + r + 1)] - src[y * w + Math.max(0, x - r)];
    }
  }
  for (let x = 0; x < w; x++) {
    let acc = 0;
    for (let q = -r; q <= r; q++) acc += tmp[clamp(q, 0, h - 1) * w + x];
    for (let y = 0; y < h; y++) {
      out[y * w + x] = acc / n;
      acc += tmp[Math.min(h - 1, y + r + 1) * w + x] - tmp[Math.max(0, y - r) * w + x];
    }
  }
  return out;
}

/** Parte da projeção sem vazio: fora o contorno do alto, os lados e o chão de terra do pé (frações da imagem). */
const CORTE = { x0: 0.03, x1: 0.965, y0: 0.2, y1: 0.945 };
const { cor, prof } = projetar(1);
const cx0 = Math.round(CORTE.x0 * N);
const cy0 = Math.round(CORTE.y0 * N);
const w = Math.round((CORTE.x1 - CORTE.x0) * N);
const h = Math.round((CORTE.y1 - CORTE.y0) * N);
const img = new Float32Array(w * h * 3);
const z = new Float32Array(w * h);
let vazios = 0;
for (let y = 0; y < h; y++)
  for (let x = 0; x < w; x++) {
    const k = (y + cy0) * N + x + cx0;
    z[y * w + x] = prof[k];
    if (prof[k] < -1e8) vazios++;
    for (let c = 0; c < 3; c++) img[(y * w + x) * 3 + c] = cor[k * 3 + c] / 255;
  }
if (vazios) throw new Error(`O corte pegou ${vazios} pontos vazios da projeção`);

// Sombra da forma: luz de cima, um pouco da esquerda; e fresta (ponto mais fundo que a volta) escura.
const px = 1.904 / N; // tamanho do ponto, na unidade da profundidade
const zs = borrar(z, w, h, 3);
const zPerto = borrar(z, w, h, Math.round(N * 0.012));
const zLonge = borrar(z, w, h, Math.round(N * 0.045));
const luma = new Float32Array(w * h);
for (let y = 0; y < h; y++)
  for (let x = 0; x < w; x++) {
    const k = y * w + x;
    const gx = (zs[y * w + Math.min(w - 1, x + 3)] - zs[y * w + Math.max(0, x - 3)]) / (6 * px);
    const gy = (zs[Math.min(h - 1, y + 3) * w + x] - zs[Math.max(0, y - 3) * w + x]) / (6 * px);
    const l = Math.hypot(gx, gy, 1);
    const luz = clamp((-gx * -0.35 + gy * 0.62 + 0.7) / l, 0, 1.2);
    const fresta = smooth(-0.004, 0.02, zPerto[k] - z[k]) * 0.35 + smooth(0, 0.06, zLonge[k] - z[k]) * 0.3;
    const sombra = (0.55 + 0.62 * luz) * (1 - fresta);
    for (let c = 0; c < 3; c++) img[k * 3 + c] *= sombra;
    luma[k] = img[k * 3] * 0.3 + img[k * 3 + 1] * 0.59 + img[k * 3 + 2] * 0.11;
  }
const larga = borrar(borrar(luma, w, h, Math.round(N * 0.06)), w, h, Math.round(N * 0.06));
const media = luma.reduce((a, v) => a + v, 0) / luma.length;
for (let k = 0; k < w * h; k++) {
  const g = Math.pow(media / larga[k], 0.8);
  for (let c = 0; c < 3; c++) img[k * 3 + c] *= g;
}

/**
 * Faz a imagem repetir na horizontal: as `ov` últimas colunas são postas por cima das primeiras, com a costura no
 * caminho de menor diferença (de cima a baixo), e saem. `vertical` troca linhas por colunas.
 */
function costurar(src, sw, sh, ov, vertical) {
  const W = vertical ? sh : sw;
  const H = vertical ? sw : sh;
  const at = vertical ? (x, y) => (x * sw + y) * 3 : (x, y) => (y * sw + x) * 3;
  const L = W - ov;
  const custo = new Float32Array(ov * H);
  for (let y = 0; y < H; y++)
    for (let x = 0; x < ov; x++) {
      let e = 0;
      for (let c = 0; c < 3; c++) e += (src[at(x, y) + c] - src[at(L + x, y) + c]) ** 2;
      // Longe das pontas da sobra: a emenda precisa de espaço para se misturar.
      custo[y * ov + x] = e + (x < 30 || x > ov - 30 ? 1 : 0);
    }
  const liso = borrar(custo, ov, H, 3);
  const soma = Float32Array.from(liso);
  for (let y = 1; y < H; y++)
    for (let x = 0; x < ov; x++) {
      let m = soma[(y - 1) * ov + x];
      if (x > 0) m = Math.min(m, soma[(y - 1) * ov + x - 1]);
      if (x < ov - 1) m = Math.min(m, soma[(y - 1) * ov + x + 1]);
      soma[y * ov + x] += m;
    }
  const corte = new Int32Array(H);
  let melhor = 0;
  for (let x = 1; x < ov; x++) if (soma[(H - 1) * ov + x] < soma[(H - 1) * ov + melhor]) melhor = x;
  corte[H - 1] = melhor;
  for (let y = H - 2; y >= 0; y--) {
    const p = corte[y + 1];
    let m = p;
    for (const q of [p - 1, p + 1]) if (q >= 0 && q < ov && soma[y * ov + q] < soma[y * ov + m]) m = q;
    corte[y] = m;
  }
  const nw = vertical ? sw : L;
  const nh = vertical ? L : sh;
  const out = new Float32Array(nw * nh * 3);
  const pos2 = vertical ? (x, y) => (x * nw + y) * 3 : (x, y) => (y * nw + x) * 3;
  for (let y = 0; y < H; y++)
    for (let x = 0; x < L; x++) {
      const t = x < ov ? smooth(corte[y] - 14, corte[y] + 14, x) : 1; // 0 = fim da imagem, 1 = começo
      for (let c = 0; c < 3; c++)
        out[pos2(x, y) + c] = t >= 1 ? src[at(x, y) + c] : src[at(x, y) + c] * t + src[at(L + x, y) + c] * (1 - t);
    }
  return [out, nw, nh];
}
const ov = Math.round(N * 0.16);
const [a1, w1, h1] = costurar(img, w, h, ov, false);
const [fim, wf, hf] = costurar(a1, w1, h1, ov, true);

const SAIDA = join(ROOT, 'packages/client/public/assets/camada1/textures/rocha-mina.webp');
const LARGURA = 2048;
const ALTURA = Math.round((LARGURA * hf) / wf / 4) * 4;
const cru = sharp(Buffer.from(Uint8ClampedArray.from(fim, (v) => v * 255 * 1.5)), {
  raw: { width: wf, height: hf, channels: 3 },
});
const pronta = await cru.resize(LARGURA, ALTURA, { fit: 'fill' }).png().toBuffer();
const info = await sharp(pronta).webp({ quality: 82 }).toFile(SAIDA);
const st = await sharp(pronta).stats();
console.log(`rocha-mina.webp: ${LARGURA} x ${ALTURA}, ${(info.size / 1024).toFixed(0)} KB`);
console.log(
  'MINE_MEAN',
  st.channels.map((c) => (c.mean / 255).toFixed(3)).join(', '),
  'altura/largura',
  (ALTURA / LARGURA).toFixed(4),
);
if (previa) {
  const p = await sharp(pronta).resize(600).png().toBuffer({ resolveWithObject: true });
  await sharp({ create: { width: 1200, height: p.info.height * 2, channels: 3, background: '#000' } })
    .composite([0, 1, 2, 3].map((i) => ({ input: p.data, left: (i % 2) * 600, top: (i >> 1) * p.info.height })))
    .png()
    .toFile(join(previa, 'repetida.png'));
}
