// Esculpe as montanhas da Camada 1 no mapa de alturas (vale no desenho e na física). O modelo Meshy da ilha dá
// morros redondos de encosta lisa (cones e bolhas). Aqui, só onde o relevo sobe bem acima do entorno, a forma é
// refeita no estilo das referências (anime de mundo aberto): patamares largos de topo gramado e quase plano, com
// paredão de pedra entre eles, contorno irregular, e picos com cristas nas montanhas mais altas.
//
// - O relevo do modelo é amaciado (some o desenho das bolhas) e lido com o lugar torcido por ruído (os círculos viram
//   contornos irregulares), sem sair do pé nem passar do pico de cada lugar.
// - Patamares: a altura sobe em degraus de DEGRAU (varia por região); o contorno de cada degrau também ondula. Onde o
//   ruído de RAMPA é alto o degrau vira encosta suave de grama (subida a pé, morros ondulados); onde é baixo, paredão.
// - Picos: acima de PICO_INICIO de relevo, cristas e ravinas (ruído em quina) cortam a montanha.
//
// Ficam como estavam: o nascimento, a boca da caverna, as áreas planas (areas-planas-camada1.json), o mar e a costa,
// e a volta de cada edição salva no servidor (pinceladas, modelos, trilhas, peças e portais). Sempre o mesmo resultado
// para o mesmo mapa de entrada.
//
// O gerador (gerar-camada1.mjs) chama esculpirMontanhas depois de aplainar as áreas. Rodado sozinho, precisa do
// servidor no ar para proteger as edições e grava com backup em packages/server/backups/; depois rode
// npx tsx scripts/pintar-mapa-camada1.ts para o minimapa. Rodar duas vezes no mesmo mapa esculpe duas vezes: use
// --de com o mapa original (o backup) para refazer.
//
// Uso: node scripts/esculpir-montanhas-camada1.mjs [--de mapa-original.json] [--previa saida.png] [--regiao x0,z0,x1,z1]
//   --previa só desenha o relevo sombreado antes (esquerda) e depois (direita), sem gravar.

import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gravarAlturas, lerAlturas } from './layer1-dados.mjs';

const RAIZ = join(dirname(fileURLToPath(import.meta.url)), '..');
const ARQ = join(RAIZ, 'packages', 'shared', 'src', 'layer1-height.json');
export const AREAS = join(RAIZ, 'assets-src', 'mapa', 'areas-planas-camada1.json');

/** Lado (m) da grade grossa em que saem os campos (pé, pico, ruídos); o degrau é calculado em cada ponto fino. */
const GROSSA = 1.5;
/** Raio (m) do mínimo em volta que dá o pé das montanhas. */
const PE_RAIO = 45;
/** Raio (m) do máximo em volta que dá a altura do pico de cada lugar. */
const PICO_RAIO = 60;
/** Amaciamento (m, raio de cada uma de três médias) do relevo do modelo: apaga o contorno das bolhas. */
const AMACIA = 6;
/** Torção do lugar lido (m) e o tamanho das ondas dela: os contornos redondos viram irregulares. */
const TORCE = 16;
const TORCE_ONDA = 90;
/** Relevo (m) acima do pé em que a forma começa a mudar e em que muda toda. */
const RELEVO_INICIO = 5;
const RELEVO_CHEIO = 16;
/** Altura (m) de cada patamar, de uma região para outra, e o tamanho das regiões. */
const DEGRAU = [16, 30];
const REGIAO = 260;
/** Ondulação do contorno dos patamares (fração do degrau) e o tamanho das ondas (m). */
const CONTORNO = 0.7;
const CONTORNO_ONDA = 75;
/**
 * Largura (m, no chão) do paredão de cada degrau, qualquer que seja a encosta do relevo lido: o degrau inteiro sobe
 * nessa largura, então o paredão fica em pé. Antes a largura era uma fração do degrau e, onde o relevo lido era suave,
 * o "paredão" virava encosta de 40° a 60° com textura de pedra (nada a ver com as referências).
 */
const PAREDE_LARGURA = 1.2;

/** Fração do degrau, no pé e na beira de cima do paredão, que fica plana antes da quina: beira viva, sem almofada. */
const QUINA = 0.08;
/** Ondulação (m) e tamanho das ondas (m) das encostas e dos topos: sem ela o relevo amaciado parece derretido. */
const ONDULA = [
  [1.4, 22],
  [0.5, 8],
];
/** Quanto do declive do relevo fica no topo dos patamares (o resto vai para o paredão). */
const TOPO_SEGUE = 0.12;
/**
 * Inclinação máxima (m por m) do que não é paredão: onde a rampa é cheia (encosta de grama) e onde é paredão. No
 * fim, todo ponto mudado desce até respeitar a sua (a partir dos vizinhos mais baixos): morro estreito e alto do
 * modelo vira colina de grama em vez de toco de pedra, e a pedra fica só nos paredões. Picos altos têm PICO_INCL.
 */
const ENCOSTA_INCL = 0.48;
const PAREDE_INCL = 6;
const PICO_INCL = 1.1;
/** Fração do degrau a partir da qual a ponta do morro ainda ganha o último patamar (senão vira topo plano). */
const TOPO_ARREDONDA = 0.35;
/** Ruído que vira o paredão em encosta de grama (morro ondulado, subida a pé), e o tamanho das ondas dele (m). */
const RAMPA = [0.45, 0.75];
const RAMPA_ONDA = 120;
/** Trechos (m) em que cada paredão se quebra: entre um trecho de pedra e outro, encosta de grama. */
const TRECHO_ONDA = 38;
const TRECHO = [0.2, 0.45];
/** Relevo (m) em que as cristas dos picos começam e ficam inteiras, fundura delas (fração) e o tamanho (m). */
const PICO_INICIO = 90;
const PICO_CHEIO = 160;
const CRISTA = 0.22;
const CRISTA_ONDA = 70;
/** Raio (m) do nascimento que fica como está, e a faixa (m) de transição de toda área protegida. */
export const NASCIMENTO_RAIO = 60;
export const BORDA = 20;
/** Lugares fixos que ficam como estão: a boca e a sala da caverna e o caminho até ela (cave.ts). */
export const FIXOS = [
  { x: 372, z: -199.5, r: 35 },
  { x: 375, z: -230, r: 14 },
  { x: 376, z: -255, r: 14 },
];
/**
 * Folga (m) em volta das edições salvas e a faixa (m) de transição delas. Pinceladas (rocha criada, cortes, pontes)
 * ficam na altura absoluta e precisam do chão como estava; trilhas e modelos acompanham o chão, então protegem pouco.
 */
const PROTEGE_FOLGA = 4;
const PROTEGE_BORDA = 10;
/** Pontos abaixo de mar + MAR_FOLGA ficam como estão (costa, rios, lagos). */
const MAR_FOLGA = 2;

const smooth = (a, b, t) => {
  const s = Math.min(1, Math.max(0, (t - a) / (b - a)));
  return s * s * (3 - 2 * s);
};

/** Média em caixa (raio r pontos), linhas e colunas; devolve um vetor novo. */
export function caixa(a, w, h, r) {
  const tmp = new Float32Array(a.length);
  const out = new Float32Array(a.length);
  for (let j = 0; j < h; j++) {
    let s = 0;
    for (let i = -r; i <= r; i++) s += a[j * w + Math.min(w - 1, Math.max(0, i))];
    for (let i = 0; i < w; i++) {
      tmp[j * w + i] = s / (2 * r + 1);
      s += a[j * w + Math.min(w - 1, i + r + 1)] - a[j * w + Math.max(0, i - r)];
    }
  }
  for (let i = 0; i < w; i++) {
    let s = 0;
    for (let j = -r; j <= r; j++) s += tmp[Math.min(h - 1, Math.max(0, j)) * w + i];
    for (let j = 0; j < h; j++) {
      out[j * w + i] = s / (2 * r + 1);
      s += tmp[Math.min(h - 1, j + r + 1) * w + i] - tmp[Math.max(0, j - r) * w + i];
    }
  }
  return out;
}

/** Mínimo (ou máximo, com sinal -1) numa janela quadrada de raio r pontos. */
export function extremo(a, w, h, r, sinal = 1) {
  const tmp = new Float32Array(a.length);
  const out = new Float32Array(a.length);
  for (let j = 0; j < h; j++)
    for (let i = 0; i < w; i++) {
      let m = Infinity;
      for (let d = Math.max(0, i - r); d <= Math.min(w - 1, i + r); d++) m = Math.min(m, sinal * a[j * w + d]);
      tmp[j * w + i] = m;
    }
  for (let i = 0; i < w; i++)
    for (let j = 0; j < h; j++) {
      let m = Infinity;
      for (let d = Math.max(0, j - r); d <= Math.min(h - 1, j + r); d++) m = Math.min(m, tmp[d * w + i]);
      out[j * w + i] = sinal * m;
    }
  return out;
}

function dentro(poly, x, z) {
  let r = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, zi] = poly[i];
    const [xj, zj] = poly[j];
    if (zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) r = !r;
  }
  return r;
}

export function distPoligono(poly, x, z) {
  let best = Infinity;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [ax, az] = poly[j];
    const [bx, bz] = poly[i];
    const dx = bx - ax;
    const dz = bz - az;
    const t = Math.min(1, Math.max(0, ((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz)));
    best = Math.min(best, Math.hypot(x - ax - t * dx, z - az - t * dz));
  }
  return dentro(poly, x, z) ? 0 : best;
}

export function hash(i, j, n) {
  let h = Math.imul(i | 0, 374761393) ^ Math.imul(j | 0, 668265263) ^ Math.imul(n, 1274126177);
  h = Math.imul(h ^ (h >>> 13), 1103515245);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

/** Ruído de gradiente 2D (mais ou menos -1 a 1) com semente n. */
function ruido(x, z, n) {
  const i = Math.floor(x);
  const j = Math.floor(z);
  const fx = x - i;
  const fz = z - j;
  const g = (a, b) => {
    const t = hash(i + a, j + b, n) * Math.PI * 2;
    return Math.cos(t) * (fx - a) + Math.sin(t) * (fz - b);
  };
  const u = fx * fx * fx * (fx * (fx * 6 - 15) + 10);
  const v = fz * fz * fz * (fz * (fz * 6 - 15) + 10);
  const a = g(0, 0) + (g(1, 0) - g(0, 0)) * u;
  const b = g(0, 1) + (g(1, 1) - g(0, 1)) * u;
  return 1.4 * (a + (b - a) * v);
}

/** Ruído em oitavas (cada uma metade do tamanho e da força), mais ou menos -1 a 1. */
function fbm(x, z, n, oitavas = 3) {
  let s = 0;
  let a = 1;
  let f = 1;
  let t = 0;
  for (let o = 0; o < oitavas; o++) {
    s += a * ruido(x * f, z * f, n + o * 101);
    t += a;
    a *= 0.5;
    f *= 2.03;
  }
  return s / t;
}

/**
 * Altura do relevo (m acima do pé) num ponto, a partir do relevo lido rl (m), do pico do lugar (m) e dos campos do
 * lugar: degrau (m), ondulação do contorno (-1 a 1), rampa (0 = paredão, 1 = encosta) e crista (-1 a 1).
 */
function forma(rl, pico, degrau, contorno, rampa, crista, subida) {
  // Perto do pé o contorno ondula menos (senão o primeiro patamar descola do chão em ilhas soltas).
  const rn = Math.max(0, rl + contorno * CONTORNO * degrau * smooth(0, degrau, rl));
  const f = rn / degrau;
  const n = Math.floor(f);
  const fr = f - n;
  // Rampa quase binária: ou paredão ou encosta de grama (a mistura dava as encostas de pedra de meio-termo).
  const rb = smooth(0.35, 0.65, rampa);
  const cParede = Math.min(1, Math.max(0.002, (PAREDE_LARGURA * subida) / degrau));
  const c = cParede + (1 - cParede) * rb;
  const p = Math.min(1, Math.max(0, (fr - (1 - c)) / c));
  // Paredão: sobe reto entre QUINA e 1 - QUINA, com quina viva em cima e embaixo. Onde é rampa, curva suave.
  const reto = Math.min(1, Math.max(0, (p - QUINA) / (1 - 2 * QUINA)));
  const parede = reto + (p * p * (3 - 2 * p) - reto) * rb;
  let u = degrau * (n + TOPO_SEGUE * fr + (1 - TOPO_SEGUE) * parede);
  // A ponta do morro acima do último patamar inteiro vira topo quase plano (senão sobra um toco em degraus).
  const topo = degrau * Math.max(1, Math.floor(pico / degrau + TOPO_ARREDONDA));
  if (u > topo) u = topo + (u - topo) * TOPO_SEGUE;
  // Montanha alta: os patamares dão lugar a cristas e ravinas (a encosta do relevo lido, cortada).
  const k = smooth(PICO_INICIO, PICO_CHEIO, rl);
  if (k > 0) u = u + (rl - u) * k * 0.75 - k * CRISTA * rl * Math.abs(crista);
  return Math.min(pico, Math.max(0, u));
}

/**
 * Esculpe as montanhas em `alturas` (cm, linha j = z mínimo + j × cell). Muda o vetor no lugar e devolve quantos
 * pontos mudaram e quanto desceram e subiram no máximo (m).
 */
export async function esculpirMontanhas(alturas, hm, protegidos = []) {
  const { cols, rows, minX, minZ, cell, seaLevel = -Infinity } = hm;
  const passo = Math.max(1, Math.round(GROSSA / cell));
  const lado = passo * cell;
  const w = Math.ceil(cols / passo);
  const h = Math.ceil(rows / passo);
  // Grade grossa: média dos pontos finos.
  const G = new Float32Array(w * h);
  const cont = new Float32Array(w * h);
  for (let j = 0; j < rows; j++)
    for (let i = 0; i < cols; i++) {
      const k = Math.floor(j / passo) * w + Math.floor(i / passo);
      G[k] += alturas[j * cols + i] / 100;
      cont[k]++;
    }
  for (let k = 0; k < w * h; k++) G[k] /= cont[k];
  // Pé das montanhas (mínimo em volta, amaciado) e o relevo do modelo amaciado (sem o contorno das bolhas).
  const rp = Math.round(PE_RAIO / lado);
  const pe = caixa(extremo(G, w, h, rp), w, h, rp);
  const ra = Math.round(AMACIA / lado);
  const macio = caixa(caixa(caixa(G, w, h, ra), w, h, ra), w, h, ra);
  const bil = (A, x, z) => {
    const fx = Math.min(w - 1.001, Math.max(0, (x - minX) / lado - 0.5));
    const fz = Math.min(h - 1.001, Math.max(0, (z - minZ) / lado - 0.5));
    const i = Math.floor(fx);
    const j = Math.floor(fz);
    const tx = fx - i;
    const tz = fz - j;
    const q = j * w + i;
    return (A[q] * (1 - tx) + A[q + 1] * tx) * (1 - tz) + (A[q + w] * (1 - tx) + A[q + w + 1] * tx) * tz;
  };
  // Relevo lido (lugar torcido), pico do lugar e os campos de ruído, na grade grossa.
  const lido = new Float32Array(w * h);
  const degrau = new Float32Array(w * h);
  const contorno = new Float32Array(w * h);
  const rampa = new Float32Array(w * h);
  const crista = new Float32Array(w * h);
  for (let j = 0; j < h; j++)
    for (let i = 0; i < w; i++) {
      const k = j * w + i;
      const x = minX + (i + 0.5) * lado;
      const z = minZ + (j + 0.5) * lado;
      const tx = x + TORCE * fbm(x / TORCE_ONDA, z / TORCE_ONDA, 11, 2);
      const tz = z + TORCE * fbm(x / TORCE_ONDA, z / TORCE_ONDA, 13, 2);
      lido[k] = Math.max(0, bil(macio, tx, tz) - pe[k]);
      degrau[k] = DEGRAU[0] + (DEGRAU[1] - DEGRAU[0]) * smooth(-0.5, 0.5, fbm(x / REGIAO, z / REGIAO, 17, 2));
      contorno[k] = fbm(x / CONTORNO_ONDA, z / CONTORNO_ONDA, 19, 3);
      rampa[k] = Math.max(
        smooth(RAMPA[0], RAMPA[1], 0.5 + 0.5 * fbm(x / RAMPA_ONDA, z / RAMPA_ONDA, 23, 3)),
        smooth(TRECHO[0], TRECHO[1], fbm(x / TRECHO_ONDA, z / TRECHO_ONDA, 31, 2)),
      );
      crista[k] = fbm(x / CRISTA_ONDA, z / CRISTA_ONDA, 29, 3);
    }
  const relevo = new Float32Array(w * h);
  for (let k = 0; k < w * h; k++) relevo[k] = Math.max(0, G[k] - pe[k], lido[k]);
  // Quanto o relevo lido (com a ondulação do contorno) sobe por metro: dá a largura do paredão em cada ponto.
  const rnG = new Float32Array(w * h);
  for (let k = 0; k < w * h; k++)
    rnG[k] = lido[k] + contorno[k] * CONTORNO * degrau[k] * smooth(0, degrau[k], lido[k]);
  const subida = new Float32Array(w * h);
  for (let j = 1; j < h - 1; j++)
    for (let i = 1; i < w - 1; i++) {
      const k = j * w + i;
      subida[k] = Math.hypot(rnG[k + 1] - rnG[k - 1], rnG[k + w] - rnG[k - w]) / (2 * lado);
    }
  const rk = Math.round(PICO_RAIO / lado);
  const rb = Math.round(rk / 2);
  const pico = caixa(caixa(extremo(relevo, w, h, rk, -1), w, h, rb), w, h, rb);
  // Onde pode mudar (0 a 1): montanha, longe do nascimento, das áreas planas, da caverna e das edições.
  const { areas } = JSON.parse(await readFile(AREAS, 'utf8'));
  const livre = new Float32Array(w * h);
  for (let j = 0; j < h; j++)
    for (let i = 0; i < w; i++) {
      const k = j * w + i;
      const x = minX + (i + 0.5) * lado;
      const z = minZ + (j + 0.5) * lado;
      let m = smooth(RELEVO_INICIO, RELEVO_CHEIO, relevo[k]);
      if (m <= 0) continue;
      m *= smooth(NASCIMENTO_RAIO, NASCIMENTO_RAIO + BORDA, Math.hypot(x, z));
      for (const { poligono } of areas) {
        if (m <= 0) break;
        m *= smooth(0, BORDA, distPoligono(poligono, x, z));
      }
      livre[k] = m;
    }
  // Lugares protegidos: cada círculo só mexe nos pontos perto dele.
  for (const p of [...FIXOS, ...protegidos]) {
    const R = p.r + (p.borda ?? BORDA);
    const i0 = Math.max(0, Math.floor((p.x - R - minX) / lado));
    const i1 = Math.min(w - 1, Math.ceil((p.x + R - minX) / lado));
    const j0 = Math.max(0, Math.floor((p.z - R - minZ) / lado));
    const j1 = Math.min(h - 1, Math.ceil((p.z + R - minZ) / lado));
    for (let j = j0; j <= j1; j++)
      for (let i = i0; i <= i1; i++) {
        const k = j * w + i;
        if (livre[k] <= 0) continue;
        const d = Math.hypot(minX + (i + 0.5) * lado - p.x, minZ + (j + 0.5) * lado - p.z);
        livre[k] *= smooth(p.r, R, d);
      }
  }
  const r2 = Math.round(3 / lado);
  const peso = caixa(caixa(livre, w, h, r2), w, h, r2);
  for (const [x, z] of globalThis.PONTOS ?? [])
    console.log(
      `(${x}, ${z}): peso ${bil(peso, x, z).toFixed(2)} lido ${bil(lido, x, z).toFixed(1)} pico ${bil(pico, x, z).toFixed(1)} degrau ${bil(degrau, x, z).toFixed(1)} rampa ${bil(rampa, x, z).toFixed(2)}`,
    );
  // Altura nova (m) e a inclinação máxima de cada ponto (Infinity = fica como está).
  const n = cols * rows;
  const H = new Float32Array(n);
  const incl = new Float32Array(n).fill(Infinity);
  for (let j = 0; j < rows; j++) {
    const z = minZ + j * cell;
    for (let i = 0; i < cols; i++) {
      const x = minX + i * cell;
      const k = j * cols + i;
      const antes = alturas[k] / 100;
      H[k] = antes;
      const wv = bil(peso, x, z);
      if (wv <= 0.001 || antes < seaLevel + MAR_FOLGA) continue;
      const rl = bil(lido, x, z);
      const ra = bil(rampa, x, z);
      const u = forma(
        rl,
        bil(pico, x, z),
        bil(degrau, x, z),
        bil(contorno, x, z),
        ra,
        bil(crista, x, z),
        bil(subida, x, z),
      );
      let onda = 0;
      for (const [amp, tam] of ONDULA) onda += amp * fbm(x / tam, z / tam, 37 + tam, 2);
      const alvo = bil(pe, x, z) + u + onda * smooth(0, 4, u);
      H[k] = Math.max(antes + (alvo - antes) * wv, Math.min(antes, seaLevel + MAR_FOLGA));
      let s = PAREDE_INCL + (ENCOSTA_INCL - PAREDE_INCL) * smooth(0.25, 0.45, ra);
      s = Math.max(s, s + (PICO_INCL - s) * smooth(PICO_INICIO, PICO_CHEIO, rl));
      incl[k] = s / wv;
    }
  }
  // Limite de inclinação: cada ponto desce até no máximo vizinho + inclinação × distância (ida e volta, duas vezes).
  // Só vizinhos que também mudam contam: a costa, os rios e as áreas protegidas não puxam a encosta para baixo.
  const d1 = cell;
  const d2 = cell * Math.SQRT2;
  const vizinhos = (k, i, frente) => {
    const s = incl[k];
    let v = H[k];
    const a = frente ? -1 : 1;
    const lin = frente ? -cols : cols;
    const de = (p, d) => {
      if (incl[p] !== Infinity) v = Math.min(v, H[p] + s * d);
    };
    if (i + a >= 0 && i + a < cols) de(k + a, d1);
    const q = k + lin;
    if (q >= 0 && q < n) {
      de(q, d1);
      if (i > 0) de(q - 1, d2);
      if (i < cols - 1) de(q + 1, d2);
    }
    H[k] = v;
  };
  for (let volta = 0; volta < 2; volta++) {
    for (let k = 0; k < n; k++) if (incl[k] !== Infinity) vizinhos(k, k % cols, true);
    for (let k = n - 1; k >= 0; k--) if (incl[k] !== Infinity) vizinhos(k, k % cols, false);
  }
  let mudou = 0;
  let maxDesce = 0;
  let maxSobe = 0;
  for (let k = 0; k < n; k++) {
    const antes = alturas[k] / 100;
    const cm = Math.round(H[k] * 100);
    if (cm !== alturas[k]) {
      mudou++;
      maxDesce = Math.max(maxDesce, antes - H[k]);
      maxSobe = Math.max(maxSobe, H[k] - antes);
      alturas[k] = cm;
    }
  }
  return { mudou, maxDesce, maxSobe };
}

/** Relevo sombreado (luz de noroeste) de uma região, em RGB. */
function sombreado(alturas, hm, [x0, z0, x1, z1], escala) {
  const { cols, minX, minZ, cell } = hm;
  const W = Math.round((x1 - x0) / escala);
  const Hh = Math.round((z1 - z0) / escala);
  const out = Buffer.alloc(W * Hh * 3);
  const alt = (x, z) => {
    const i = Math.round((x - minX) / cell);
    const j = Math.round((z - minZ) / cell);
    return alturas[j * cols + i] / 100;
  };
  const L = [-0.5, 0.7, -0.5];
  const ll = Math.hypot(...L);
  for (let py = 0; py < Hh; py++)
    for (let px = 0; px < W; px++) {
      const x = x0 + px * escala;
      const z = z0 + py * escala;
      const e = escala;
      const gx = (alt(x + e, z) - alt(x - e, z)) / (2 * e);
      const gz = (alt(x, z + e) - alt(x, z - e)) / (2 * e);
      const nl = Math.hypot(gx, 1, gz);
      const luz = Math.max(0, (-gx * L[0] + L[1] - gz * L[2]) / nl / ll);
      const hgt = alt(x, z);
      const agua = hgt < hm.seaLevel;
      const c = 0.25 + 0.75 * luz;
      const o = (py * W + px) * 3;
      const t = Math.min(1, Math.max(0, (hgt - hm.seaLevel) / 150));
      out[o] = agua ? 60 : Math.round(255 * c * (0.55 + 0.35 * t));
      out[o + 1] = agua ? 110 : Math.round(255 * c * (0.65 + 0.2 * t));
      out[o + 2] = agua ? 160 : Math.round(255 * c * (0.45 + 0.4 * t));
    }
  return { out, W, H: Hh };
}

export async function edicoesProtegidas() {
  const servidor = process.env.SERVIDOR ?? 'http://localhost:2567';
  const ed = await (await fetch(`${servidor}/api/layer-custom/1`)).json();
  return [
    ...(ed.dug ?? []).map((d) => ({ x: d.x, z: d.z, r: (d.radius ?? 1) * 1.6 + PROTEGE_FOLGA, borda: PROTEGE_BORDA })),
    ...(ed.props ?? []).map((p) => ({ x: p.x, z: p.z, r: 1.5 * (p.scale ?? 1) + 2, borda: PROTEGE_BORDA })),
    ...(ed.trails ?? []).map((t) => ({ x: t.x, z: t.z, r: (t.radius ?? 1) + 2, borda: PROTEGE_BORDA })),
    ...(ed.pieces ?? []).map((p) => ({ x: p.x, z: p.z, r: 8, borda: PROTEGE_BORDA })),
    ...(ed.portals ?? []).map((p) => ({ x: p.x, z: p.z, r: 8, borda: PROTEGE_BORDA })),
  ];
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const arg = (nome) => {
    const i = process.argv.indexOf(nome);
    return i >= 0 ? process.argv[i + 1] : undefined;
  };
  const previa = arg('--previa');
  globalThis.PONTOS = arg('--pontos')
    ?.split(';')
    .map((p) => p.split(',').map(Number));
  const texto = await readFile(ARQ, 'utf8');
  const de = arg('--de');
  const hm = JSON.parse(de ? await readFile(de, 'utf8') : texto);
  const alturas = lerAlturas(hm);
  const antes = previa ? Int16Array.from(alturas) : null;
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
  const t0 = Date.now();
  const r = await esculpirMontanhas(alturas, hm, protegidos);
  console.log(
    `Montanhas esculpidas em ${((Date.now() - t0) / 1000).toFixed(1)} s: ${r.mudou} pontos mudaram, ` +
      `descida máxima ${r.maxDesce.toFixed(1)} m, subida máxima ${r.maxSobe.toFixed(1)} m.`,
  );
  if (previa) {
    const sharp = (await import('sharp')).default;
    const regiao = (arg('--regiao') ?? '-850,-760,700,760').split(',').map(Number);
    const escala = Math.max(0.75, (regiao[2] - regiao[0]) / 900);
    const a = sombreado(antes, hm, regiao, escala);
    const b = sombreado(alturas, hm, regiao, escala);
    const junto = Buffer.alloc(a.W * 2 * a.H * 3);
    for (let y = 0; y < a.H; y++) {
      a.out.copy(junto, y * a.W * 6, y * a.W * 3, (y + 1) * a.W * 3);
      b.out.copy(junto, y * a.W * 6 + a.W * 3, y * a.W * 3, (y + 1) * a.W * 3);
    }
    await sharp(junto, { raw: { width: a.W * 2, height: a.H, channels: 3 } })
      .png()
      .toFile(previa);
    console.log(`Prévia em ${previa}.`);
  } else {
    const pasta = join(RAIZ, 'packages', 'server', 'backups');
    await mkdir(pasta, { recursive: true });
    await writeFile(join(pasta, `layer1-height-antes-esculpir-${Date.now()}.json`), texto);
    gravarAlturas(hm, alturas);
    await writeFile(ARQ, JSON.stringify(hm));
    console.log('Gravado (backup em packages/server/backups/).');
  }
}
