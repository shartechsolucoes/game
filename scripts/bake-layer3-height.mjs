// Gera o mapa de alturas da Camada 3 a partir do modelo original (962 mil triângulos):
// para cada ponto de uma grade, a altura da superfície mais alta (o que se vê de cima).
import { NodeIO } from '@gltf-transform/core';
import { writeFileSync } from 'node:fs';

const SRC = process.argv[2];
const OUT = process.argv[3];
const S = 90; // metros por unidade do modelo
const C = Number(process.argv[4] ?? 0.75); // tamanho da célula (m): menor = mais polígonos no terreno

const doc = await new NodeIO().read(SRC);
const prim = doc.getRoot().listMeshes()[0].listPrimitives()[0];
const pos = prim.getAttribute('POSITION').getArray();
const idx = prim.getIndices().getArray();

// limites em metros
let minX = 1e9,
  maxX = -1e9,
  minZ = 1e9,
  maxZ = -1e9,
  minY = 1e9,
  maxY = -1e9;
for (let i = 0; i < pos.length; i += 3) {
  minX = Math.min(minX, -pos[i] * S);
  maxX = Math.max(maxX, -pos[i] * S);
  minY = Math.min(minY, pos[i + 1] * S);
  maxY = Math.max(maxY, pos[i + 1] * S);
  minZ = Math.min(minZ, pos[i + 2] * S);
  maxZ = Math.max(maxZ, pos[i + 2] * S);
}
const cols = Math.floor((maxX - minX) / C) + 1;
const rows = Math.floor((maxZ - minZ) / C) + 1;
const h = new Float32Array(cols * rows).fill(-1e9);

for (let t = 0; t < idx.length; t += 3) {
  const a = idx[t] * 3,
    b = idx[t + 1] * 3,
    c = idx[t + 2] * 3;
  const ax = -pos[a] * S,
    ay = pos[a + 1] * S,
    az = pos[a + 2] * S;
  const bx = -pos[b] * S,
    by = pos[b + 1] * S,
    bz = pos[b + 2] * S;
  const cx = -pos[c] * S,
    cy = pos[c + 1] * S,
    cz = pos[c + 2] * S;
  const i0 = Math.max(0, Math.ceil((Math.min(ax, bx, cx) - minX) / C));
  const i1 = Math.min(cols - 1, Math.floor((Math.max(ax, bx, cx) - minX) / C));
  const j0 = Math.max(0, Math.ceil((Math.min(az, bz, cz) - minZ) / C));
  const j1 = Math.min(rows - 1, Math.floor((Math.max(az, bz, cz) - minZ) / C));
  if (i0 > i1 || j0 > j1) continue;
  const den = (bz - cz) * (ax - cx) + (cx - bx) * (az - cz);
  if (Math.abs(den) < 1e-12) continue;
  for (let j = j0; j <= j1; j++) {
    const pz = minZ + j * C;
    for (let i = i0; i <= i1; i++) {
      const px = minX + i * C;
      const l1 = ((bz - cz) * (px - cx) + (cx - bx) * (pz - cz)) / den;
      const l2 = ((cz - az) * (px - cx) + (ax - cx) * (pz - cz)) / den;
      const l3 = 1 - l1 - l2;
      if (l1 < -1e-4 || l2 < -1e-4 || l3 < -1e-4) continue;
      const y = l1 * ay + l2 * by + l3 * cy;
      if (y > h[j * cols + i]) h[j * cols + i] = y;
    }
  }
}

// buracos: média dos vizinhos já preenchidos, repetido
let holes = 0;
for (let k = 0; k < h.length; k++) if (h[k] < -1e8) holes++;
for (let pass = 0; pass < 80 && holes > 0; pass++) {
  const next = h.slice();
  for (let j = 0; j < rows; j++)
    for (let i = 0; i < cols; i++) {
      if (h[j * cols + i] > -1e8) continue;
      let s = 0,
        n = 0;
      for (let dj = -1; dj <= 1; dj++)
        for (let di = -1; di <= 1; di++) {
          const ii = i + di,
            jj = j + dj;
          if (ii < 0 || jj < 0 || ii >= cols || jj >= rows) continue;
          const v = h[jj * cols + ii];
          if (v > -1e8) {
            s += v;
            n++;
          }
        }
      if (n) {
        next[j * cols + i] = s / n;
      }
    }
  h.set(next);
  holes = 0;
  for (let k = 0; k < h.length; k++) if (h[k] < -1e8) holes++;
}
console.log({ cols, rows, minX, maxX, minZ, maxZ, minY, maxY, holes });

// região mais plana: menor variação de altura num disco de R células, longe das bordas
const R = Math.round(12 / C); // disco de 12 m
const EDGE = Math.round(6 / C);
let best = null;
for (let j = R + EDGE; j < rows - R - EDGE; j++)
  for (let i = R + EDGE; i < cols - R - EDGE; i++) {
    let lo = 1e9,
      hi = -1e9;
    for (let dj = -R; dj <= R; dj += 2)
      for (let di = -R; di <= R; di += 2) {
        if (di * di + dj * dj > R * R) continue;
        const v = h[(j + dj) * cols + (i + di)];
        lo = Math.min(lo, v);
        hi = Math.max(hi, v);
      }
    const score = hi - lo;
    if (!best || score < best.score) best = { score, i, j, y: h[j * cols + i] };
  }
console.log('região plana', best);

const spawnX = minX + best.i * C;
const spawnZ = minZ + best.j * C;
const spawnY = best.y;
// portal: ponto a ~8 m do spawn, na direção mais plana
let portal = null;
for (let k = 0; k < 24; k++) {
  const ang = (k / 24) * Math.PI * 2;
  const pi = Math.round(best.i + (Math.sin(ang) * 8) / C);
  const pj = Math.round(best.j + (Math.cos(ang) * 8) / C);
  let lo = 1e9,
    hi = -1e9;
  const W3 = Math.round(4.5 / C);
  for (let dj = -W3; dj <= W3; dj++)
    for (let di = -W3; di <= W3; di++) {
      const v = h[(pj + dj) * cols + (pi + di)];
      lo = Math.min(lo, v);
      hi = Math.max(hi, v);
    }
  const sc = hi - lo;
  if (!portal || sc < portal.sc) portal = { sc, x: minX + pi * C - spawnX, z: minZ + pj * C - spawnZ };
}
portal.yaw = Math.atan2(-portal.x, -portal.z); // aponta do portal para o spawn
console.log('portal', portal);

const data = Array.from(h, (v) => Math.round((v - spawnY) * 100)); // cm, relativo ao spawn
const out = {
  cell: C,
  cols,
  rows,
  minX: minX - spawnX,
  minZ: minZ - spawnZ,
  scale: S,
  offset: [-spawnX, -spawnY, -spawnZ],
  portal: { x: +portal.x.toFixed(2), z: +portal.z.toFixed(2), yaw: +portal.yaw.toFixed(3) },
  data,
};
writeFileSync(OUT, JSON.stringify(out));
let lo = 1e9,
  hi = -1e9;
for (const v of data) {
  lo = Math.min(lo, v);
  hi = Math.max(hi, v);
}
console.log('alturas (m):', lo / 100, hi / 100, 'arquivo', OUT);
