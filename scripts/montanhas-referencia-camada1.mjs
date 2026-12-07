// Montanhas da Camada 1 com o jeito dos modelos Meshy do usuário, por código (o GLB não vai para o jogo): cada
// montanha que já existe no mapa fica no lugar e no tamanho dela e ganha a forma e a cor de um modelo do bioma dela
// (assets-src/mapa/montanhas-camada1.json diz os modelos de cada bioma; scripts/referencia-montanha.mjs os lê).
//
// - Montanhas: o relevo acima do pé (mínimo em volta), em grupos ligados; maciço grande se divide por pico (cada
//   ponto vai para o pico que "puxa" mais: distância / raiz da altura do pico).
// - Cada pico ganha o modelo do bioma cuja proporção (comprido / largo) mais se parece com a dele, com o eixo comprido
//   do modelo no eixo comprido da montanha, esticado até a extensão dela (no máximo DEFORMA de diferença entre os
//   eixos) e com a altura do pico dela.
// - Picos menores que PICO_MODELO não ganham modelo: viram morros baixos (MORRO do relevo), para sobrar campo aberto.
// - Mistura: o relevo novo é o maior entre o modelo e MANTEM do relevo antigo (a encosta antiga vira o pé das formas
//   do modelo), e a troca some aos poucos no pé da montanha: nada colado por cima, sem base nem anel.
// - Cor: a cor do modelo vai para duas imagens que o shader do terreno lê (TerrainMaterial.ts, terrainRefTop e
//   terrainRefRock), só onde a forma do modelo vale:
//     packages/client/public/assets/camada1/montanhas-chao.webp   cor vista de cima; alfa = quanto vale a cor do modelo
//     packages/client/public/assets/camada1/montanhas-rocha.webp  cor dos paredões do modelo; alfa = lava (brilha)
//     packages/client/src/game/montanhas-ref.json                 retângulo, versão (cache) e máscara grossa (8 m)
//   A lava do mapa (layer1-biomes.json) fica: o chão plano do vulcão continua com as poças.
//
// Ficam como estão o nascimento, a caverna (FIXOS), as áreas planas, o mar e a volta das edições salvas. Mesmo mapa
// de entrada, mesmo resultado. O gerador (gerar-camada1.mjs) chama mesclarMontanhas depois de gravar os biomas.
// Rodado sozinho precisa do servidor no ar e de --de com o mapa sem montanhas mexidas (o original do modelo:
// packages/server/backups/layer1-height-antes-esculpir-1796597664681.json); grava com backup e depois pede
// npx tsx scripts/pintar-mapa-camada1.ts.
//
// Uso: node --max-old-space-size=8192 scripts/montanhas-referencia-camada1.mjs --de mapa.json [--biomas b.json] [--previa x.png]
//   --biomas: biomas sem montanhas (padrão packages/server/backups/layer1-biomes-sem-montanhas.json).
//   --previa só desenha o mapa de cima com a cor nova (sem gravar nada).

import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import { gravarAlturas, lerAlturas } from './layer1-dados.mjs';
import {
  AREAS,
  BORDA,
  FIXOS,
  NASCIMENTO_RAIO,
  caixa,
  distPoligono,
  edicoesProtegidas,
  extremo,
  hash,
} from './esculpir-montanhas-camada1.mjs';

const RAIZ = join(dirname(fileURLToPath(import.meta.url)), '..');
const ARQ = join(RAIZ, 'packages', 'shared', 'src', 'layer1-height.json');
const LISTA = join(RAIZ, 'assets-src', 'mapa', 'montanhas-camada1.json');
const BIOMAS = join(RAIZ, 'packages', 'shared', 'src', 'layer1-biomes.json');
const MODELOS = join(RAIZ, 'assets-src', 'mapa', 'montanhas');
const SAIDA_IMG = join(RAIZ, 'packages', 'client', 'public', 'assets', 'camada1');
const SAIDA_META = join(RAIZ, 'packages', 'client', 'src', 'game', 'montanhas-ref.json');

/** Lado (m) da grade grossa em que se acham as montanhas e os picos. */
const GROSSA = 3;
/** Raio (m) do mínimo em volta que dá o pé das montanhas. */
const PE_RAIO = 45;
/** Relevo (m) acima do pé que já conta como montanha e o mínimo do pico para ganhar um modelo. */
const RELEVO_PE = 5;
const PICO_MIN = 14;
/** Relevo (m) do pico para ganhar a forma de um modelo; os menores viram morros baixos (MORRO). */
const PICO_MODELO = 60;
/** Raio (m) em que um pico é o mais alto em volta (picos mais perto que isso são o mesmo). */
const PICO_RAIO = 45;
/** Quanto do relevo antigo fica por baixo das formas do modelo. */
const MANTEM = 0.3;
/** Morro sem modelo (pico abaixo de PICO_MIN): o relevo dele acima do pé baixa para esta fração (mais campo aberto). */
const MORRO = 0.3;
/** Borrão (m) do relevo dos morros sem modelo. */
const MORRO_BORRA = 15;
/** Faixa (m de relevo acima do pé) em que a troca entra aos poucos. */
const TROCA = [RELEVO_PE - 1, RELEVO_PE + 9];
/** Borrão (m) da área de cada pico (as vizinhas se sobrepõem um pouco). */
const AREA_BORRA = 12;
/** Folga da extensão do modelo além da montanha, para a forma dele cobrir a montanha toda. */
const COBRE = 1.12;
/** Pontos perdidos por um modelo a cada vez que já foi usado (para os modelos do bioma se revezarem). */
const REVEZA = 0.22;
/** Diferença máxima entre o esticão dos dois eixos (o modelo não deforma mais que isso). */
const DEFORMA = 1.25;
/** Fração da altura do modelo em que a cor dele já vale toda. */
const COR_BORDA = 0.04;
/** Pontos abaixo de mar + MAR_FOLGA ficam como estão. */
const MAR_FOLGA = 1;
/** Largura (px) das imagens de cor; a altura segue a proporção da ilha. Máscara grossa (m) para o cliente. */
const IMG_W = 2048;
const MASCARA = 8;

const smooth = (a, b, t) => {
  const x = Math.min(1, Math.max(0, (t - a) / (b - a)));
  return x * x * (3 - 2 * x);
};

/** Dados de um modelo: alturas (0 a 1 do pico dele, -1 = vazio), cor, paredão, grade, eixo comprido e extensão. */
async function lerModelo(nome) {
  const j = JSON.parse(await readFile(join(MODELOS, `${nome}.json`), 'utf8'));
  const buf = Buffer.from(j.alturas16, 'base64');
  const i16 = new Int16Array(buf.buffer, buf.byteOffset, buf.byteLength / 2);
  let topo = 1;
  for (const v of i16) topo = Math.max(topo, v);
  const alt = Float32Array.from(i16, (v) => (v < 0 ? -1 : v / topo));
  const cor = await sharp(join(MODELOS, `${nome}-cor.png`))
    .ensureAlpha()
    .raw()
    .toBuffer();
  const parede = await sharp(join(MODELOS, `${nome}-parede.png`))
    .ensureAlpha()
    .raw()
    .toBuffer();
  const cel = j.proporcao.largura / (j.cols - 1);
  // Extensão da forma (onde sobe acima de 3% do pico), em unidades do modelo.
  let x0 = Infinity;
  let x1 = -Infinity;
  let z0 = Infinity;
  let z1 = -Infinity;
  for (let r = 0; r < j.rows; r++)
    for (let c = 0; c < j.cols; c++)
      if (alt[r * j.cols + c] > 0.03) {
        x0 = Math.min(x0, c * cel);
        x1 = Math.max(x1, c * cel);
        z0 = Math.min(z0, r * cel);
        z1 = Math.max(z1, r * cel);
      }
  const lx = x1 - x0;
  const lz = z1 - z0;
  return {
    nome,
    cols: j.cols,
    rows: j.rows,
    cel,
    alt,
    cor,
    parede,
    cx: (x0 + x1) / 2,
    cz: (z0 + z1) / 2,
    longoX: lx >= lz,
    longo: Math.max(lx, lz),
    curto: Math.min(lx, lz),
  };
}

/** Altura (0 a 1) e pixel do modelo na posição (a, b): unidades do modelo a partir do centro, a no eixo comprido. */
function lerNoModelo(m, a, b) {
  const fi = (m.cx + (m.longoX ? a : b)) / m.cel;
  const fj = (m.cz + (m.longoX ? b : a)) / m.cel;
  if (fi < 0 || fj < 0 || fi > m.cols - 1 || fj > m.rows - 1) return { a: 0, k: -1 };
  const i = Math.min(m.cols - 2, Math.floor(fi));
  const j = Math.min(m.rows - 2, Math.floor(fj));
  const tx = fi - i;
  const tz = fj - j;
  const q = j * m.cols + i;
  const A = Math.max(0, m.alt[q]);
  const B = Math.max(0, m.alt[q + 1]);
  const C = Math.max(0, m.alt[q + m.cols]);
  const D = Math.max(0, m.alt[q + m.cols + 1]);
  return {
    a: (A * (1 - tx) + B * tx) * (1 - tz) + (C * (1 - tx) + D * tx) * tz,
    k: Math.round(fj) * m.cols + Math.round(fi),
  };
}

/** 0 onde nada pode mudar (nascimento, caverna, áreas planas, edições salvas), 1 longe disso. */
function protecao(areas, protegidos) {
  const G = 32;
  const grade = new Map();
  for (const f of [...FIXOS, ...protegidos]) {
    const r = f.r + (f.borda ?? BORDA);
    for (let gi = Math.floor((f.x - r) / G); gi <= Math.floor((f.x + r) / G); gi++)
      for (let gj = Math.floor((f.z - r) / G); gj <= Math.floor((f.z + r) / G); gj++) {
        const key = gi * 100003 + gj;
        const l = grade.get(key);
        if (l) l.push(f);
        else grade.set(key, [f]);
      }
  }
  const caixas = areas.map(({ poligono }) => {
    const xs = poligono.map((p) => p[0]);
    const zs = poligono.map((p) => p[1]);
    return [Math.min(...xs) - BORDA, Math.max(...xs) + BORDA, Math.min(...zs) - BORDA, Math.max(...zs) + BORDA];
  });
  return (x, z) => {
    let p = smooth(NASCIMENTO_RAIO, NASCIMENTO_RAIO + BORDA, Math.hypot(x, z));
    for (let n = 0; n < areas.length; n++) {
      if (p <= 0) return 0;
      const c = caixas[n];
      if (x < c[0] || x > c[1] || z < c[2] || z > c[3]) continue;
      p *= smooth(0, BORDA, distPoligono(areas[n].poligono, x, z));
    }
    for (const f of grade.get(Math.floor(x / G) * 100003 + Math.floor(z / G)) ?? []) {
      if (p <= 0) return 0;
      const b = f.borda ?? BORDA;
      const d = Math.hypot(x - f.x, z - f.z);
      if (d < f.r + b) p *= smooth(f.r, f.r + b, d);
    }
    return p;
  };
}

/**
 * Dá às montanhas de `alturas` (cm, grade do mapa da Camada 1; muda no lugar) a forma e a cor dos modelos do bioma
 * delas e, com `gravar`, grava as imagens de cor, a máscara e o bioma de cada montanha em layer1-biomes.json
 * (por isso o gerador e quem roda sozinho partem dos biomas sem montanhas). Devolve um resumo por pico.
 */
export async function mesclarMontanhas(alturas, hm, protegidos = [], { gravar = true } = {}) {
  const { cols, rows, minX, minZ, cell, seaLevel = -Infinity } = hm;
  const lista = JSON.parse(await readFile(LISTA, 'utf8'));
  const { areas } = JSON.parse(await readFile(AREAS, 'utf8'));
  const bio = JSON.parse(await readFile(BIOMAS, 'utf8'));
  const livre = protecao(areas, protegidos);
  const modelos = new Map();
  for (const nomes of Object.values(lista.biomas))
    for (const n of nomes) if (!modelos.has(n)) modelos.set(n, await lerModelo(n));

  // Grade grossa: altura média, pé, relevo.
  const passo = Math.max(1, Math.round(GROSSA / cell));
  const lado = passo * cell;
  const w = Math.ceil(cols / passo);
  const h = Math.ceil(rows / passo);
  const G = new Float32Array(w * h);
  const cont = new Float32Array(w * h);
  for (let j = 0; j < rows; j++)
    for (let i = 0; i < cols; i++) {
      const k = Math.floor(j / passo) * w + Math.floor(i / passo);
      G[k] += alturas[j * cols + i] / 100;
      cont[k]++;
    }
  for (let k = 0; k < w * h; k++) G[k] /= cont[k];
  const rp = Math.round(PE_RAIO / lado);
  const pe = caixa(extremo(G, w, h, rp), w, h, rp);
  const rel = new Float32Array(w * h);
  for (let k = 0; k < w * h; k++) rel[k] = G[k] > seaLevel ? Math.max(0, G[k] - pe[k]) : 0;
  const rs = caixa(rel, w, h, Math.max(1, Math.round(4 / lado)));
  const off = ((passo - 1) / 2) * cell;
  const bil = (A, x, z) => {
    const fx = Math.min(w - 1.001, Math.max(0, (x - minX - off) / lado));
    const fz = Math.min(h - 1.001, Math.max(0, (z - minZ - off) / lado));
    const i = Math.floor(fx);
    const j = Math.floor(fz);
    const tx = fx - i;
    const tz = fz - j;
    const q = j * w + i;
    return (A[q] * (1 - tx) + A[q + 1] * tx) * (1 - tz) + (A[q + w] * (1 - tx) + A[q + w + 1] * tx) * tz;
  };
  const xDe = (i) => minX + off + i * lado;
  const zDe = (j) => minZ + off + j * lado;

  // Picos: o mais alto num raio de PICO_RAIO, com relevo de pelo menos PICO_MIN.
  const pr = Math.round(PICO_RAIO / lado);
  const maxEmVolta = extremo(rs, w, h, pr, -1);
  const picos = [];
  for (let j = 0; j < h; j++)
    for (let i = 0; i < w; i++) {
      const k = j * w + i;
      if (rs[k] < PICO_MIN || rs[k] < maxEmVolta[k]) continue;
      if (picos.some((p) => Math.abs(p.i - i) <= pr && Math.abs(p.j - j) <= pr)) continue;
      picos.push({ i, j, r: rs[k] });
    }
  // Grupos ligados de montanha (relevo acima de RELEVO_PE) e o pico dono de cada ponto do grupo.
  const grupo = new Int32Array(w * h).fill(-1);
  let ng = 0;
  for (let k0 = 0; k0 < w * h; k0++) {
    if (grupo[k0] >= 0 || rs[k0] < RELEVO_PE) continue;
    const fila = [k0];
    grupo[k0] = ng;
    while (fila.length) {
      const k = fila.pop();
      const i = k % w;
      const j = (k - i) / w;
      for (const [di, dj] of [
        [1, 0],
        [-1, 0],
        [0, 1],
        [0, -1],
      ]) {
        const ii = i + di;
        const jj = j + dj;
        if (ii < 0 || jj < 0 || ii >= w || jj >= h) continue;
        const q = jj * w + ii;
        if (grupo[q] < 0 && rs[q] >= RELEVO_PE) {
          grupo[q] = ng;
          fila.push(q);
        }
      }
    }
    ng++;
  }
  const picosDoGrupo = new Map();
  picos.forEach((p, n) => {
    const g = grupo[p.j * w + p.i];
    if (g < 0) return;
    if (!picosDoGrupo.has(g)) picosDoGrupo.set(g, []);
    picosDoGrupo.get(g).push(n);
  });
  const dono = new Int32Array(w * h).fill(-1);
  for (let k = 0; k < w * h; k++) {
    const ps = picosDoGrupo.get(grupo[k]);
    if (!ps) continue;
    const i = k % w;
    const j = (k - i) / w;
    let best = Infinity;
    for (const n of ps) {
      const p = picos[n];
      const d = Math.hypot(p.i - i, p.j - j) / Math.sqrt(p.r);
      if (d < best) {
        best = d;
        dono[k] = n;
      }
    }
  }

  // Cada pico: eixos (PCA pesada pelo relevo), extensão, bioma e o modelo escolhido.
  const bioma = (x, z) => {
    const i = Math.min(bio.cols - 1, Math.max(0, Math.floor((x - bio.minX) / bio.cell)));
    const j = Math.min(bio.rows - 1, Math.max(0, Math.floor((z - bio.minZ) / bio.cell)));
    return bio.data[j * bio.cols + i];
  };
  const est = picos.map(() => ({ s: 0, sx: 0, sz: 0, sxx: 0, szz: 0, sxz: 0, votos: {}, pts: [] }));
  for (let k = 0; k < w * h; k++) {
    const n = dono[k];
    if (n < 0) continue;
    const i = k % w;
    const j = (k - i) / w;
    const x = xDe(i);
    const z = zDe(j);
    const e = est[n];
    const p = rs[k];
    e.s += p;
    e.sx += p * x;
    e.sz += p * z;
    e.sxx += p * x * x;
    e.szz += p * z * z;
    e.sxz += p * x * z;
    const b = bioma(x, z);
    e.votos[b] = (e.votos[b] ?? 0) + p;
    e.pts.push(k);
  }
  const regioes = [];
  const usos = new Map();
  picos.forEach((p, n) => {
    const e = est[n];
    if (e.s <= 0 || e.pts.length < 6 || p.r < PICO_MODELO) return;
    const cx = e.sx / e.s;
    const cz = e.sz / e.s;
    const vxx = e.sxx / e.s - cx * cx;
    const vzz = e.szz / e.s - cz * cz;
    const vxz = e.sxz / e.s - cx * cz;
    let ang = 0.5 * Math.atan2(2 * vxz, vxx - vzz);
    let ca = Math.cos(ang);
    let sa = Math.sin(ang);
    const us = [];
    const vs = [];
    for (const k of e.pts) {
      const i = k % w;
      const j = (k - i) / w;
      const dx = xDe(i) - cx;
      const dz = zDe(j) - cz;
      us.push(dx * ca + dz * sa);
      vs.push(-dx * sa + dz * ca);
    }
    us.sort((a, b) => a - b);
    vs.sort((a, b) => a - b);
    const q = (a, t) => a[Math.min(a.length - 1, Math.floor(a.length * t))];
    const u0 = q(us, 0.02);
    const u1 = q(us, 0.98);
    const v0 = q(vs, 0.02);
    const v1 = q(vs, 0.98);
    let lu = Math.max(lado * 3, u1 - u0);
    let lv = Math.max(lado * 3, v1 - v0);
    const ccx = cx + ca * (u0 + u1) * 0.5 - sa * (v0 + v1) * 0.5;
    const ccz = cz + sa * (u0 + u1) * 0.5 + ca * (v0 + v1) * 0.5;
    if (lv > lu) {
      [lu, lv] = [lv, lu];
      ang += Math.PI / 2;
    }
    const b = Object.entries(e.votos).sort((x, y) => y[1] - x[1])[0][0];
    const nomes = lista.biomas[b] ?? lista.biomas.c;
    // Modelo de proporção mais parecida; os já usados perdem pontos (os modelos do bioma se revezam).
    const prop = Math.log(lu / lv);
    let escolhido = nomes[0];
    let melhor = Infinity;
    nomes.forEach((nome, t) => {
      const m = modelos.get(nome);
      const d =
        Math.abs(Math.log(m.longo / m.curto) - prop) + 0.3 * hash(p.i, p.j, 31 + t) + REVEZA * (usos.get(nome) ?? 0);
      if (d < melhor) {
        melhor = d;
        escolhido = nome;
      }
    });
    usos.set(escolhido, (usos.get(escolhido) ?? 0) + 1);
    const m = modelos.get(escolhido);
    let su = (lu * COBRE) / m.longo;
    let sv = (lv * COBRE) / m.curto;
    const g = Math.sqrt(su * sv);
    su = Math.min(g * DEFORMA, Math.max(g / DEFORMA, su));
    sv = Math.min(g * DEFORMA, Math.max(g / DEFORMA, sv));
    // Espelho e meia volta sorteados (montanhas do mesmo modelo não saem iguais).
    if (hash(p.i, p.j, 43) < 0.5) ang += Math.PI;
    ca = Math.cos(ang);
    sa = Math.sin(ang);
    regioes.push({
      n,
      modelo: m,
      x: ccx,
      z: ccz,
      cos: ca,
      sin: sa,
      su,
      sv: hash(p.i, p.j, 41) < 0.5 ? -sv : sv,
      pico: p.r,
      raio: Math.hypot(lu, lv) * 0.5 * COBRE + AREA_BORRA * 2,
      bioma: b,
    });
  });
  // Área de cada pico, borrada (as vizinhas se sobrepõem um pouco), na grade grossa.
  const rb = Math.max(1, Math.round(AREA_BORRA / lado / 2));
  const areaDe = new Map();
  for (const r of regioes) {
    const ind = new Float32Array(w * h);
    for (const k of est[r.n].pts) ind[k] = 1;
    areaDe.set(r.n, caixa(caixa(ind, w, h, rb), w, h, rb));
  }
  // Troca: entra aos poucos no pé das montanhas.
  const troca = new Float32Array(w * h);
  for (let k = 0; k < w * h; k++) troca[k] = smooth(TROCA[0], TROCA[1], rs[k]);
  const trocaB = caixa(troca, w, h, Math.max(1, Math.round(6 / lado)));
  // Morros sem modelo: relevo borrado (somem os anéis e degraus redondos do mapa original), entrando de 1 m acima do pé.
  const rm = Math.max(1, Math.round(MORRO_BORRA / lado));
  const morroRel = caixa(caixa(rel, w, h, rm), w, h, rm);
  const morroW = new Float32Array(w * h);
  for (let k = 0; k < w * h; k++) morroW[k] = smooth(1, 6, rs[k]);
  const morroB = caixa(morroW, w, h, Math.max(1, Math.round(6 / lado)));
  const ler = (r, x, z) => {
    const dx = x - r.x;
    const dz = z - r.z;
    return lerNoModelo(r.modelo, (dx * r.cos + dz * r.sin) / r.su, (-dx * r.sin + dz * r.cos) / r.sv);
  };

  // Relevo do modelo: em cada ponto, o pico cuja forma (vezes a área dele) está mais alta.
  const formaModelo = new Float32Array(cols * rows).fill(-1);
  const resumo = [];
  for (const r of regioes) {
    const area = areaDe.get(r.n);
    const i0 = Math.max(0, Math.floor((r.x - r.raio - minX) / cell));
    const i1 = Math.min(cols - 1, Math.ceil((r.x + r.raio - minX) / cell));
    const j0 = Math.max(0, Math.floor((r.z - r.raio - minZ) / cell));
    const j1 = Math.min(rows - 1, Math.ceil((r.z + r.raio - minZ) / cell));
    for (let j = j0; j <= j1; j++)
      for (let i = i0; i <= i1; i++) {
        const x = minX + i * cell;
        const z = minZ + j * cell;
        const ar = bil(area, x, z);
        if (ar <= 0.01) continue;
        const v = ler(r, x, z).a * r.pico * ar;
        const q = j * cols + i;
        if (v > formaModelo[q]) formaModelo[q] = v;
      }
    resumo.push({
      modelo: r.modelo.nome,
      bioma: r.bioma,
      x: Math.round(r.x),
      z: Math.round(r.z),
      pico: Math.round(r.pico),
    });
  }
  let mudou = 0;
  for (let j = 0; j < rows; j++)
    for (let i = 0; i < cols; i++) {
      const q = j * cols + i;
      const antes = alturas[q] / 100;
      if (antes < seaLevel + MAR_FOLGA) continue;
      const x = minX + i * cell;
      const z = minZ + j * cell;
      const modelo = formaModelo[q] >= 0;
      const wv = (modelo ? bil(trocaB, x, z) : bil(morroB, x, z)) * livre(x, z);
      if (wv <= 0.001) continue;
      const base = bil(pe, x, z);
      const relAntes = Math.max(0, antes - base);
      const relNovo = modelo ? Math.max(formaModelo[q], relAntes * MANTEM) : bil(morroRel, x, z) * MORRO;
      const novo = Math.max(seaLevel + MAR_FOLGA, antes + (base + relNovo - antes) * wv);
      const cm = Math.max(-32768, Math.min(32767, Math.round(novo * 100)));
      if (cm !== alturas[q]) {
        alturas[q] = cm;
        mudou++;
      }
    }

  // Cor: em cada pixel, o pico cuja forma está mais alta ali.
  const largura = (cols - 1) * cell;
  const fundura = (rows - 1) * cell;
  const IW = IMG_W;
  const IH = Math.round((IMG_W * fundura) / largura);
  const chao = Buffer.alloc(IW * IH * 4);
  const rocha = Buffer.alloc(IW * IH * 4);
  const pixAltura = new Float32Array(IW * IH).fill(-1);
  const pixBioma = new Uint8Array(IW * IH);
  for (const r of regioes) {
    const area = areaDe.get(r.n);
    const m = r.modelo;
    const px0 = Math.max(0, Math.floor(((r.x - r.raio - minX) / largura) * IW));
    const px1 = Math.min(IW - 1, Math.ceil(((r.x + r.raio - minX) / largura) * IW));
    const py0 = Math.max(0, Math.floor(((r.z - r.raio - minZ) / fundura) * IH));
    const py1 = Math.min(IH - 1, Math.ceil(((r.z + r.raio - minZ) / fundura) * IH));
    for (let py = py0; py <= py1; py++)
      for (let px = px0; px <= px1; px++) {
        const x = minX + ((px + 0.5) / IW) * largura;
        const z = minZ + ((py + 0.5) / IH) * fundura;
        const ar = bil(area, x, z);
        if (ar <= 0.01) continue;
        const s = ler(r, x, z);
        if (s.k < 0 || m.cor[s.k * 4 + 3] === 0) continue;
        const v = s.a * r.pico * ar;
        const o = py * IW + px;
        if (v <= pixAltura[o]) continue;
        pixAltura[o] = v;
        pixBioma[o] = r.bioma.charCodeAt(0);
        const cob = Math.min(1, smooth(0, COR_BORDA, s.a) * ar * bil(trocaB, x, z) * livre(x, z));
        for (let c = 0; c < 3; c++) {
          chao[o * 4 + c] = m.cor[s.k * 4 + c];
          rocha[o * 4 + c] = m.parede[s.k * 4 + c];
        }
        chao[o * 4 + 3] = Math.round(cob * 255);
        rocha[o * 4 + 3] = Math.round(m.parede[s.k * 4 + 3] * cob);
      }
  }
  // Pixels sem cor ganham a do vizinho (o filtro da textura não puxa preto na borda).
  for (const img of [chao, rocha])
    for (let it = 0; it < 4; it++) {
      const copia = Buffer.from(img);
      for (let py = 1; py < IH - 1; py++)
        for (let px = 1; px < IW - 1; px++) {
          const o = (py * IW + px) * 4;
          if (copia[o] + copia[o + 1] + copia[o + 2] > 0) continue;
          for (const d of [-4, 4, -IW * 4, IW * 4])
            if (copia[o + d] + copia[o + d + 1] + copia[o + d + 2] > 0) {
              img[o] = copia[o + d];
              img[o + 1] = copia[o + d + 1];
              img[o + 2] = copia[o + d + 2];
              break;
            }
        }
    }
  // Máscara grossa (0 a 9) de onde a cor do modelo vale, para o cliente (lajes do CliffRocks e gramado).
  const mCols = Math.ceil(largura / MASCARA) + 1;
  const mRows = Math.ceil(fundura / MASCARA) + 1;
  let mascara = '';
  for (let mj = 0; mj < mRows; mj++)
    for (let mi = 0; mi < mCols; mi++) {
      let mx = 0;
      const pxa = Math.max(0, Math.floor(((mi - 0.5) * MASCARA * IW) / largura));
      const pya = Math.max(0, Math.floor(((mj - 0.5) * MASCARA * IH) / fundura));
      const pxb = Math.min(IW, Math.ceil(((mi + 0.5) * MASCARA * IW) / largura));
      const pyb = Math.min(IH, Math.ceil(((mj + 0.5) * MASCARA * IH) / fundura));
      for (let py = pya; py < pyb; py++)
        for (let px = pxa; px < pxb; px++) mx = Math.max(mx, chao[(py * IW + px) * 4 + 3]);
      mascara += String(Math.min(9, Math.round((mx / 255) * 9)));
    }
  if (gravar) {
    // Cada montanha fica toda no bioma dela (o chão pouco inclinado ganha a cobertura dele: grama, neve, areia, cinza).
    const dados = [...bio.data];
    for (let j = 0; j < bio.rows; j++)
      for (let i = 0; i < bio.cols; i++) {
        const px = Math.floor(((bio.minX + (i + 0.5) * bio.cell - minX) / largura) * IW);
        const py = Math.floor(((bio.minZ + (j + 0.5) * bio.cell - minZ) / fundura) * IH);
        if (px < 0 || py < 0 || px >= IW || py >= IH) continue;
        const o = py * IW + px;
        if (chao[o * 4 + 3] > 128 && pixBioma[o]) dados[j * bio.cols + i] = String.fromCharCode(pixBioma[o]);
      }
    bio.data = dados.join('');
    await writeFile(BIOMAS, JSON.stringify(bio));
    await mkdir(SAIDA_IMG, { recursive: true });
    const op = { alphaQuality: 100, exact: true };
    const fChao = await sharp(chao, { raw: { width: IW, height: IH, channels: 4 } })
      .webp({ quality: 90, ...op })
      .toBuffer();
    const fRocha = await sharp(rocha, { raw: { width: IW, height: IH, channels: 4 } })
      .webp({ quality: 88, ...op })
      .toBuffer();
    await writeFile(join(SAIDA_IMG, 'montanhas-chao.webp'), fChao);
    await writeFile(join(SAIDA_IMG, 'montanhas-rocha.webp'), fRocha);
    const v = createHash('sha1').update(fChao).update(fRocha).digest('hex').slice(0, 10);
    await writeFile(
      SAIDA_META,
      JSON.stringify({
        v,
        minX,
        minZ,
        width: largura,
        depth: fundura,
        mask: { cell: MASCARA, cols: mCols, rows: mRows, data: mascara },
      }) + '\n',
    );
  }
  return { resumo, mudou, chao, IW, IH };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const arg = (nome) => {
    const i = process.argv.indexOf(nome);
    return i >= 0 ? process.argv[i + 1] : undefined;
  };
  const previa = arg('--previa');
  const de = arg('--de');
  if (!de) {
    console.error('Informe --de com o mapa sem montanhas mexidas (o original do modelo, em packages/server/backups/).');
    process.exit(1);
  }
  // Os biomas também mudam (cada montanha fica toda no bioma dela): parte dos biomas sem montanhas.
  const biomas = arg('--biomas') ?? join(RAIZ, 'packages', 'server', 'backups', 'layer1-biomes-sem-montanhas.json');
  const texto = await readFile(ARQ, 'utf8');
  const hm = JSON.parse(await readFile(de, 'utf8'));
  const alturas = lerAlturas(hm);
  let protegidos = [];
  try {
    protegidos = await edicoesProtegidas();
    console.log(`Edições salvas protegidas: ${protegidos.length}.`);
  } catch {
    if (!previa) {
      console.error('Sem o servidor no ar: não dá para proteger as edições salvas. Suba o servidor e rode de novo.');
      process.exit(1);
    }
    console.log('Sem o servidor: prévia sem proteger as edições salvas.');
  }
  // Depois de ler as edições: gravar no shared reinicia o servidor de desenvolvimento.
  if (!previa) await writeFile(BIOMAS, await readFile(biomas, 'utf8'));
  const t0 = Date.now();
  const { resumo, mudou, chao, IW, IH } = await mesclarMontanhas(alturas, hm, protegidos, { gravar: !previa });
  for (const r of resumo) console.log(`${r.modelo} (${r.bioma}) em (${r.x}, ${r.z}), pico ${r.pico} m`);
  console.log(`${resumo.length} montanhas, ${mudou} pontos mudaram, em ${((Date.now() - t0) / 1000).toFixed(1)} s.`);
  if (previa) {
    // Relevo sombreado com a cor nova por cima (norte = -z em cima, 2 m por pixel).
    const { cols, rows, minX, minZ, cell, seaLevel } = hm;
    const e = 2;
    const W = Math.round(((cols - 1) * cell) / e);
    const H = Math.round(((rows - 1) * cell) / e);
    const alt = (x, z) => {
      const i = Math.max(0, Math.min(cols - 1, Math.round((x - minX) / cell)));
      const j = Math.max(0, Math.min(rows - 1, Math.round((z - minZ) / cell)));
      return alturas[j * cols + i] / 100;
    };
    const out = Buffer.alloc(W * H * 3);
    for (let py = 0; py < H; py++)
      for (let px = 0; px < W; px++) {
        const x = minX + px * e;
        const z = minZ + py * e;
        const o = (py * W + px) * 3;
        if (alt(x, z) < seaLevel) {
          out[o] = 50;
          out[o + 1] = 90;
          out[o + 2] = 140;
          continue;
        }
        const gx = (alt(x + 1.5, z) - alt(x - 1.5, z)) / 3;
        const gz = (alt(x, z + 1.5) - alt(x, z - 1.5)) / 3;
        const luz = Math.max(0, (-0.5 * gx + 0.7 - 0.5 * gz) / Math.hypot(gx, 1, gz) / 0.99);
        const q = (Math.min(IH - 1, Math.floor((py / H) * IH)) * IW + Math.min(IW - 1, Math.floor((px / W) * IW))) * 4;
        const a = chao[q + 3] / 255;
        const s = 0.3 + 0.9 * luz;
        const base = [150, 170, 120];
        for (let c = 0; c < 3; c++) out[o + c] = Math.min(255, (base[c] * (1 - a) + chao[q + c] * a) * s);
      }
    await sharp(out, { raw: { width: W, height: H, channels: 3 } })
      .png()
      .toFile(previa);
    console.log(`Prévia em ${previa}.`);
  } else {
    const pasta = join(RAIZ, 'packages', 'server', 'backups');
    await mkdir(pasta, { recursive: true });
    await writeFile(join(pasta, `layer1-height-antes-montanhas-${Date.now()}.json`), texto);
    gravarAlturas(hm, alturas);
    await writeFile(ARQ, JSON.stringify(hm));
    console.log('Gravado (backup em packages/server/backups/). Agora: npx tsx scripts/pintar-mapa-camada1.ts');
  }
}
