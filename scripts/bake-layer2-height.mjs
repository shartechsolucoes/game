// Gera o mapa de alturas da Camada 2 (Ilhas Suspensas) a partir do modelo original: para cada ponto da grade,
// a superfície mais alta e o tipo dela (grama, rocha, água, madeira). Onde não há superfície é vazio.
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import sharp from 'sharp';
import { writeFileSync } from 'node:fs';

const SRC = process.argv[2];
const OUT = process.argv[3];
const S = 90; // metros por unidade do modelo
const C = Number(process.argv[4] ?? 0.75); // tamanho da célula (m)
const STEP_UP = C * 1.1; // subida possível andando entre células (MAX_WALK_SLOPE)
const JUMP_UP = STEP_UP + 0.8; // com pulo

const doc = await new NodeIO().registerExtensions(ALL_EXTENSIONS).read(SRC);
const prim = doc.getRoot().listMeshes()[0].listPrimitives()[0];
const pos = prim.getAttribute('POSITION').getArray();
const uv = prim.getAttribute('TEXCOORD_0').getArray();
const idx = prim.getIndices().getArray();
const png = prim.getMaterial().getBaseColorTexture().getImage();
const { data: tex, info } = await sharp(png).removeAlpha().raw().toBuffer({ resolveWithObject: true });

/** Classifica a cor da textura: g grama, r rocha, w água, b madeira. */
function classify(u, v) {
  const x = Math.min(info.width - 1, Math.max(0, Math.floor(u * info.width)));
  const y = Math.min(info.height - 1, Math.max(0, Math.floor(v * info.height)));
  const k = (y * info.width + x) * 3;
  const r = tex[k],
    g = tex[k + 1],
    b = tex[k + 2];
  if (b > r * 1.25 && b > g * 1.02) return 'w';
  if (g > r * 1.08 && g > b * 1.2) return 'g';
  if (r > g * 1.12 && r > b * 1.2) return 'b';
  return 'r';
}

let minX = 1e9,
  maxX = -1e9,
  minZ = 1e9,
  maxZ = -1e9;
for (let i = 0; i < pos.length; i += 3) {
  minX = Math.min(minX, -pos[i] * S);
  maxX = Math.max(maxX, -pos[i] * S);
  minZ = Math.min(minZ, pos[i + 2] * S);
  maxZ = Math.max(maxZ, pos[i + 2] * S);
}
const cols = Math.floor((maxX - minX) / C) + 1;
const rows = Math.floor((maxZ - minZ) / C) + 1;
const n = cols * rows;
const EMPTY = -1e9;
let h = new Float32Array(n).fill(EMPTY);
const kind = new Array(n).fill('.');

for (let t = 0; t < idx.length; t += 3) {
  const ia = idx[t],
    ib = idx[t + 1],
    ic = idx[t + 2];
  const a = ia * 3,
    b = ib * 3,
    c = ic * 3;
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
      const k = j * cols + i;
      if (y > h[k]) {
        h[k] = y;
        kind[k] = classify(
          l1 * uv[ia * 2] + l2 * uv[ib * 2] + l3 * uv[ic * 2],
          l1 * uv[ia * 2 + 1] + l2 * uv[ib * 2 + 1] + l3 * uv[ic * 2 + 1],
        );
      }
    }
  }
}

const forNeighbors = (i, j, fn) => {
  for (let dj = -1; dj <= 1; dj++)
    for (let di = -1; di <= 1; di++) {
      const ii = i + di,
        jj = j + dj;
      if ((di || dj) && ii >= 0 && jj >= 0 && ii < cols && jj < rows) fn(jj * cols + ii);
    }
};

// Fecha furinhos da amostragem; vãos grandes continuam vazios.
for (let pass = 0; pass < 3; pass++) {
  const next = h.slice();
  for (let j = 0; j < rows; j++)
    for (let i = 0; i < cols; i++) {
      const k = j * cols + i;
      if (h[k] !== EMPTY) continue;
      let s = 0,
        c = 0,
        near = '.';
      forNeighbors(i, j, (q) => {
        if (h[q] !== EMPTY) {
          s += h[q];
          c++;
          near = kind[q];
        }
      });
      if (c >= 5) {
        next[k] = s / c;
        kind[k] = near;
      }
    }
  h = next;
}

// Mediana: tira os picos de folhas e detalhes finos que travariam o caminho.
for (let pass = 0; pass < 2; pass++) {
  const next = h.slice();
  for (let j = 0; j < rows; j++)
    for (let i = 0; i < cols; i++) {
      const k = j * cols + i;
      if (h[k] === EMPTY) continue;
      const v = [h[k]];
      forNeighbors(i, j, (q) => {
        if (h[q] !== EMPTY) v.push(h[q]);
      });
      v.sort((a, b) => a - b);
      next[k] = v[v.length >> 1];
    }
  h = next;
}

// Maior região conectada andando nos dois sentidos: é nela que ficam o nascimento e os portais.
const comp = new Int32Array(n).fill(-1);
let main = { id: -1, size: 0 };
for (let s = 0; s < n; s++) {
  if (h[s] === EMPTY || comp[s] >= 0) continue;
  const stack = [s];
  let size = 0;
  comp[s] = s;
  while (stack.length) {
    const k = stack.pop();
    size++;
    forNeighbors(k % cols, Math.floor(k / cols), (q) => {
      if (h[q] !== EMPTY && comp[q] < 0 && Math.abs(h[q] - h[k]) <= STEP_UP) {
        comp[q] = s;
        stack.push(q);
      }
    });
  }
  if (size > main.size) main = { id: s, size };
}
const solid = h.reduce((a, v) => a + (v !== EMPTY ? 1 : 0), 0);
console.log({ cols, rows, solid, main: main.size });

/** Variação de altura num disco; Infinity se o disco sai da região principal. */
function discSpread(ci, cj, r) {
  let lo = 1e9,
    hi = -1e9;
  for (let dj = -r; dj <= r; dj++)
    for (let di = -r; di <= r; di++) {
      if (di * di + dj * dj > r * r) continue;
      const i = ci + di,
        j = cj + dj;
      if (i < 0 || j < 0 || i >= cols || j >= rows) return Infinity;
      const k = j * cols + i;
      if (comp[k] !== main.id) return Infinity;
      lo = Math.min(lo, h[k]);
      hi = Math.max(hi, h[k]);
    }
  return hi - lo;
}

const R = Math.round(7 / C);
let best = null;
for (let j = 0; j < rows; j += 2)
  for (let i = 0; i < cols; i += 2) {
    if (comp[j * cols + i] !== main.id) continue;
    const score = discSpread(i, j, R);
    if (score < Infinity && (!best || score < best.score)) best = { score, i, j, y: h[j * cols + i] };
  }
console.log('nascimento', best);

// Portais: um perto do nascimento (volta à Camada 1) e outro longe, a caminho da Camada 3.
const W = Math.round(3.5 / C);
function findPortal(dMin, dMax) {
  let p = null;
  for (let j = 0; j < rows; j += 2)
    for (let i = 0; i < cols; i += 2) {
      const d = Math.hypot(i - best.i, j - best.j) * C;
      if (d < dMin || d > dMax || comp[j * cols + i] !== main.id) continue;
      const sc = discSpread(i, j, W);
      if (sc < Infinity && (!p || sc < p.sc)) p = { sc, i, j };
    }
  const x = (p.i - best.i) * C;
  const z = (p.j - best.j) * C;
  return { x: +x.toFixed(2), z: +z.toFixed(2), yaw: +Math.atan2(-x, -z).toFixed(3), flat: p.sc };
}
const portalBack = findPortal(10, 16);
const portalNext = findPortal(55, 140);
console.log('portais', portalBack, portalNext);

// Quanto se alcança a partir do nascimento e de quanto dá para voltar (poços sem saída prenderiam o jogador).
const start = best.j * cols + best.i;
const walk = (edge) => {
  const seen = new Uint8Array(n);
  seen[start] = 1;
  const st = [start];
  while (st.length) {
    const k = st.pop();
    forNeighbors(k % cols, Math.floor(k / cols), (q) => {
      if (h[q] !== EMPTY && !seen[q] && edge(k, q)) {
        seen[q] = 1;
        st.push(q);
      }
    });
  }
  return seen;
};
const forward = walk((a, b) => h[b] - h[a] <= JUMP_UP); // descer é livre
const back = walk((a, b) => h[a] - h[b] <= JUMP_UP); // caminho inverso
let reach = 0,
  traps = 0;
const surface = kind.map((c, k) => (h[k] === EMPTY ? '.' : c));
for (let k = 0; k < n; k++) {
  if (!forward[k]) continue;
  reach++;
  if (!back[k]) {
    traps++;
    surface[k] = surface[k].toUpperCase();
  } // maiúscula: visível, mas o jogador não entra
}
console.log({ reach, traps });
const counts = {};
for (const c of surface) counts[c] = (counts[c] ?? 0) + 1;
console.log(counts);

// Vazio herda a altura do vizinho, para a física nunca interpolar contra um valor absurdo.
const filled = h.slice();
for (let more = true; more;) {
  more = false;
  const next = filled.slice();
  for (let j = 0; j < rows; j++)
    for (let i = 0; i < cols; i++) {
      const k = j * cols + i;
      if (filled[k] !== EMPTY) continue;
      forNeighbors(i, j, (q) => {
        if (filled[q] !== EMPTY) next[k] = filled[q];
      });
      more = true;
    }
  filled.set(next);
}

const spawnX = minX + best.i * C,
  spawnZ = minZ + best.j * C,
  spawnY = best.y;
writeFileSync(
  OUT,
  JSON.stringify({
    cell: C,
    cols,
    rows,
    minX: minX - spawnX,
    minZ: minZ - spawnZ,
    scale: S,
    offset: [-spawnX, -spawnY, -spawnZ],
    portalBack,
    portalNext,
    surface: surface.join(''),
    data: Array.from(filled, (v) => Math.round((v - spawnY) * 100)),
  }),
);
let lo = 1e9,
  hi = -1e9;
for (let k = 0; k < n; k++)
  if (h[k] !== EMPTY) {
    lo = Math.min(lo, h[k] - spawnY);
    hi = Math.max(hi, h[k] - spawnY);
  }
console.log('alturas (m):', lo, hi);
