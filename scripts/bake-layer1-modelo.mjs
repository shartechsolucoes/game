// Tira do modelo Meshy da ilha (só referência, não é carregado no jogo) o relevo e a cor vistos de cima, para o
// gerar-camada1.mjs montar a Camada 1:
//   assets-src/mapa/relevo-camada1.png   altura da superfície mais alta em cada ponto (16 bits em R = byte alto e G = byte
//                                        baixo, sem perda; 0 = vazio/mar)
//   assets-src/mapa/cor-camada1.webp     cor da textura nesse ponto (o mar fica transparente)
//   assets-src/mapa/relevo-camada1.json  caixa do modelo (unidades) e como ler as alturas
// Norte da imagem do usuário = -z do modelo: as duas imagens já saem com o norte para cima (linha 0 = menor z).
//
// Uso: node --max-old-space-size=8192 scripts/bake-layer1-modelo.mjs <modelo.glb> [colunas=2000]

import { NodeIO } from '@gltf-transform/core';
import sharp from 'sharp';
import { writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const RAIZ = join(dirname(fileURLToPath(import.meta.url)), '..');
const PASTA = join(RAIZ, 'assets-src', 'mapa');
const SRC = process.argv[2];
const N = Number(process.argv[3] ?? 2000);
if (!SRC) throw new Error('Informe o GLB do modelo da ilha.');
/** Faixa de alturas (unidades do modelo) gravada no PNG de 16 bits. */
const Y0 = -0.13;
const Y1 = 0.13;

const doc = await new NodeIO().read(SRC);
const prim = doc.getRoot().listMeshes()[0].listPrimitives()[0];
const tex = prim.getMaterial().getBaseColorTexture();
const { data: img, info } = await sharp(Buffer.from(tex.getImage())).raw().toBuffer({ resolveWithObject: true });
const pos = prim.getAttribute('POSITION').getArray();
const uv = prim.getAttribute('TEXCOORD_0').getArray();
const idx = prim.getIndices().getArray();
let minX = 1e9;
let maxX = -1e9;
let minZ = 1e9;
let maxZ = -1e9;
for (let i = 0; i < pos.length; i += 3) {
  minX = Math.min(minX, pos[i]);
  maxX = Math.max(maxX, pos[i]);
  minZ = Math.min(minZ, pos[i + 2]);
  maxZ = Math.max(maxZ, pos[i + 2]);
}
const C = (maxX - minX) / (N - 1);
const cols = N;
const rows = Math.floor((maxZ - minZ) / C) + 1;
const h = new Float32Array(cols * rows).fill(-1e9);
const u = new Float32Array(cols * rows);
const v = new Float32Array(cols * rows);
// Linha j da grade = z crescente = do norte para o sul da imagem do usuário.
for (let t = 0; t < idx.length; t += 3) {
  const A = idx[t];
  const B = idx[t + 1];
  const D = idx[t + 2];
  const ax = pos[A * 3];
  const ay = pos[A * 3 + 1];
  const az = pos[A * 3 + 2];
  const bx = pos[B * 3];
  const by = pos[B * 3 + 1];
  const bz = pos[B * 3 + 2];
  const cx = pos[D * 3];
  const cy = pos[D * 3 + 1];
  const cz = pos[D * 3 + 2];
  const i0 = Math.max(0, Math.ceil((Math.min(ax, bx, cx) - minX) / C));
  const i1 = Math.min(cols - 1, Math.floor((Math.max(ax, bx, cx) - minX) / C));
  const j0 = Math.max(0, Math.ceil((Math.min(az, bz, cz) - minZ) / C));
  const j1 = Math.min(rows - 1, Math.floor((Math.max(az, bz, cz) - minZ) / C));
  if (i0 > i1 || j0 > j1) continue;
  const den = (bz - cz) * (ax - cx) + (cx - bx) * (az - cz);
  if (Math.abs(den) < 1e-14) continue;
  for (let j = j0; j <= j1; j++) {
    const pz = minZ + j * C;
    for (let i = i0; i <= i1; i++) {
      const px = minX + i * C;
      const l1 = ((bz - cz) * (px - cx) + (cx - bx) * (pz - cz)) / den;
      const l2 = ((cz - az) * (px - cx) + (ax - cx) * (pz - cz)) / den;
      const l3 = 1 - l1 - l2;
      if (l1 < -1e-4 || l2 < -1e-4 || l3 < -1e-4) continue;
      const y = l1 * ay + l2 * by + l3 * cy;
      const k = j * cols + i;
      if (y <= h[k]) continue;
      h[k] = y;
      u[k] = l1 * uv[A * 2] + l2 * uv[B * 2] + l3 * uv[D * 2];
      v[k] = l1 * uv[A * 2 + 1] + l2 * uv[B * 2 + 1] + l3 * uv[D * 2 + 1];
    }
  }
}

const alt = new Uint16Array(cols * rows);
const cor = Buffer.alloc(cols * rows * 4);
for (let k = 0; k < cols * rows; k++) {
  if (h[k] < -1e8) continue;
  alt[k] = 1 + Math.round(((Math.min(Y1, Math.max(Y0, h[k])) - Y0) / (Y1 - Y0)) * 65000);
  const tx = Math.min(info.width - 1, Math.max(0, Math.floor((u[k] - Math.floor(u[k])) * info.width)));
  const ty = Math.min(info.height - 1, Math.max(0, Math.floor((v[k] - Math.floor(v[k])) * info.height)));
  const p = (ty * info.width + tx) * info.channels;
  cor[k * 4] = img[p];
  cor[k * 4 + 1] = img[p + 1];
  cor[k * 4 + 2] = img[p + 2];
  cor[k * 4 + 3] = 255;
}
const rg = Buffer.alloc(alt.length * 3);
for (let k = 0; k < alt.length; k++) {
  rg[k * 3] = alt[k] >> 8;
  rg[k * 3 + 1] = alt[k] & 255;
}
await sharp(rg, { raw: { width: cols, height: rows, channels: 3 } })
  .png({ compressionLevel: 9 })
  .toFile(join(PASTA, 'relevo-camada1.png'));
await sharp(cor, { raw: { width: cols, height: rows, channels: 4 } })
  .webp({ quality: 92, alphaQuality: 100 })
  .toFile(join(PASTA, 'cor-camada1.webp'));
await writeFile(
  join(PASTA, 'relevo-camada1.json'),
  JSON.stringify(
    {
      origem: SRC.split(/[\\/]/).pop(),
      cols,
      rows,
      cell: C,
      minX,
      minZ,
      y0: Y0,
      y1: Y1,
      nota: 'linha 0 = menor z do modelo = norte; v = R * 256 + G; altura = y0 + (v - 1) / 65000 * (y1 - y0), v = 0 é vazio',
    },
    null,
    1,
  ) + '\n',
);
console.log(`Relevo ${cols} x ${rows} (célula ${C.toFixed(5)} un.) em ${PASTA}.`);
