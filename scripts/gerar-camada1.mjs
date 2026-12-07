// Gera o mapa de alturas e os biomas da Camada 1 a partir do modelo Meshy da ilha (o usuário pediu o modelo como
// referência do mapa). O modelo não entra no jogo: scripts/bake-layer1-modelo.mjs tira dele o relevo e a cor vistos de
// cima (assets-src/mapa/relevo-camada1.png, cor-camada1.webp, relevo-camada1.json), e este script monta o mapa:
//
// - O modelo é uma maquete com base: a costa e os rios descem até a base (BASE). A base vira o nível do mar; o vazio em
//   volta é mar. Os vales que descem até a base e se ligam ao mar viram água rasa no nível do mar (rios e lagos);
//   baixada fechada vira chão seco (vale fechado o jogo enche até a borda e a lâmina se espalha pelo campo).
// - Alturas: até D1 acima da base (paredão da costa, barranco dos rios) o relevo é achatado para 0,5–8 m; acima disso
//   vale ESCALA × V (picos ~130 m).
// - Peças soltas azuladas (o redemoinho e os rabiscos de onda) e pedacinhos viram mar. Buracos dentro da terra (as
//   crateras) enchem até a beira mais baixa.
// - A lava (cor laranja do modelo, e o fundo das crateras) fica plana e vai numa máscara de 4 m (`lava` em
//   layer1-biomes.json, lida por lavaAt em shared/biomes.ts), que o shader do terreno pinta e acende.
// - Biomas pela cor do modelo: neve, deserto (e o cânion de arenito), vulcão, floresta e campo.
// - O nascimento (0, 0) é o ponto mais plano perto da ruína do vale do cânion; o nível do mar é relativo a ele.
//
// Depois rode: npx tsx scripts/pintar-mapa-camada1.ts (minimapa = a cor do modelo).
// Grava packages/shared/src/layer1-height.json (backup do anterior em packages/server/backups/) e
// packages/shared/src/layer1-biomes.json. O gerador pela imagem (antes do modelo) está em packages/server/backups/.
//
// Uso: node scripts/gerar-camada1.mjs
//      node scripts/gerar-camada1.mjs --previa <saida.png>   (só desenha uma prévia, sem gravar nada)

import sharp from 'sharp';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gravarAlturas } from './layer1-dados.mjs';
import { aplainarAreas } from './areas-planas-camada1.mjs';
import { removerMesasLava } from './remover-mesas-lava-camada1.mjs';
import { trocarBiomas } from './biomas-areas-camada1.mjs';

const RAIZ = join(dirname(fileURLToPath(import.meta.url)), '..');
const ARQ = join(RAIZ, 'packages', 'shared', 'src', 'layer1-height.json');
const BIOMAS = join(RAIZ, 'packages', 'shared', 'src', 'layer1-biomes.json');
const MAPA = join(RAIZ, 'assets-src', 'mapa');
/** Só os dados do bake original (escala do modelo antigo, portal) saem daqui. */
const MONTANHA = join(MAPA, 'montanha-camada1.json');
const PREVIA = process.argv[2] === '--previa' ? process.argv[3] : null;

/** Célula (m) do mapa de alturas. */
const C = 0.75;
/** Metros por unidade do modelo (a ilha fica com ~1,5 × 1,4 km). */
const ESCALA = 800;
/** Altura (unidades) da base do modelo = nível do mar, e até onde (acima dela) o chão é água. */
const BASE = -0.1195;
const D0 = 0.006;
/** Até onde (acima da base) a água pintada de cinza no modelo conta como rio ou lago. */
const AGUA_D = 0.035;
/** Até D1 acima da base o relevo vai de 0,5 a 8 m; acima, ESCALA × V. */
const D1 = 0.045;
const V = 0.75;
/** Mar em volta da ilha no mundo (m). */
const MARGEM = 120;
/** Onde procurar o nascimento (fração da caixa do modelo: a ruína do vale do cânion) e o raio (m) da busca. */
const NASC_BUSCA = { u: 0.575, v: 0.59, raio: 90 };
const NASC_RAIO = 30;

// ---------------------------------------------------------------------------------------------------------------------

const smooth = (a, b, x) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};
const meta = JSON.parse(await readFile(join(MAPA, 'relevo-camada1.json'), 'utf8'));
const MC = meta.cols;
const MR = meta.rows;
const MN = MC * MR;
const mcell = meta.cell * ESCALA; // m por célula do modelo
const { data: rg, info: rgInfo } = await sharp(join(MAPA, 'relevo-camada1.png'))
  .raw()
  .toBuffer({ resolveWithObject: true });
const alt16 = new Uint16Array(MN);
for (let k = 0; k < MN; k++) alt16[k] = rg[k * rgInfo.channels] * 256 + rg[k * rgInfo.channels + 1];
const { data: cor } = await sharp(join(MAPA, 'cor-camada1.webp'))
  .ensureAlpha()
  .raw()
  .toBuffer({ resolveWithObject: true });
const d = new Float32Array(MN); // unidades acima da base; NaN = vazio
for (let k = 0; k < MN; k++) d[k] = alt16[k] ? meta.y0 + ((alt16[k] - 1) / 65000) * (meta.y1 - meta.y0) - BASE : NaN;
const viz = (k) => {
  const i = k % MC;
  return [i > 0 ? k - 1 : -1, i < MC - 1 ? k + 1 : -1, k - MC, k + MC < MN ? k + MC : -1];
};

/** Componentes ligados (vizinhança 4) das células `dentro`. */
function components(dentro) {
  const label = new Int32Array(MN).fill(-1);
  const sizes = [];
  const stack = [];
  for (let s = 0; s < MN; s++) {
    if (!dentro[s] || label[s] >= 0) continue;
    const id = sizes.length;
    let n = 0;
    label[s] = id;
    stack.push(s);
    while (stack.length) {
      const k = stack.pop();
      n++;
      for (const q of viz(k)) {
        if (q < 0 || !dentro[q] || label[q] >= 0) continue;
        label[q] = id;
        stack.push(q);
      }
    }
    sizes.push(n);
  }
  return { label, sizes };
}
/** Distância (células) até a célula mais próxima com `alvo` (chanfro). */
function distanceTo(alvo) {
  const r = new Float32Array(MN).fill(1e9);
  for (let k = 0; k < MN; k++) if (alvo[k]) r[k] = 0;
  const pass = (k, q, w) => {
    if (r[q] + w < r[k]) r[k] = r[q] + w;
  };
  for (let j = 0; j < MR; j++)
    for (let i = 0; i < MC; i++) {
      const k = j * MC + i;
      if (i > 0) pass(k, k - 1, 1);
      if (j > 0) {
        pass(k, k - MC, 1);
        if (i > 0) pass(k, k - MC - 1, Math.SQRT2);
        if (i < MC - 1) pass(k, k - MC + 1, Math.SQRT2);
      }
    }
  for (let j = MR - 1; j >= 0; j--)
    for (let i = MC - 1; i >= 0; i--) {
      const k = j * MC + i;
      if (i < MC - 1) pass(k, k + 1, 1);
      if (j < MR - 1) {
        pass(k, k + MC, 1);
        if (i < MC - 1) pass(k, k + MC + 1, Math.SQRT2);
        if (i > 0) pass(k, k + MC - 1, Math.SQRT2);
      }
    }
  return r;
}
const rgb = (k) => [cor[k * 4], cor[k * 4 + 1], cor[k * 4 + 2]];

// --- Terra e mar --------------------------------------------------------------------------------------------------------
// Peças soltas azuladas (redemoinho, ondas) e pedacinhos: mar.
{
  const terra = Uint8Array.from(d, (v) => (Number.isNaN(v) ? 0 : 1));
  const comp = components(terra);
  const azul = new Float32Array(comp.sizes.length);
  for (let k = 0; k < MN; k++) {
    if (comp.label[k] < 0) continue;
    const [r, g, b] = rgb(k);
    if (b > r + 30 || Math.min(r, g, b) > 200) azul[comp.label[k]]++;
  }
  for (let k = 0; k < MN; k++) {
    const l = comp.label[k];
    if (l >= 0 && (comp.sizes[l] < 60 || azul[l] / comp.sizes[l] > 0.5)) d[k] = NaN;
  }
}
// Mar = vazio ligado à borda; vazio fechado (crateras, frestas) enche até a beira mais baixa.
const vComp = components(Uint8Array.from(d, (v) => (Number.isNaN(v) ? 1 : 0)));
const borda = new Set();
for (let i = 0; i < MC; i++) borda.add(vComp.label[i]).add(vComp.label[(MR - 1) * MC + i]);
for (let j = 0; j < MR; j++) borda.add(vComp.label[j * MC]).add(vComp.label[j * MC + MC - 1]);
const sea = Uint8Array.from(vComp.label, (l) => (l >= 0 && borda.has(l) ? 1 : 0));
// Furinhos da rasterização também enchem, mas só buraco grande conta como cratera.
const fechado = Uint8Array.from(vComp.label, (l, k) => (l >= 0 && !sea[k] ? 1 : 0));
const cratera = Uint8Array.from(vComp.label, (l, k) => (fechado[k] && vComp.sizes[l] >= 30 ? 1 : 0));
for (let pass = 0, falta = 1; falta && pass < 600; pass++) {
  falta = 0;
  const novo = [];
  for (let k = 0; k < MN; k++) {
    if (!fechado[k] || !Number.isNaN(d[k])) continue;
    let lo = Infinity;
    for (const q of viz(k)) if (q >= 0 && !Number.isNaN(d[q])) lo = Math.min(lo, d[q]);
    if (lo < Infinity) novo.push(k, lo);
    else falta++;
  }
  for (let n = 0; n < novo.length; n += 2) d[novo[n]] = novo[n + 1];
}

// Água: chão até D0 acima da base, ou a água cinza-azulada que o modelo pinta nos rios e lagos (lâmina plana uns
// 0,02 acima da base), ligada ao mar. O resto vira chão seco.
const pintadaAgua = (k) => {
  const [r, g, b] = rgb(k);
  return Math.max(r, g, b) - Math.min(r, g, b) < 32 && (r + g + b) / 3 > 100 && (r + g + b) / 3 < 175 && b >= r - 4;
};
const baixo = Uint8Array.from(d, (v, k) =>
  !sea[k] && !cratera[k] && (v < D0 || (v < AGUA_D && pintadaAgua(k))) ? 1 : 0,
);
const agua = new Uint8Array(MN);
{
  // A beira da maquete deixa uma faixa de terra entre o rio e o mar: a água começa a até BOCA células do mar, e o
  // caminho até ele é cavado (sem isso o rio vira vale fechado).
  const BOCA = 20;
  const pai = new Int32Array(MN).fill(-1);
  const passos = new Uint8Array(MN);
  const busca = [];
  for (let k = 0; k < MN; k++) if (sea[k]) busca.push(k);
  for (let n = 0; n < busca.length; n++) {
    const k = busca[n];
    if (!sea[k] && passos[k] >= BOCA) continue;
    for (const q of viz(k)) {
      if (q < 0 || sea[q] || pai[q] >= 0) continue;
      pai[q] = k;
      passos[q] = sea[k] ? 1 : passos[k] + 1;
      busca.push(q);
    }
  }
  const fila = [];
  for (let k = 0; k < MN; k++) {
    if (!baixo[k] || pai[k] < 0) continue;
    agua[k] = 1;
    fila.push(k);
    // Canal de 3 células até o mar.
    for (let q = pai[k]; q >= 0 && !sea[q]; q = pai[q])
      for (const w of [q, ...viz(q)]) if (w >= 0 && !sea[w]) agua[w] = 1;
  }
  for (let n = 0; n < fila.length; n++)
    for (const q of viz(fila[n])) {
      if (q < 0 || !baixo[q] || agua[q]) continue;
      agua[q] = 1;
      fila.push(q);
    }
  // Trechos soltos (debaixo da ponte, o lago separado do rio por uma faixa de terra): cada um se liga à água mais
  // perto por um canal cavado, até SALTO células se for grande (lago) e SALTO_MEDIO se for médio.
  const SALTO = 260;
  const SALTO_MEDIO = 40;
  const bComp = components(baixo);
  // O salto comprido só vale para mancha que o modelo pinta como água (lago), não para baixada qualquer.
  const pintada = new Float32Array(bComp.sizes.length);
  for (let k = 0; k < MN; k++) if (bComp.label[k] >= 0 && pintadaAgua(k)) pintada[bComp.label[k]]++;
  const limite = (l) => {
    const lago = pintada[l] / bComp.sizes[l] > 0.5;
    return lago && bComp.sizes[l] >= 2000 ? SALTO : bComp.sizes[l] >= 200 ? SALTO_MEDIO : 0;
  };
  for (let mudou = true; mudou;) {
    mudou = false;
    const dist = new Int16Array(MN).fill(-1);
    const par = new Int32Array(MN).fill(-1);
    const f = [];
    for (let k = 0; k < MN; k++)
      if (agua[k]) {
        dist[k] = 0;
        f.push(k);
      }
    for (let n = 0; n < f.length && !mudou; n++) {
      const k = f[n];
      for (const q of viz(k)) {
        if (q < 0 || sea[q] || dist[q] >= 0) continue;
        dist[q] = dist[k] + 1;
        par[q] = k;
        if (baixo[q] && !agua[q] && dist[q] <= limite(bComp.label[q])) {
          const l = bComp.label[q];
          for (let w = 0; w < MN; w++) if (bComp.label[w] === l) agua[w] = 1;
          for (let p = q; p >= 0 && dist[p] > 0; p = par[p])
            for (const w of [p, ...viz(p)]) if (w >= 0 && !sea[w]) agua[w] = 1;
          mudou = true;
          break;
        }
        if (dist[q] < SALTO) f.push(q);
      }
    }
  }
  for (let k = 0; k < MN; k++) if (baixo[k] && !agua[k] && d[k] < D0) d[k] = D0;
}

// --- Cor: lava e biomas -------------------------------------------------------------------------------------------------
/** Classe da cor do modelo: l lava, v rocha vulcânica, n neve/gelo, d areia/arenito, f mata, c campo. */
function classe(k) {
  const [r, g, b] = rgb(k);
  const mx = Math.max(r, g, b);
  const mn = Math.min(r, g, b);
  const lum = (r + g + b) / 3;
  if (r > 190 && g < 150 && b < 100 && r - g > 70) return 'l';
  if (b > r + 25 && lum > 120) return 'n';
  if (mn > 185 && mx - mn < 45) return 'n';
  if (lum < 95 && r >= g && r > b + 6) return 'v';
  if (r > 190 && g > 120 && b < 120 && r - b > 90) return 'd';
  if (r > g && g > b && r - b > 45 && g - b > 25 && r < 200) return 'd';
  if (g >= r && g > b && lum < 85) return 'f';
  return 'c';
}
const cls = new Array(MN);
for (let k = 0; k < MN; k++) cls[k] = Number.isNaN(d[k]) ? 'w' : classe(k);
// Lava: manchas grandes de laranja num nível só (a mediana delas).
const lavaM = Uint8Array.from(cls, (c, k) => (c === 'l' && !cratera[k] && !agua[k] ? 1 : 0));
const lComp = components(lavaM);
const lavaGrande = (k) => lavaM[k] && lComp.sizes[lComp.label[k]] >= 200;
const lavaD = (() => {
  const vals = [];
  for (let k = 0; k < MN; k++) if (lavaGrande(k)) vals.push(d[k]);
  vals.sort((a, b) => a - b);
  return vals[Math.floor(vals.length / 2)];
})();
for (let k = 0; k < MN; k++) if (lavaGrande(k)) d[k] = lavaD;

// --- Altura (m acima do mar) em cada célula do modelo -----------------------------------------------------------------
const acima = (v) => (v <= D1 ? 0.5 + (Math.max(0, v - D0) / (D1 - D0)) * 7.5 : 8 + (v - D1) * ESCALA * V);
const yMar = new Float32Array(MN);
const dTerra = distanceTo(Uint8Array.from(sea, (v) => 1 - v)); // no mar: até a terra (células)
for (let k = 0; k < MN; k++) {
  if (sea[k]) yMar[k] = -3.5 - 6 * (1 - smooth(-45, 5, -dTerra[k] * mcell));
  else yMar[k] = agua[k] ? -0.95 : acima(d[k]);
}

// --- Nascimento: o ponto mais plano (disco de NASC_RAIO m) perto da ruína do vale -------------------------------------
const nasc = (() => {
  const ci = Math.round(NASC_BUSCA.u * (MC - 1));
  const cj = Math.round(NASC_BUSCA.v * (MR - 1));
  const R = Math.round(NASC_BUSCA.raio / mcell);
  const r = Math.round(NASC_RAIO / mcell);
  let best = null;
  for (let j = cj - R; j <= cj + R; j += 3)
    for (let i = ci - R; i <= ci + R; i += 3) {
      if ((i - ci) ** 2 + (j - cj) ** 2 > R * R) continue;
      let lo = Infinity;
      let hi = -Infinity;
      let ruim = false;
      for (let b = -r; b <= r && !ruim; b += 2)
        for (let a = -r; a <= r; a += 2) {
          if (a * a + b * b > r * r) continue;
          const k = (j + b) * MC + i + a;
          if (sea[k] || agua[k] || cratera[k]) {
            ruim = true;
            break;
          }
          lo = Math.min(lo, yMar[k]);
          hi = Math.max(hi, yMar[k]);
        }
      if (ruim) continue;
      const nota = hi - lo + Math.hypot(i - ci, j - cj) * mcell * 0.01;
      if (!best || nota < best.nota) best = { nota, i, j, y: yMar[j * MC + i] };
    }
  if (!best) throw new Error('Não achei chão plano para o nascimento.');
  return best;
})();
const nx = meta.minX + nasc.i * meta.cell; // unidades do modelo
const nz = meta.minZ + nasc.j * meta.cell;
const SEA = -Math.round(nasc.y * 100) / 100; // nível do mar relativo ao nascimento
// Mundo: x = leste, z = norte (a linha do modelo cresce para o sul).
const toModel = (x, z) => ({
  i: (nx + x / ESCALA - meta.minX) / meta.cell,
  j: (nz - z / ESCALA - meta.minZ) / meta.cell,
});
const MUNDO = {
  minX: Math.floor((meta.minX - nx) * ESCALA - MARGEM),
  maxX: Math.ceil((meta.minX + (MC - 1) * meta.cell - nx) * ESCALA + MARGEM),
  minZ: Math.floor(-(meta.minZ + (MR - 1) * meta.cell - nz) * ESCALA - MARGEM),
  maxZ: Math.ceil(-(meta.minZ - nz) * ESCALA + MARGEM),
};
/** Altura (m, relativa ao nascimento) em (x, z): bilinear no modelo, mar fundo fora dele. */
function heightAt(x, z) {
  const { i: u, j: v } = toModel(x, z);
  let y;
  if (u < 0 || v < 0 || u > MC - 1.001 || v > MR - 1.001) y = -9.5;
  else {
    const i = Math.floor(u);
    const j = Math.floor(v);
    const a = u - i;
    const b = v - j;
    const k = j * MC + i;
    y = yMar[k] * (1 - a) * (1 - b) + yMar[k + 1] * a * (1 - b) + yMar[k + MC] * (1 - a) * b + yMar[k + MC + 1] * a * b;
  }
  let h = SEA + y;
  // Platô do nascimento.
  const dn = Math.hypot(x, z);
  if (dn < NASC_RAIO + 40) h += (0 - h) * (1 - smooth(NASC_RAIO, NASC_RAIO + 40, dn));
  return h;
}

// --- Biomas: grade de 8 m (a classe que mais aparece em volta, depois filtro de moda) ---------------------------------
const BC = 8;
const bCols = Math.ceil((MUNDO.maxX - MUNDO.minX) / BC) + 1;
const bRows = Math.ceil((MUNDO.maxZ - MUNDO.minZ) / BC) + 1;
const BIO = { l: 'v', v: 'v', n: 'n', d: 'd', f: 'f', c: 'c', w: 'c' };
let grid = new Array(bCols * bRows).fill('c');
for (let bj = 0; bj < bRows; bj++)
  for (let bi = 0; bi < bCols; bi++) {
    const x = MUNDO.minX + bi * BC;
    const z = MUNDO.minZ + bj * BC;
    const cnt = {};
    for (let s = -6; s <= 6; s += 3)
      for (let t = -6; t <= 6; t += 3) {
        const { i, j } = toModel(x + s, z + t);
        const ii = Math.round(i);
        const jj = Math.round(j);
        if (ii < 0 || jj < 0 || ii >= MC || jj >= MR) continue;
        const k = jj * MC + ii;
        if (sea[k]) continue;
        const c = BIO[cls[k]];
        cnt[c] = (cnt[c] ?? 0) + 1;
      }
    let best = 'c';
    for (const [id, n] of Object.entries(cnt)) if (n > (cnt[best] ?? 0)) best = id;
    grid[bj * bCols + bi] = best;
  }
for (let it = 0; it < 2; it++) {
  const next = grid.slice();
  for (let j = 1; j < bRows - 1; j++)
    for (let i = 1; i < bCols - 1; i++) {
      const cnt = {};
      for (let b = -1; b <= 1; b++)
        for (let a = -1; a <= 1; a++) {
          const c = grid[(j + b) * bCols + i + a];
          cnt[c] = (cnt[c] ?? 0) + 1;
        }
      let best = grid[j * bCols + i];
      for (const [id, n] of Object.entries(cnt)) if (n > (cnt[best] ?? 0)) best = id;
      next[j * bCols + i] = best;
    }
  grid = next;
}
// Trocas de bioma que o usuário pediu (assets-src/mapa/biomas-areas-camada1.json).
await trocarBiomas(grid, { cols: bCols, rows: bRows, minX: MUNDO.minX, minZ: MUNDO.minZ, cell: BC });
const biomaAt = (x, z) =>
  grid[
    Math.min(bRows - 1, Math.max(0, Math.round((z - MUNDO.minZ) / BC))) * bCols +
      Math.min(bCols - 1, Math.max(0, Math.round((x - MUNDO.minX) / BC)))
  ];

if (PREVIA) {
  await previa(PREVIA);
  process.exit(0);
}

// --- Mapa de alturas ---------------------------------------------------------------------------------------------------
const mt = JSON.parse(await readFile(MONTANHA, 'utf8'));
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
  gerado: {
    modelo: meta.origem,
    escala: ESCALA,
    nascimento: { x: nx, z: nz },
    // Caixa da cor do modelo no mundo, para o minimapa (pintar-mapa-camada1.ts).
    cor: {
      imagem: 'assets-src/mapa/cor-camada1.webp',
      minX: (meta.minX - nx) * ESCALA,
      maxZ: -(meta.minZ - nz) * ESCALA,
      widthM: MC * meta.cell * ESCALA,
      heightM: MR * meta.cell * ESCALA,
    },
  },
};
// Áreas que o usuário pediu planas (assets-src/mapa/areas-planas-camada1.json).
await aplainarAreas(out, { cols, rows, minX: MUNDO.minX, minZ: MUNDO.minZ, cell: C });
gravarAlturas(hm, out);
await writeFile(ARQ, JSON.stringify(hm));
// Máscara da lava (4 m): maioria das amostras é cratera, ou lava pintada no vulcão ou perto dele.
const LC = 4;
const lCols = Math.ceil((MUNDO.maxX - MUNDO.minX) / LC) + 1;
const lRows = Math.ceil((MUNDO.maxZ - MUNDO.minZ) / LC) + 1;
let lava = '';
for (let lj = 0; lj < lRows; lj++)
  for (let li = 0; li < lCols; li++) {
    const x = MUNDO.minX + li * LC;
    const z = MUNDO.minZ + lj * LC;
    let n = 0;
    let nc = 0;
    for (const [s, t] of [
      [0, 0],
      [-1.5, 0],
      [1.5, 0],
      [0, -1.5],
      [0, 1.5],
    ]) {
      const { i, j } = toModel(x + s, z + t);
      const ii = Math.round(i);
      const jj = Math.round(j);
      if (ii < 0 || jj < 0 || ii >= MC || jj >= MR) continue;
      const k = jj * MC + ii;
      if (sea[k] || agua[k]) continue;
      if (lavaM[k]) n++;
      if (cratera[k]) nc++;
    }
    // Laranja vale perto do vulcão (o cone claro em volta da cratera pode ter outro bioma; a areia do deserto não).
    const vulcao = [
      [0, 0],
      [24, 0],
      [-24, 0],
      [0, 24],
      [0, -24],
    ].some(([s, t]) => biomaAt(x + s, z + t) === 'v');
    lava += nc >= 3 || (n + nc >= 3 && vulcao) ? '1' : '0';
  }
// Lava em pedestal acima do campo (recusado pelo usuário): sai da máscara; o relevo fica.
const lavaObj = { minX: MUNDO.minX, minZ: MUNDO.minZ, cell: LC, cols: lCols, rows: lRows, data: lava };
console.log(removerMesasLava(lavaObj, out, { cols, rows, minX: MUNDO.minX, minZ: MUNDO.minZ, cell: C }).join(' | '));
await writeFile(
  BIOMAS,
  JSON.stringify({
    minX: MUNDO.minX,
    minZ: MUNDO.minZ,
    cell: BC,
    cols: bCols,
    rows: bRows,
    data: grid.join(''),
    lava: lavaObj,
  }),
);
const terra = out.reduce((n, v) => n + (v / 100 > SEA ? 1 : 0), 0);
console.log(
  `Mapa ${cols} x ${rows} (${MUNDO.maxX - MUNDO.minX} x ${MUNDO.maxZ - MUNDO.minZ} m), terra ${((terra * C * C) / 1e6).toFixed(2)} km², ` +
    `mar em ${SEA} m (relativo ao nascimento), biomas ${bCols} x ${bRows}, lava em ${[...lavaObj.data].filter((c) => c === '1').length * LC * LC} m².`,
);

/** Prévia rápida (2 m por pixel): relevo sombreado com a cor do bioma, sem gravar o mapa. */
async function previa(arq) {
  const S = 2;
  const W = Math.round((MUNDO.maxX - MUNDO.minX) / S);
  const H = Math.round((MUNDO.maxZ - MUNDO.minZ) / S);
  const hs = new Float32Array(W * H);
  for (let j = 0; j < H; j++)
    for (let i = 0; i < W; i++) hs[j * W + i] = heightAt(MUNDO.minX + i * S, MUNDO.maxZ - j * S);
  const paleta = { c: [110, 180, 70], f: [40, 120, 50], d: [225, 190, 110], n: [235, 240, 250], v: [70, 50, 45] };
  const lavaH = SEA + acima(lavaD);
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
        const base = paleta[biomaAt(MUNDO.minX + i * S, MUNDO.maxZ - j * S)];
        const lava = base === paleta.v && Math.abs(h - lavaH) < 0.5;
        c = (lava ? [255, 110, 20] : base).map((v) => v * luz);
      }
      px[k * 3] = Math.max(0, Math.min(255, c[0]));
      px[k * 3 + 1] = Math.max(0, Math.min(255, c[1]));
      px[k * 3 + 2] = Math.max(0, Math.min(255, c[2]));
    }
  await sharp(px, { raw: { width: W, height: H, channels: 3 } })
    .png()
    .toFile(arq);
  console.log(`Prévia ${W} x ${H} em ${arq}; mar ${SEA} m, nascimento no modelo (${nx.toFixed(3)}, ${nz.toFixed(3)}).`);
}
