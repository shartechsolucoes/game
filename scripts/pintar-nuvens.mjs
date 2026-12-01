// Pinta a faixa de nuvens do céu da Camada 1 (Sky.ts): cúmulos feitos de gomos (esferas iluminadas), em volta do
// horizonte inteiro, sem emenda na volta. Não são cores: R = luz (0 sombra, 1 sol), G = cobertura, B = distância (0 perto,
// 1 longe). O céu escolhe as cores pela hora do dia. A imagem vai de 0 (embaixo) a ELEV rad de altura.
//
// Uso: node scripts/pintar-nuvens.mjs

import sharp from 'sharp';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const SAIDA = join(
  dirname(fileURLToPath(import.meta.url)),
  '..',
  'packages',
  'client',
  'public',
  'assets',
  'camada1',
  'textures',
  'pintado-nuvens.webp',
);
const W = 4096;
const H = 512;
/** Altura (rad) do topo da imagem; a mesma escala nos dois eixos. */
const ELEV = 0.785;
const PX = W / (2 * Math.PI);

let semente = 20261124;
const rnd = () => {
  semente = (Math.imul(semente, 1664525) + 1013904223) >>> 0;
  return semente / 4294967296;
};
const smooth = (a, b, x) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};
const mod = (a, n) => ((a % n) + n) % n;
function hash(x, y) {
  let h = (Math.imul(x | 0, 374761393) + Math.imul(y | 0, 668265263)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}
function noise(x, y, px) {
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  const fx = x - xi;
  const fy = y - yi;
  const ux = fx * fx * (3 - 2 * fx);
  const uy = fy * fy * (3 - 2 * fy);
  const at = (i, j) => hash(mod(i, px), j);
  const a = at(xi, yi);
  const b = at(xi + 1, yi);
  return a + (b - a) * ux + (at(xi, yi + 1) - a) * uy + (a - b - at(xi, yi + 1) + at(xi + 1, yi + 1)) * ux * uy;
}
function fbm(x, y, cell) {
  let v = 0;
  let a = 0.5;
  for (let o = 0; o < 4; o++) {
    v += a * noise(x / cell, y / cell, Math.round(W / cell));
    cell /= 2;
    a *= 0.5;
  }
  return v / 0.9375;
}

const tone = new Float32Array(W * H);
const alpha = new Float32Array(W * H);
const far = new Float32Array(W * H);

/** Uma nuvem: gomos grandes no miolo e pequenos na borda de cima; base reta. Medidas em rad. */
function nuvem(az, base, largura, altura, distancia) {
  const gomos = [];
  const n = Math.round(90 + largura * altura * 1500);
  // O perfil tem de uma a três torres.
  const torres = Array.from({ length: 1 + Math.floor(rnd() * 3) }, () => ({
    x: (rnd() - 0.5) * 1.3,
    h: 0.55 + rnd() * 0.45,
    w: 0.3 + rnd() * 0.35,
  }));
  torres[0].h = 1;
  torres[0].x *= 0.5;
  const perfil = (x) => {
    let p = 0.22 * (1 - Math.abs(x) ** 2.2);
    for (const t of torres) p = Math.max(p, t.h * Math.exp(-(((x - t.x) / t.w) ** 2)) * (1 - Math.abs(x) ** 4));
    return Math.max(0, p);
  };
  const escala = Math.min(altura, largura * 0.6);
  for (let i = 0; i < n; i++) {
    const x = (rnd() + rnd() - 1) * 1.05;
    const p = perfil(x);
    if (p < 0.03) continue;
    // Mais gomos perto do topo do perfil, que é onde o contorno aparece.
    const k = Math.pow(rnd(), 0.6);
    const y = p * k;
    const r = escala * (0.07 + 0.17 * rnd() * (1 - 0.65 * k) + 0.07 * p) * (1 - 0.45 * Math.abs(x));
    gomos.push({
      x: az + (x * largura) / 2,
      y: base + y * altura,
      z: (rnd() - 0.5) * escala * 0.5 + (1 - k) * escala * 0.35,
      r,
    });
  }
  // Gominhos na crista.
  for (const g of gomos.slice()) {
    if (g.r < escala * 0.09 || rnd() < 0.35) continue;
    for (let i = 0; i < 4; i++) {
      const a = Math.PI * (0.05 + 0.9 * rnd());
      gomos.push({
        x: g.x + Math.cos(a) * g.r * 0.85,
        y: g.y + Math.sin(a) * g.r * 0.85,
        z: g.z + (rnd() - 0.3) * g.r * 0.6,
        r: g.r * (0.28 + 0.25 * rnd()),
      });
    }
  }
  const x0 = Math.floor((az - largura * 0.8) * PX);
  const x1 = Math.ceil((az + largura * 0.8) * PX);
  const w = x1 - x0 + 1;
  const z = new Float32Array(w * H).fill(-9);
  const nx = new Float32Array(w * H);
  const ny = new Float32Array(w * H);
  const nz = new Float32Array(w * H);
  const cov = new Float32Array(w * H);
  for (const g of gomos) {
    const cx = g.x * PX - x0;
    const cy = H - g.y * PX;
    const r = g.r * PX;
    for (let y = Math.max(0, Math.floor(cy - r - 2)); y <= Math.min(H - 1, Math.ceil(cy + r + 2)); y++)
      for (let x = Math.max(0, Math.floor(cx - r - 2)); x <= Math.min(w - 1, Math.ceil(cx + r + 2)); x++) {
        // Contorno levemente tremido, como pincel.
        const tremor = 1 + (fbm(x + x0, y, 16) - 0.5) * 0.28;
        const dx = (x - cx) / (r * tremor);
        const dy = (y - cy) / (r * tremor);
        const d2 = dx * dx + dy * dy;
        const k = y * w + x;
        cov[k] = Math.max(cov[k], smooth(1 + 1.6 / r, 1 - 1.6 / r, Math.sqrt(d2)));
        if (d2 >= 1) continue;
        const h = Math.sqrt(1 - d2);
        const zz = g.z + h * g.r;
        if (zz <= z[k]) continue;
        z[k] = zz;
        nx[k] = dx;
        ny[k] = -dy;
        nz[k] = h;
      }
  }
  // Luz do alto à esquerda, com sombra de um gomo no outro e barriga escura.
  const L = [-0.42, 0.78, 0.46];
  const t = new Float32Array(w * H);
  for (let y = 0; y < H; y++)
    for (let x = 0; x < w; x++) {
      const k = y * w + x;
      if (z[k] < -8) continue;
      const lam = nx[k] * L[0] + ny[k] * L[1] + nz[k] * L[2];
      let sombra = 0;
      for (const s of [0.05, 0.11, 0.2]) {
        const sx = Math.round(x + L[0] * s * escala * PX * 2);
        const sy = Math.round(y - L[1] * s * escala * PX * 2);
        if (sx < 0 || sx >= w || sy < 0 || sy >= H) continue;
        sombra += smooth(0.01, 0.16, (z[sy * w + sx] - z[k]) / escala - s * 0.4);
      }
      const alto = (H - y) / PX - base;
      const subida = smooth(-0.05, 0.75, alto / altura);
      t[k] = 0.17 + lam * 0.46 - sombra * 0.17 + subida * 0.28;
    }
  // Amacia os gomos entre si (média onde há nuvem) e passa para a faixa.
  const raio = Math.max(1, Math.round(escala * PX * 0.014));
  for (let y = 0; y < H; y++)
    for (let x = 0; x < w; x++) {
      const k = y * w + x;
      if (cov[k] <= 0) continue;
      let acc = 0;
      let m = 0;
      for (let b = -raio; b <= raio; b++)
        for (let a = -raio; a <= raio; a++) {
          const q = (y + b) * w + x + a;
          if (y + b < 0 || y + b >= H || x + a < 0 || x + a >= w || z[q] < -8) continue;
          acc += t[q];
          m++;
        }
      const v = m ? acc / m : 0.8;
      // Base reta e esfiapada.
      const alto = (H - y) / PX - base + (fbm(x + x0, y, 64) - 0.5) * altura * 0.22;
      const a = cov[k] * smooth(-altura * 0.04, altura * 0.12, alto);
      const K = y * W + mod(x + x0, W);
      tone[K] = tone[K] * (1 - a) + v * a;
      far[K] = far[K] * (1 - a) + distancia * a;
      alpha[K] = alpha[K] + (1 - alpha[K]) * a;
    }
}

// Do fundo para a frente: bancos baixos e longe, depois os grandes e, por cima, umas soltas.
for (let i = 0; i < 26; i++)
  nuvem((i / 26 + rnd() * 0.03) * 2 * Math.PI, 0.005 + rnd() * 0.01, 0.35 + rnd() * 0.35, 0.05 + rnd() * 0.08, 0.85);
for (let i = 0; i < 15; i++)
  nuvem((i / 15 + rnd() * 0.05) * 2 * Math.PI, 0.01 + rnd() * 0.02, 0.4 + rnd() * 0.45, 0.07 + rnd() * 0.09, 0.45);
for (const [az, l, a] of [
  [0.5, 0.95, 0.26],
  [1.55, 0.6, 0.17],
  [2.55, 1.05, 0.3],
  [3.5, 0.5, 0.15],
  [4.25, 0.9, 0.24],
  [5.35, 0.75, 0.2],
])
  nuvem(az, 0.03, l, a, 0);
for (let i = 0; i < 12; i++)
  nuvem((i / 12 + rnd() * 0.06) * 2 * Math.PI, 0.3 + rnd() * 0.28, 0.14 + rnd() * 0.22, 0.03 + rnd() * 0.05, 0.1);

const buf = Buffer.alloc(W * H * 3);
for (let k = 0; k < W * H; k++) {
  buf[k * 3] = Math.round(Math.min(1, Math.max(0, tone[k])) * 255);
  buf[k * 3 + 1] = Math.round(Math.min(1, alpha[k]) * 255);
  buf[k * 3 + 2] = Math.round(Math.min(1, far[k] / Math.max(0.02, alpha[k])) * 255);
}
const i = await sharp(buf, { raw: { width: W, height: H, channels: 3 } })
  .webp({ lossless: true })
  .toFile(SAIDA);
console.log(`pintado-nuvens.webp: ${(i.size / 1024).toFixed(0)} KB (altura ${ELEV} rad)`);
