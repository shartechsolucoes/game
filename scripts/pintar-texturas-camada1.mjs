// Pinta as duas texturas do terreno da Camada 1 (TerrainMaterial.ts), por código e sem emenda, no estilo pintado à mão.
// Não são cores: cada canal é um tom (0 a 1, meio = 0,5), e o shader escolhe a cor pelo bioma.
//
// - pintado-rocha.webp: R = pedra talhada (faces chapadas, a de cima iluminada, a de baixo em sombra), G = vincos
//   (0 = fresta), B = pincelada miúda. O topo da imagem é o alto da parede.
// - pintado-chao.webp: R = pinceladas de grama, G = manchas largas (ruído), B = areia ondulada com pedrinhas.
//
// Uso: node scripts/pintar-texturas-camada1.mjs

import sharp from 'sharp';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const DIR = join(
  dirname(fileURLToPath(import.meta.url)),
  '..',
  'packages',
  'client',
  'public',
  'assets',
  'camada1',
  'textures',
);
const N = 1024;
const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
const smooth = (a, b, x) => {
  const t = clamp((x - a) / (b - a));
  return t * t * (3 - 2 * t);
};
function hash(x, y, s = 0) {
  let h = (Math.imul(x | 0, 374761393) + Math.imul(y | 0, 668265263) + Math.imul(s | 0, 2147483647)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}
const mod = (a, n) => ((a % n) + n) % n;
/** Ruído de valor que se repete a cada `px` × `py` células. */
function noise(x, y, px, py, s) {
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  const fx = x - xi;
  const fy = y - yi;
  const ux = fx * fx * (3 - 2 * fx);
  const uy = fy * fy * (3 - 2 * fy);
  const at = (i, j) => hash(mod(i, px), mod(j, py), s);
  const a = at(xi, yi);
  const b = at(xi + 1, yi);
  const c = at(xi, yi + 1);
  const d = at(xi + 1, yi + 1);
  return a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy;
}
/** Ruído fractal sem emenda em (u, v) de 0 a 1, com `px` × `py` células na primeira oitava. */
function fbm(u, v, px, py, oct, s) {
  let val = 0;
  let a = 0.5;
  let n = 0;
  for (let o = 0; o < oct; o++) {
    val += a * noise(u * px, v * py, px, py, s + o * 17);
    n += a;
    px *= 2;
    py *= 2;
    a *= 0.5;
  }
  return val / n;
}
function boxBlur(src, r) {
  const tmp = new Float32Array(N * N);
  const out = new Float32Array(N * N);
  const w = 2 * r + 1;
  for (let y = 0; y < N; y++) {
    let acc = 0;
    for (let q = -r; q <= r; q++) acc += src[y * N + mod(q, N)];
    for (let x = 0; x < N; x++) {
      tmp[y * N + x] = acc / w;
      acc += src[y * N + mod(x + r + 1, N)] - src[y * N + mod(x - r, N)];
    }
  }
  for (let x = 0; x < N; x++) {
    let acc = 0;
    for (let q = -r; q <= r; q++) acc += tmp[mod(q, N) * N + x];
    for (let y = 0; y < N; y++) {
      out[y * N + x] = acc / w;
      acc += tmp[mod(y + r + 1, N) * N + x] - tmp[mod(y - r, N) * N + x];
    }
  }
  return out;
}
async function save(name, r, g, b) {
  const buf = Buffer.alloc(N * N * 3);
  for (let k = 0; k < N * N; k++) {
    buf[k * 3] = Math.round(clamp(r[k]) * 255);
    buf[k * 3 + 1] = Math.round(clamp(g[k]) * 255);
    buf[k * 3 + 2] = Math.round(clamp(b[k]) * 255);
  }
  const file = join(DIR, name);
  const i = await sharp(buf, { raw: { width: N, height: N, channels: 3 } })
    .webp({ lossless: true })
    .toFile(file);
  console.log(`${name}: ${(i.size / 1024).toFixed(0)} KB`);
}

// --- Rocha -----------------------------------------------------------------------------------------------------------
/**
 * Lajes: em cada célula uma placa de pedra alta, de face quase plana (levemente inclinada) e borda chanfrada; vale a
 * mais saliente. Sai um paredão de colunas talhadas, com quinas vivas e poucas juntas.
 */
function slabs(u, v, cx, cy, s) {
  const x = u * cx;
  const y = v * cy;
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  let best = -9;
  let second = -9;
  let id = 0;
  for (let j = yi - 2; j <= yi + 2; j++)
    for (let i = xi - 2; i <= xi + 2; i++) {
      const a = mod(i, cx);
      const b = mod(j, cy);
      const dx = x - (i + 0.15 + 0.7 * hash(a, b, s));
      const dy = y - (j + 0.1 + 0.8 * hash(a, b, s + 1));
      const rot = (hash(a, b, s + 2) - 0.5) * 0.5;
      const p = dx * Math.cos(rot) + dy * Math.sin(rot);
      const q = -dx * Math.sin(rot) + dy * Math.cos(rot);
      const hw = 0.42 + hash(a, b, s + 3) * 0.34;
      const hh = 0.42 + hash(a, b, s + 4) * 0.36;
      const side = Math.max(0, Math.abs(p) - hw + 0.12);
      const end = Math.max(0, Math.abs(q) - hh + 0.12);
      const bevel = Math.hypot(side * 1.5, end * 1.2);
      const face = (hash(a, b, s + 5) - 0.5) * 0.5 * p + (hash(a, b, s + 6) - 0.25) * -0.22 * q;
      const f = hash(a, b, s + 7) * 0.42 + face - bevel * (0.6 + bevel * 2.2);
      if (f > best) {
        second = best;
        best = f;
        id = a * 131 + b * 7 + s;
      } else if (f > second) second = f;
    }
  return { h: best, edge: best - second, id };
}
{
  const H = new Float32Array(N * N);
  const gap = new Float32Array(N * N);
  const face = new Float32Array(N * N);
  for (let y = 0; y < N; y++)
    for (let x = 0; x < N; x++) {
      const u0 = x / N;
      const v0 = y / N;
      const wx = (fbm(u0, v0, 4, 4, 4, 11) - 0.5) * 0.06;
      const wy = (fbm(u0, v0, 4, 4, 4, 53) - 0.5) * 0.06;
      const A = slabs(u0 + wx, v0 + wy, 6, 3, 3);
      const B = slabs(u0 + wx * 1.4, v0 + wy * 1.4, 13, 7, 31);
      const k = y * N + x;
      const lasca = smooth(0.35, 0.62, fbm(u0, v0, 4, 4, 3, 77));
      H[k] = A.h * 1.0 + B.h * 0.26 * lasca + (fbm(u0, v0, 22, 8, 4, 5) - 0.5) * 0.035;
      // Vincos fundos só entre as pedras grandes, e falhados.
      const funda = smooth(0.4, 0.65, fbm(u0, v0, 5, 5, 3, 171));
      gap[k] = 1 - (1 - smooth(0.0, 0.03, A.edge)) * funda * 0.9;
      face[k] = (hash(A.id, 5, 1) - 0.5) * 0.13 + (hash(B.id, 9, 2) - 0.5) * 0.1;
    }
  const soft = boxBlur(H, 1);
  const ao = boxBlur(H, 22);
  const R = new Float32Array(N * N);
  const G = new Float32Array(N * N);
  const Bc = new Float32Array(N * N);
  for (let y = 0; y < N; y++)
    for (let x = 0; x < N; x++) {
      const k = y * N + x;
      const gx = (soft[y * N + mod(x + 2, N)] - soft[y * N + mod(x - 2, N)]) * 18;
      const gy = (soft[mod(y + 2, N) * N + x] - soft[mod(y - 2, N) * N + x]) * 18; // para baixo na imagem
      const l = Math.hypot(gx, gy, 1);
      const lit = (gx * 0.38 + gy * 0.78 + 0.5) / l; // luz de cima e da esquerda
      const u0 = x / N;
      const v0 = y / N;
      const brush = fbm(u0, v0, 36, 12, 4, 91) - 0.5;
      // Quina viva: fio claro onde a pedra se destaca do que está em volta.
      const quina = smooth(
        0.012,
        0.05,
        soft[k] -
          ao[k] * 0.35 -
          0.65 *
            ((soft[mod(y + 5, N) * N + x] +
              soft[mod(y - 5, N) * N + x] +
              soft[y * N + mod(x + 5, N)] +
              soft[y * N + mod(x - 5, N)]) /
              4),
      );
      let t = 0.3 + lit * 0.42 + face[k] + (soft[k] - ao[k]) * 0.55 + brush * 0.12 + quina * 0.06;
      const steps = 5;
      const q = t * steps;
      const f = Math.floor(q);
      t = t * 0.5 + ((f + smooth(0.25, 0.75, q - f)) / steps) * 0.5;
      R[k] = t * (0.62 + 0.38 * gap[k]);
      G[k] = gap[k];
      Bc[k] = fbm(u0, v0, 8, 8, 6, 131);
    }
  const mean = R.reduce((a, v) => a + v, 0) / R.length;
  for (let k = 0; k < R.length; k++) R[k] = 0.5 + (R[k] - mean) * 1.75;
  await save('pintado-rocha.webp', R, G, Bc);
}

// --- Chão ------------------------------------------------------------------------------------------------------------
{
  const R = new Float32Array(N * N);
  const G = new Float32Array(N * N);
  const Bc = new Float32Array(N * N);
  for (let y = 0; y < N; y++)
    for (let x = 0; x < N; x++) {
      const u = x / N;
      const v = y / N;
      const k = y * N + x;
      R[k] = 0.42 + (fbm(u, v, 6, 6, 5, 7) - 0.5) * 0.35;
      G[k] = clamp(0.5 + (fbm(u, v, 4, 4, 6, 201) - 0.5) * 2.1);
      const warp = fbm(u, v, 4, 4, 4, 303) * 1.5;
      const wave = Math.sin((v * 22 + warp * 2 + Math.sin(u * Math.PI * 4) * 0.35) * Math.PI * 2);
      Bc[k] = 0.5 + wave * 0.1 + (fbm(u, v, 32, 32, 4, 401) - 0.5) * 0.22;
    }
  // Pinceladas de grama: lâminas curtas com a ponta clara e a base escura, da mais funda para a mais alta.
  const strokes = 15000;
  for (let s = 0; s < strokes; s++) {
    const depth = s / strokes;
    const cx = hash(s, 1, 9) * N;
    const cy = hash(s, 2, 9) * N;
    const len = 16 + hash(s, 3, 9) * 26;
    const wid = 2.4 + hash(s, 4, 9) * 2.6;
    const ang = -Math.PI / 2 + (fbm(cx / N, cy / N, 3, 3, 3, 55) - 0.5) * 3.4 + (hash(s, 5, 9) - 0.5) * 1.1;
    const tone = 0.3 + depth * 0.24 + (hash(s, 6, 9) - 0.5) * 0.2;
    const dx = Math.cos(ang);
    const dy = Math.sin(ang);
    const R0 = Math.ceil(len + 3);
    for (let y = -R0; y <= R0; y++)
      for (let x = -R0; x <= R0; x++) {
        const a = (x * dx + y * dy) / len; // 0 na base, 1 na ponta
        if (a < 0 || a > 1) continue;
        const c = Math.abs(-x * dy + y * dx);
        const w = wid * (1 - a * a) + 0.3;
        const cover = smooth(w + 0.8, w - 0.8, c);
        if (cover <= 0) continue;
        const k = mod(Math.round(cy) + y, N) * N + mod(Math.round(cx) + x, N);
        const val = tone + (a - 0.45) * 0.3;
        R[k] += (val - R[k]) * cover * 0.8;
      }
  }
  // Pedrinhas na areia.
  for (let s = 0; s < 260; s++) {
    const cx = Math.round(hash(s, 1, 19) * N);
    const cy = Math.round(hash(s, 2, 19) * N);
    const r = 2 + hash(s, 3, 19) ** 3 * 9;
    const v = 0.4 + hash(s, 4, 19) * 0.35;
    const R0 = Math.ceil(r + 3);
    for (let y = -R0; y <= R0; y++)
      for (let x = -R0; x <= R0; x++) {
        const d = Math.hypot(x, y * 1.25);
        const k = mod(cy + y, N) * N + mod(cx + x, N);
        Bc[k] += (v + ((-y - x * 0.5) / r) * 0.14 - Bc[k]) * smooth(r + 1, r - 1, d);
      }
  }
  const mean = R.reduce((a, v) => a + v, 0) / R.length;
  for (let k = 0; k < R.length; k++) R[k] += 0.5 - mean;
  await save('pintado-chao.webp', R, G, Bc);
}
