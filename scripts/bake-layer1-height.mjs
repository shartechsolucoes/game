// Gera o mapa de alturas da Camada 1 (mundo.glb) para a física: a altura do chão em cada ponto de uma grade.
//
// O chão é a superfície de cima do próprio modelo: em cada célula, a superfície mais alta que olha para cima.
// Assim o jogador nunca fica abaixo do que se vê. Copas e pedras entram como obstáculos (as bordas altas são
// íngremes demais para subir, ver MAX_WALK_SLOPE). Buracos na grade são preenchidos com a média dos vizinhos.
//
// Importante: rode sobre o mesmo GLB que o cliente carrega (packages/client/public/assets/camada1/models/mundo.glb),
// porque a simplificação muda a superfície. Senão o chão e o visual saem diferentes.
//
// Uso: node scripts/bake-layer1-height.mjs <mundo.glb> <saída.json> [tamanho_da_célula_m] [metros_por_unidade]
// Atual: célula 0,75 e 900 m por unidade (o mapa ficou 1,5x maior; ver packages/server/scripts/escalar-camada1.mjs).
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { writeFileSync } from 'node:fs';

const SRC = process.argv[2];
const OUT = process.argv[3];
const S = Number(process.argv[5] ?? 900); // metros por unidade do modelo (era 600; 1,5x maior a pedido do usuário)
const C = Number(process.argv[4] ?? 0.75); // tamanho da célula (m)
// Componente Y mínima da normal para contar a face: 0 = qualquer face que não seja teto/beirada voltada para baixo.
// Com 0,7 as encostas íngremes e as copas ficavam de fora, e o chão da física ficava abaixo do que se vê.
const MIN_UP = 0;
const EMPTY = -1e9;

const doc = await new NodeIO().registerExtensions(ALL_EXTENSIONS).read(SRC);
const prim = doc.getRoot().listMeshes()[0].listPrimitives()[0];
const pos = prim.getAttribute('POSITION').getArray();
const idx = prim.getIndices().getArray();
const nrm = prim.getAttribute('NORMAL').getArray(); // normais do modelo: Y não muda com o espelhamento de X

// Espelha X (como na Camada 3): o mundo do jogo tem X invertido em relação ao modelo.
const vx = (i) => -pos[i] * S;
const vy = (i) => pos[i + 1] * S;
const vz = (i) => pos[i + 2] * S;

let minX = 1e9,
  maxX = -1e9,
  minZ = 1e9,
  maxZ = -1e9;
for (let i = 0; i < pos.length; i += 3) {
  minX = Math.min(minX, vx(i));
  maxX = Math.max(maxX, vx(i));
  minZ = Math.min(minZ, vz(i));
  maxZ = Math.max(maxZ, vz(i));
}
const cols = Math.floor((maxX - minX) / C) + 1;
const rows = Math.floor((maxZ - minZ) / C) + 1;
const h = new Float32Array(cols * rows).fill(EMPTY);

for (let t = 0; t < idx.length; t += 3) {
  const a = idx[t] * 3,
    b = idx[t + 1] * 3,
    c = idx[t + 2] * 3;
  const ax = vx(a),
    ay = vy(a),
    az = vz(a);
  const bx = vx(b),
    by = vy(b),
    bz = vz(b);
  const cx = vx(c),
    cy = vy(c),
    cz = vz(c);
  // Só superfícies que olham para cima; a parte de baixo do relevo fica de fora.
  const up = (nrm[a + 1] + nrm[b + 1] + nrm[c + 1]) / 3;
  if (up < MIN_UP) continue;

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

// Buracos (sem superfície de cima): média dos vizinhos já preenchidos, repetido até fechar.
const isEmpty = (v) => v <= EMPTY / 2;
let holes = h.reduce((n, v) => n + (isEmpty(v) ? 1 : 0), 0);
for (let pass = 0; pass < 200 && holes > 0; pass++) {
  const next = h.slice();
  for (let j = 0; j < rows; j++)
    for (let i = 0; i < cols; i++) {
      if (!isEmpty(h[j * cols + i])) continue;
      let s = 0,
        n = 0;
      for (let dj = -1; dj <= 1; dj++)
        for (let di = -1; di <= 1; di++) {
          const ii = i + di,
            jj = j + dj;
          if (ii < 0 || jj < 0 || ii >= cols || jj >= rows) continue;
          const v = h[jj * cols + ii];
          if (!isEmpty(v)) {
            s += v;
            n++;
          }
        }
      if (n) next[j * cols + i] = s / n;
    }
  h.set(next);
  holes = h.reduce((n, v) => n + (isEmpty(v) ? 1 : 0), 0);
}
console.log({ cols, rows, minX, maxX, minZ, maxZ, holes });

// Células que continuam sem superfície (fora da pegada do modelo, longe de qualquer chão): recebem a menor altura
// válida. Ficam como água/borda, bloqueadas, e não entram com -1e9 no arquivo.
let validMin = Infinity;
for (const v of h) if (!isEmpty(v) && v < validMin) validMin = v;
let leftover = 0;
for (let k = 0; k < h.length; k++)
  if (isEmpty(h[k])) {
    h[k] = validMin;
    leftover++;
  }
console.log('células sem chão preenchidas com a menor altura:', leftover);

// Nível do mar: a altura média das bordas do mapa. A costa acompanha a borda e o miolo continua terra.
// (Fixo em metros não serve: a altura relativa cresce com a escala do mapa.)
const edgeHeights = [];
for (let i = 0; i < cols; i++) edgeHeights.push(h[i], h[(rows - 1) * cols + i]);
for (let j = 0; j < rows; j++) edgeHeights.push(h[j * cols], h[j * cols + cols - 1]);
edgeHeights.sort((a, b) => a - b);
const seaAbs = edgeHeights[edgeHeights.length >> 1];

// Região mais plana (disco de 12 m, longe da borda): o nascimento fica ali.
const R = Math.round(12 / C);
const EDGE = Math.round(6 / C);
let best = null;
for (let j = R + EDGE; j < rows - R - EDGE; j++)
  for (let i = R + EDGE; i < cols - R - EDGE; i++) {
    if (h[j * cols + i] < seaAbs + 1.5) continue; // o nascimento fica pelo menos 1,5 m acima do mar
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
// Nascimento no centro do mapa (pedido do usuário). O terreno ali é o que está na grade; a região plana
// acima fica só como referência.
console.log('região plana (referência)', best);
best = {
  score: 0,
  i: Math.round((cols - 1) / 2),
  j: Math.round((rows - 1) / 2),
  y: h[Math.round((rows - 1) / 2) * cols + Math.round((cols - 1) / 2)],
};
console.log('nascimento no centro', best);

const spawnX = minX + best.i * C;
const spawnZ = minZ + best.j * C;
const spawnY = best.y;
// Portal: ponto a ~8 m do nascimento, na direção mais plana; olha de volta para o nascimento.
let portal = null;
for (let k = 0; k < 24; k++) {
  const ang = (k / 24) * Math.PI * 2;
  const pi = Math.round(best.i + (Math.sin(ang) * 8) / C);
  const pj = Math.round(best.j + (Math.cos(ang) * 8) / C);
  let lo = 1e9,
    hi = -1e9;
  const W = Math.round(4.5 / C);
  for (let dj = -W; dj <= W; dj++)
    for (let di = -W; di <= W; di++) {
      const v = h[(pj + dj) * cols + (pi + di)];
      lo = Math.min(lo, v);
      hi = Math.max(hi, v);
    }
  const sc = hi - lo;
  if (!portal || sc < portal.sc) portal = { sc, x: minX + pi * C - spawnX, z: minZ + pj * C - spawnZ };
}
portal.yaw = Math.atan2(-portal.x, -portal.z);
console.log('portal', portal);

const data = Array.from(h, (v) => Math.round((v - spawnY) * 100)); // cm, relativo ao nascimento
const out = {
  cell: C,
  cols,
  rows,
  minX: minX - spawnX,
  minZ: minZ - spawnZ,
  scale: S,
  seaLevel: +(seaAbs - spawnY).toFixed(2), // m, relativo ao nascimento (o nascimento fica acima do mar)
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
