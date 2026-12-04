// Pinta o mapa ilustrado da Camada 1 (o minimapa e o mapa da tecla M): a ilha vista de cima, inclinada, como num mapa
// de fantasia, com montanhas em pé, paredões no mar, espuma na costa e cada bioma com a sua pincelada. Sai do mapa de
// alturas e dos biomas de verdade (layer1-height.json e layer1-biomes.json), sem árvores nem construções.
//
// Inclinação: cada ponto sobe na imagem `INCLINA` × a altura acima do mar. Os dados da imagem (retângulo no mundo e
// inclinação) vão em packages/client/src/ui/layer1-mapa.json, que o LayerMap usa para pôr os marcadores no lugar.
//
// Padrão: o minimapa tem as cores do jogo (scripts/mapa-cores-jogo.ts: a conta do shader do terreno vista de cima,
// sem inclinação), para bater com o que o jogador vê. Com --modelo volta a ser a cor do modelo da ilha vista de cima
// (assets-src/mapa/cor-camada1.webp, alinhada pela caixa `gerado.cor`, com a água do jogo por cima); com --pintado, a
// pintura inclinada do relevo.
//
// Uso (depois de gerar-camada1.mjs): npx tsx scripts/pintar-mapa-camada1.ts
//                                    npx tsx scripts/pintar-mapa-camada1.ts --modelo
//                                    npx tsx scripts/pintar-mapa-camada1.ts --pintado [saida.png]

import sharp from 'sharp';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { BIOME_IDS, biomeMap, biomeNoise, buildLayout, groundHeight, seaWaterOf } from '@ambar/shared';
import { lerAlturas } from './layer1-dados.mjs';
import { pintarCoresDoJogo } from './mapa-cores-jogo.ts';

const RAIZ = join(dirname(fileURLToPath(import.meta.url)), '..');
const SAIDA = join(RAIZ, 'packages', 'client', 'public', 'assets', 'camada1', 'mapa.webp');
const DADOS = join(RAIZ, 'packages', 'client', 'src', 'ui', 'layer1-mapa.json');

/** Grava a imagem e os dados dela, com a versão no endereço (o cache do navegador e do Nginx não mostra a antiga). */
async function gravar(
  webp: Buffer,
  caixa: { minX: number; maxZ: number; widthM: number; heightM: number },
  seaLevel: number,
): Promise<void> {
  await mkdir(dirname(SAIDA), { recursive: true });
  await writeFile(SAIDA, webp);
  const versao = createHash('sha1').update(webp).digest('hex').slice(0, 10);
  const { minX, maxZ, widthM, heightM } = caixa;
  await writeFile(
    DADOS,
    JSON.stringify({ src: `/assets/camada1/mapa.webp?v=${versao}`, minX, maxZ, widthM, heightM, tilt: 0, seaLevel }) +
      '\n',
  );
}

if (!process.argv[2]) {
  const m = pintarCoresDoJogo();
  const webp = await sharp(m.px, { raw: { width: m.width, height: m.height, channels: 3 } })
    .webp({ quality: 88 })
    .toBuffer();
  await gravar(webp, m, m.seaLevel);
  console.log(`Minimapa com as cores do jogo (${m.width} x ${m.height}) em ${SAIDA}.`);
  process.exit(0);
}

if (process.argv[2] === '--modelo') {
  const hm0 = JSON.parse(await readFile(join(RAIZ, 'packages', 'shared', 'src', 'layer1-height.json'), 'utf8'));
  type Caixa = { imagem: string; minX: number; maxZ: number; widthM: number; heightM: number };
  const g = hm0.gerado as { cor?: Caixa } | undefined;
  if (!g?.cor) throw new Error('O mapa de alturas não diz de que modelo saiu: rode gerar-camada1.mjs antes.');
  const { data: px, info } = await sharp(join(RAIZ, g.cor.imagem))
    .flatten({ background: '#1d6fae' })
    .raw()
    .toBuffer({ resolveWithObject: true });
  const { width, height, channels } = info;
  aguaDoJogo(px, width, height, channels, g.cor);
  const webp = await sharp(px, { raw: { width, height, channels } }).webp({ quality: 90 }).toBuffer();
  await gravar(webp, g.cor, hm0.seaLevel);
  console.log(`Minimapa = cor do modelo ${g.cor.imagem} (${width} x ${height}) em ${SAIDA}.`);
  process.exit(0);
}

/** Quanto (m na imagem) cada metro de altura sobe. */
const INCLINA = 0.95;
/** Metros a mais em cima, para o pico das montanhas do norte caber. */
const FOLGA_NORTE = 110;

const hm = JSON.parse(await readFile(join(RAIZ, 'packages', 'shared', 'src', 'layer1-height.json'), 'utf8'));
const data = lerAlturas(hm) as number[];
const { cols, rows, cell: C, minX, minZ, seaLevel: sea } = hm as Record<string, number>;
const maxZ = minZ + (rows - 1) * C;
const W = cols;
const H = rows + Math.round(FOLGA_NORTE / C);
const topZ = minZ + (H - 1) * C;
const N = cols * rows;
const h = Float32Array.from(data, (v) => v / 100 - sea);

type Rgb = [number, number, number];
const mix = (a: Rgb, b: Rgb, t: number): Rgb => {
  const k = t < 0 ? 0 : t > 1 ? 1 : t;
  return [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k];
};
const mul = (a: Rgb, k: number): Rgb => [a[0] * k, a[1] * k, a[2] * k];
const smooth = (a: number, b: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};
const n3 = (x: number, y: number, oct = 3) => biomeNoise(x, y, oct) - 0.5;
const rgb = (hex: number): Rgb => [((hex >> 16) & 255) / 255, ((hex >> 8) & 255) / 255, (hex & 255) / 255];

/** Campo de média em janela (2r+1)². */
function box(src: Float32Array, r: number): Float32Array {
  const S = cols + 1;
  const sat = new Float64Array(S * (rows + 1));
  for (let j = 0; j < rows; j++) {
    let acc = 0;
    for (let i = 0; i < cols; i++) {
      acc += src[j * cols + i];
      sat[(j + 1) * S + i + 1] = sat[j * S + i + 1] + acc;
    }
  }
  const out = new Float32Array(N);
  for (let j = 0; j < rows; j++) {
    const j0 = Math.max(0, j - r);
    const j1 = Math.min(rows, j + r + 1);
    for (let i = 0; i < cols; i++) {
      const i0 = Math.max(0, i - r);
      const i1 = Math.min(cols, i + r + 1);
      out[j * cols + i] =
        (sat[j1 * S + i1] - sat[j0 * S + i1] - sat[j1 * S + i0] + sat[j0 * S + i0]) / ((j1 - j0) * (i1 - i0));
    }
  }
  return out;
}
/** Distância (m) até o ponto mais próximo com alvo = 1. */
function dist(alvo: Uint8Array): Float32Array {
  const d = new Float32Array(N).fill(1e9);
  for (let k = 0; k < N; k++) if (alvo[k]) d[k] = 0;
  const D = Math.SQRT2;
  for (let j = 0; j < rows; j++)
    for (let i = 0; i < cols; i++) {
      const k = j * cols + i;
      let v = d[k];
      if (i > 0) v = Math.min(v, d[k - 1] + 1);
      if (j > 0) {
        v = Math.min(v, d[k - cols] + 1);
        if (i > 0) v = Math.min(v, d[k - cols - 1] + D);
        if (i < cols - 1) v = Math.min(v, d[k - cols + 1] + D);
      }
      d[k] = v;
    }
  for (let j = rows - 1; j >= 0; j--)
    for (let i = cols - 1; i >= 0; i--) {
      const k = j * cols + i;
      let v = d[k];
      if (i < cols - 1) v = Math.min(v, d[k + 1] + 1);
      if (j < rows - 1) {
        v = Math.min(v, d[k + cols] + 1);
        if (i < cols - 1) v = Math.min(v, d[k + cols + 1] + D);
        if (i > 0) v = Math.min(v, d[k + cols - 1] + D);
      }
      d[k] = v;
    }
  return d.map((v) => v * C);
}

// Água: tudo abaixo do mar. O que não liga na borda do mapa é lago (o gelado).
const water = Uint8Array.from(h, (v) => (v < 0 ? 1 : 0));
const open = new Uint8Array(N);
{
  const fila = [0];
  open[0] = 1;
  while (fila.length) {
    const k = fila.pop()!;
    const i = k % cols;
    for (const q of [i > 0 ? k - 1 : -1, i < cols - 1 ? k + 1 : -1, k - cols, k + cols])
      if (q >= 0 && q < N && water[q] && !open[q]) {
        open[q] = 1;
        fila.push(q);
      }
  }
}
const toLand = dist(water.map((v) => 1 - v) as Uint8Array);
const top = Float32Array.from(h, (v) => Math.max(0, v));
const b3 = box(top, 3);
const b16 = box(top, 16);
const b50 = box(top, 50);
const bm = biomeMap(minX, minZ, (cols - 1) * C, (rows - 1) * C);
const nB = BIOME_IDS.length;
const bw = new Float32Array(nB);
function weights(x: number, z: number) {
  const u = Math.min(bm.cols - 1.001, Math.max(0, (x - bm.minX) / bm.step));
  const v = Math.min(bm.rows - 1.001, Math.max(0, (z - bm.minZ) / bm.step));
  const i = Math.floor(u);
  const j = Math.floor(v);
  const a = u - i;
  const b = v - j;
  const k = (j * bm.cols + i) * nB;
  const r = k + bm.cols * nB;
  for (let q = 0; q < nB; q++)
    bw[q] =
      (bm.weights[k + q] * (1 - a) + bm.weights[k + nB + q] * a) * (1 - b) +
      (bm.weights[r + q] * (1 - a) + bm.weights[r + nB + q] * a) * b;
}
function hash2(i: number, j: number, s: number): number {
  let q = (Math.imul(i, 374761393) + Math.imul(j, 668265263) + Math.imul(s, 974711)) | 0;
  q = Math.imul(q ^ (q >>> 13), 1274126177);
  return ((q ^ (q >>> 16)) >>> 0) / 4294967296;
}
/** Tufos: distância (0 no centro) ao tufo mais próximo, o sombreado dele (-1 a 1, luz do noroeste) e a borda. */
function tuft(x: number, z: number, size: number): { d: number; lit: number; id: number; edge: number } {
  const u = x / size;
  const v = z / size;
  const i0 = Math.floor(u);
  const j0 = Math.floor(v);
  let d = 9;
  let d2 = 9;
  let lit = 0;
  let id = 0;
  for (let j = j0 - 1; j <= j0 + 1; j++)
    for (let i = i0 - 1; i <= i0 + 1; i++) {
      const cx = i + hash2(i, j, 1);
      const cz = j + hash2(i, j, 2);
      const e = Math.hypot(u - cx, v - cz);
      if (e < d) {
        d2 = d;
        d = e;
        lit = (v - cz - (u - cx)) * 1.1;
        id = hash2(i, j, 3);
      } else if (e < d2) d2 = e;
    }
  return { d, lit, id, edge: d2 - d };
}

const GRASS: Rgb[] = [rgb(0x4d7a22), rgb(0x6b9a2c), rgb(0x8fae3c)];
const FOREST: Rgb[] = [rgb(0x15400f), rgb(0x2a6118), rgb(0x4b8a26)];
const SWAMP: Rgb[] = [rgb(0x2c3a24), rgb(0x46573a), rgb(0x667550)];
const SAND_C: Rgb[] = [rgb(0xc08c44), rgb(0xd9ab5f), rgb(0xecc98a)];
const SNOW: Rgb[] = [rgb(0xb4cde6), rgb(0xdfeaf5), rgb(0xffffff)];
const ASH: Rgb[] = [rgb(0x1d1512), rgb(0x3a2721), rgb(0x5a3d31)];
const tri = (p: Rgb[], t: number): Rgb => (t < 0.5 ? mix(p[0], p[1], t * 2) : mix(p[1], p[2], t * 2 - 1));
const ROCK_BROWN: Rgb[] = [rgb(0x33241a), rgb(0x6e523a), rgb(0xa88962)];
const ROCK_GRAY: Rgb[] = [rgb(0x23262d), rgb(0x565b63), rgb(0x9aa0a6)];
const ROCK_TAN: Rgb[] = [rgb(0x5e3a1c), rgb(0x9c6a35), rgb(0xcf9c5c)];
const ROCK_DARK: Rgb[] = [rgb(0x120d0c), rgb(0x2f211d), rgb(0x553a30)];
const LAVA: Rgb = rgb(0xff7a18);
const LAVA_HOT: Rgb = rgb(0xffd257);

/** Cor da terra em (x, z) com altura `y` (m), inclinação (gx, gz) e o ponto k da grade. */
function landColor(x: number, z: number, y: number, gx: number, gz: number, k: number): Rgb {
  weights(x, z);
  const [campos, floresta, deserto, neve, vulcao] = bw;
  const slope = Math.hypot(gx, gz);
  const fine = n3(x / 5, z / 5, 3);
  const mid = n3(x / 22 + 7, z / 22 - 3, 4);
  const big = n3(x / 110 - 5, z / 110 + 9, 4);

  // Campos: manchas de grama clara e escura. O realce é o próprio ruído iluminado do noroeste (pincelada).
  const relevoFino = (esc: number) => biomeNoise(x / esc, z / esc, 4) - biomeNoise((x - 2) / esc, (z + 2) / esc, 4);
  const grama = tri(GRASS, 0.42 + big * 1.6 + mid * 0.8 + fine * 0.5 + relevoFino(9) * 1.6);
  // Floresta: verde fechado e escuro, com pinceladas fundas. No sul, sombria e acinzentada.
  const sombria = smooth(-430, -540, z) * smooth(260, 120, x);
  const copa = 0.36 + mid * 1.3 + fine * 0.6 + relevoFino(8) * 3.2 + relevoFino(26) * 5;
  const mata = mix(tri(FOREST, copa), tri(SWAMP, 0.45 + (copa - 0.4) * 0.55 + mid * 0.5), sombria);
  // Deserto: dunas com cristas tortas.
  const duna = Math.sin((x * 0.5 + z) / 5 + n3(x / 35, z / 35, 3) * 16);
  const areia = tri(SAND_C, 0.5 + big * 0.9 + duna * 0.2 + fine * 0.25);
  // Neve: azulada nas baixadas.
  const gelo = mul(tri(SNOW, 0.48 + mid * 1.3 + big * 0.5 + fine * 0.4), 0.9);
  // Vulcão: cinza escura com rachaduras de lava perto do cone (só no desenho).
  const tv = tuft(x + mid * 14, z + fine * 12, 24);
  const cinza = tri(ASH, 0.45 + mid * 1.1 + fine * 0.5);
  let c: Rgb = [0, 0, 0];
  const add = (q: Rgb, w: number) => {
    c[0] += q[0] * w;
    c[1] += q[1] * w;
    c[2] += q[2] * w;
  };
  add(grama, campos);
  add(mata, floresta);
  add(areia, deserto);
  add(gelo, neve);
  add(cinza, vulcao);
  // Praia: só na costa baixa.
  const praia = (1 - smooth(1.1, 2.4, y + fine * 1.2)) * (1 - smooth(0.25, 0.5, slope)) * (1 - neve) * (1 - vulcao);
  c = mix(c, rgb(0xeed9a6), praia);

  // Rocha nas encostas: rachaduras em pé (o ruído corre com a altura) e camadas.
  // A montanha das minas é de pedra no alto, mesmo nos degraus.
  const alta = smooth(45, 95, y + mid * 40) * campos;
  const rk = Math.max(smooth(0.42, 0.85, slope + fine * 0.35), alta * 0.92);
  if (rk > 0.01) {
    const racha = biomeNoise((x - z * 0.35) / 4.5, y / 22 + z / 60, 4);
    const camada = biomeNoise(x / 60 + 3, y / 5, 3);
    const tom =
      0.12 +
      (1 - Math.abs(2 * racha - 1)) * 0.75 +
      (camada - 0.5) * 0.5 -
      smooth(0.06, 0, Math.abs(racha - 0.5)) * 0.25;
    const r: Rgb = [0, 0, 0];
    const addR = (p: Rgb[], w: number) => {
      const q = tri(p, tom);
      r[0] += q[0] * w;
      r[1] += q[1] * w;
      r[2] += q[2] * w;
    };
    addR(ROCK_BROWN, campos + floresta);
    addR(ROCK_TAN, deserto);
    addR(ROCK_GRAY, neve);
    addR(ROCK_DARK, vulcao);
    c = mix(c, r, rk);
  }
  // Neve nos picos (só nas serras nevadas e no topo da montanha mais alta), presa onde a encosta é menos em pé.
  const cume = smooth(70, 105, y + mid * 50) * neve + smooth(185, 205, y + fine * 20) * (1 - vulcao);
  c = mix(c, tri(SNOW, 0.8 + fine), Math.min(1, cume) * (1 - 0.8 * smooth(1.1, 2.2, slope + fine)));
  if (vulcao > 0.4) {
    // Lava (só no desenho): o fundo plano da bacia em volta dos cones, o miolo das crateras (chão bem abaixo da média
    // em volta, no alto) e rachaduras no planalto perto da bacia.
    const lago = smooth(10, 7, y + fine * 2) * (1 - smooth(0.3, 0.6, slope));
    const cratera = y > 12 ? smooth(2, 5, b16[k] - top[k] + fine * 2) : 0;
    const fenda = smooth(0.1, 0.02, tv.edge + fine * 0.08) * smooth(0.06, 0.16, n3(x / 70 + 20, z / 70 - 11, 3) + 0.05);
    const lv = Math.max(lago, cratera, fenda * smooth(20, 12, y)) * smooth(0.4, 0.8, vulcao);
    c = mix(c, mix(LAVA, LAVA_HOT, lv * lv * (0.6 + fine)), lv);
    if (lv > 0.35) return c;
  }

  // Luz do noroeste, mais o escurecido dos vales e o claro das cristas.
  const ex = -(gx * 0.8 + (((b16[k + 4] ?? 0) - (b16[k - 4] ?? 0)) / (8 * C)) * 0.5);
  const ez = -(gz * 0.8 + (((b16[k + 4 * cols] ?? 0) - (b16[k - 4 * cols] ?? 0)) / (8 * C)) * 0.5);
  const nl = Math.hypot(ex, ez, 1);
  const lit = (ex * -0.62 + ez * 0.28 + 0.73) / nl;
  const oc = Math.max(-0.3, Math.min(0.28, (top[k] - b16[k]) / 14 + (top[k] - b50[k]) / 70));
  const luz = Math.max(0.28, Math.min(1.55, 0.42 + lit * 0.82 + oc));
  c = [c[0] * luz * (luz > 1 ? 1.03 : 0.93), c[1] * luz, c[2] * luz * (luz > 1 ? 0.95 : 1.1)];
  return c;
}

/** Cor da água em (x, z). */
function waterColor(x: number, z: number, k: number): Rgb {
  // Acima do mapa (faixa do norte): a distância da última linha mais o que passou dela.
  const alem = Math.max(0, z - maxZ);
  const kk = k >= 0 ? k : (rows - 1) * cols + Math.max(0, Math.min(cols - 1, Math.round((x - minX) / C)));
  const d = toLand[kk] + alem;
  const mid = n3(x / 40, z / 40, 4);
  const lago = k >= 0 && !open[k];
  let c = mix(rgb(0x3fb6c6), rgb(0x1f86bd), smooth(3, 22, d + mid * 14));
  c = mix(c, rgb(0x14579a), smooth(18, 75, d + mid * 40));
  c = mix(c, rgb(0x0c3a74), smooth(80, 240, d + mid * 120));
  if (lago) c = mix(rgb(0x8fd3ea), rgb(0x3f9fd0), smooth(4, 45, d + mid * 20));
  // Ondas: pinceladas curtas e tortas.
  const on = biomeNoise(x / 13 + mid * 2, z / 3.6 + mid * 5, 3);
  c = mul(c, 1 + (on - 0.5) * 0.34);
  const crista = smooth(0.66, 0.72, on) * (1 - smooth(0.74, 0.8, on));
  c = mix(c, rgb(0xbfe6f2), crista * 0.28);
  if (lago) {
    // Placas de gelo.
    const g = tuft(x, z, 17);
    const placa = smooth(0.1, 0.2, g.edge) * (g.id > 0.52 ? 1 : 0) * (1 - smooth(0.42, 0.5, g.d));
    c = mix(c, rgb(0xeaf6fc), placa * 0.9);
  }
  // Espuma rente à terra e uma segunda linha quebrada.
  const fine = n3(x / 7, z / 7, 3);
  const espuma = 1 - smooth(0.8, 2.6 + fine * 2.5, d);
  const linha = Math.exp(-(((d - 7 - mid * 9) / 1.3) ** 2)) * smooth(-0.1, 0.12, fine);
  return mix(c, rgb(0xf2fbff), Math.max(espuma * 0.85, linha * 0.45));
}

const out = Buffer.alloc(W * H * 3);
const put = (px: number, py: number, c: Rgb) => {
  if (px < 0 || px >= W || py < 0 || py >= H) return;
  const p = (py * W + px) * 3;
  for (let q = 0; q < 3; q++) out[p + q] = Math.max(0, Math.min(255, Math.round(c[q] * 255)));
};
// Mar no fundo da imagem toda (a faixa a mais do norte não tem dados).
for (let py = 0; py < H; py++)
  for (let px = 0; px < W; px++) {
    const z = topZ - py * C;
    const j = Math.round((z - minZ) / C);
    const k = j >= 0 && j < rows ? j * cols + px : -1;
    if (k < 0 || water[k]) put(px, py, waterColor(minX + px * C, z, k));
  }
// Terra: cada coluna de sul para norte; o que está na frente (mais alto na tela) esconde o de trás.
const contorno = new Float32Array(W * H);
for (let i = 1; i < cols - 1; i++) {
  let horizonte = H; // linha mais alta já pintada nesta coluna
  let ultimo = -1;
  for (let j = 1; j < rows - 1; j++) {
    const k = j * cols + i;
    const y = Math.max(0, h[k]);
    const linha = (topZ - (minZ + j * C) - y * INCLINA) / C;
    if (water[k]) {
      const l = Math.floor(linha);
      // Água atrás da terra alta fica escondida; a da frente já foi pintada.
      if (l < horizonte) {
        horizonte = l;
        put(i, l, waterColor(minX + i * C, minZ + j * C, k));
      }
      ultimo = -1;
      continue;
    }
    const l = Math.floor(linha);
    if (l >= horizonte) {
      ultimo = k;
      continue;
    }
    // Contorno de tinta onde uma crista esconde o que está atrás (salto de profundidade).
    if (ultimo >= 0 && j * C - Math.floor(ultimo / cols) * C > 6) contorno[horizonte * W + i] = 1;
    const x = minX + i * C;
    const gx = (b3[k + 1] - b3[k - 1]) / (2 * C);
    const gz = (b3[k + cols] - b3[k - cols]) / (2 * C);
    const yPrev = Math.max(0, h[k - cols]);
    const n = horizonte - l;
    for (let q = 0; q < n; q++) {
      const t = n > 1 ? (q + 1) / n : 1;
      const py = horizonte - 1 - q;
      put(i, py, landColor(x, minZ + (j - 1 + t) * C, yPrev + (y - yPrev) * t, gx, gz, k));
    }
    horizonte = l;
    ultimo = -1;
  }
}
for (let k = 0; k < W * H; k++)
  if (contorno[k]) for (let q = 0; q < 3; q++) out[k * 3 + q] = Math.round(out[k * 3 + q] * 0.6);

await mkdir(dirname(SAIDA), { recursive: true });
const img = sharp(out, { raw: { width: W, height: H, channels: 3 } }).sharpen({ sigma: 0.8 });
await img.clone().webp({ quality: 86 }).toFile(SAIDA);
if (process.argv[3]) await img.clone().png().toFile(process.argv[3]);
await writeFile(
  DADOS,
  JSON.stringify({
    src: '/assets/camada1/mapa.webp',
    minX,
    maxZ: topZ,
    widthM: W * C,
    heightM: H * C,
    tilt: INCLINA,
    seaLevel: sea,
  }) + '\n',
);
console.log(`Mapa ilustrado ${W} x ${H} em ${SAIDA} (norte até z = ${maxZ.toFixed(0)}).`);

/**
 * A água do minimapa é a do jogo, não a pintura do modelo: o gerador transforma em mar o rio cinza do oeste, o
 * redemoinho e as peças azuladas soltas, e enche os vales fechados. Onde o jogo tem água (mar e vales cheios do mapa
 * sem edições) e a imagem não é azul, pinta a água pela fundura, com a beira suavizada.
 */
function aguaDoJogo(
  px: Buffer,
  width: number,
  height: number,
  channels: number,
  caixa: { minX: number; maxZ: number; widthM: number; heightM: number },
): void {
  const level = buildLayout(1);
  const hm = level.heightmap!;
  const sw = seaWaterOf(level)!;
  const { cols, rows, cell } = hm;
  /** Fundura (m) no ponto da grade, 0 no seco. */
  const fund = (i: number, j: number) => {
    if (i < 0 || j < 0 || i >= cols || j >= rows) return 3;
    const v = sw[j * cols + i];
    if (Number.isNaN(v)) return 0;
    return Math.max(0, v - groundHeight(level, hm.minX + i * cell, hm.minZ + j * cell));
  };
  /** Cor pela fundura (m): o raso da costa claro como a lâmina do jogo (até ~6 m), o fundo no azul do mar do modelo. */
  const TONS: [number, number, number, number][] = [
    [0, 0x86, 0xd6, 0xd6],
    [2, 0x52, 0xb6, 0xd0],
    [6, 0x2a, 0x86, 0xc0],
    [12, 0x1d, 0x6f, 0xae],
  ];
  const cor = (d: number): [number, number, number] => {
    let n = 1;
    while (n < TONS.length - 1 && d > TONS[n][0]) n++;
    const [d0, ...c0] = TONS[n - 1];
    const [d1, ...c1] = TONS[n];
    const t = Math.min(1, Math.max(0, (d - d0) / (d1 - d0)));
    return [0, 1, 2].map((q) => c0[q] + (c1[q] - c0[q]) * t) as [number, number, number];
  };
  const MAR = TONS[TONS.length - 1].slice(1);
  let trocados = 0;
  for (let v = 0; v < height; v++)
    for (let u = 0; u < width; u++) {
      const x = caixa.minX + ((u + 0.5) / width) * caixa.widthM;
      const z = caixa.maxZ - ((v + 0.5) / height) * caixa.heightM;
      const fi = (x - hm.minX) / cell;
      const fj = (z - hm.minZ) / cell;
      const i = Math.floor(fi);
      const j = Math.floor(fj);
      const a = fi - i;
      const b = fj - j;
      const d00 = fund(i, j);
      const d10 = fund(i + 1, j);
      const d01 = fund(i, j + 1);
      const d11 = fund(i + 1, j + 1);
      // Molhado de 0 a 1 (bilinear), para a margem não sair em escada.
      const w =
        ((d00 > 0 ? 1 : 0) * (1 - a) + (d10 > 0 ? 1 : 0) * a) * (1 - b) +
        ((d01 > 0 ? 1 : 0) * (1 - a) + (d11 > 0 ? 1 : 0) * a) * b;
      if (w <= 0) continue;
      const p = (v * width + u) * channels;
      const r = px[p];
      const g = px[p + 1];
      const bl = px[p + 2];
      const d = (d00 * (1 - a) + d10 * a) * (1 - b) + (d01 * (1 - a) + d11 * a) * b;
      // Só fica a pintura do modelo na espuma e nas poças da beira (azul claro, raso). O resto (o mar liso do modelo,
      // o redemoinho e as ondas soltas, que no jogo são mar) ganha a cor do jogo pela fundura.
      const azul = bl > r + 30 && bl >= g - 10;
      const aberto = !azul || d > 2.5 || Math.hypot(r - MAR[0], g - MAR[1], bl - MAR[2]) < 30;
      if (!aberto) continue;
      const c = cor(d / Math.max(w, 0.01));
      // Um pouco da pintura por baixo dá textura; a beira mistura com a terra.
      const k = Math.min(1, w * 1.6);
      const lum = azul || d > 2.5 ? 1 : (r + g + bl) / 3 / 128;
      for (let q = 0; q < 3; q++) {
        const agua = c[q] * (0.85 + 0.15 * lum);
        px[p + q] = Math.round(px[p + q] + (agua - px[p + q]) * k);
      }
      trocados++;
    }
  console.log(`Água do jogo pintada em ${trocados} pixels.`);
}
