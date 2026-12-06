// Gera o mapa da Subterra (camada subterrânea) por semente: salões ligados por túneis sinuosos, um abismo com saída
// pelo fundo, colunas de rocha nos salões grandes, poças de lava no salão mais fundo e coletáveis por bioma.
// Grava packages/shared/src/subterra.json: chão (`data16`) e base do teto (`ceil16`), em cm, inteiros de 16 bits em
// base64 (o mesmo formato da Camada 1), mais salões, biomas, lava e coletáveis. A física lê chão e teto como duas
// faixas de rocha por coluna (heightmap.ceilingData, ver terrain.ts); teto abaixo do chão é rocha maciça.
//
// Uso: node scripts/gerar-subterra.mjs [--semente 7331] [--previa saida.png] [--so-previa]
//   Sem --so-previa grava o JSON; a prévia (vista de cima) sai sempre, por padrão em assets-src/mapa/subterra-previa.png.
//   A prévia marca em vermelho o chão de onde não se volta ao nascimento andando (armadilha) e em rosa o chão andável que
//   não se alcança a partir dele. O script falha se algum salão ficar sem acesso ou houver armadilha.
import sharp from 'sharp';
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const RAIZ = join(dirname(fileURLToPath(import.meta.url)), '..');
const arg = (nome) => {
  const i = process.argv.indexOf(nome);
  return i >= 0 ? process.argv[i + 1] : undefined;
};
const SEMENTE = Number(arg('--semente') ?? 7331);
const PREVIA = arg('--previa') ?? join(RAIZ, 'assets-src', 'mapa', 'subterra-previa.png');
const SO_PREVIA = process.argv.includes('--so-previa');
const SAIDA = join(RAIZ, 'packages', 'shared', 'src', 'subterra.json');

// Mapa: quadrado de 600 m com o nascimento na origem, um ponto por metro.
const MEIO = 300;
const CELL = 1;
const N = (2 * MEIO) / CELL + 1;
/** Ponto da Camada 1 que fica sobre a origem da Subterra (a boca da caverna atual, ver cave.ts). */
const ORIGEM_NA_SUPERFICIE = { x: 372, z: -199.5 };

/** Quantos salões, além do da chegada. */
const SALOES = 13;
/** Espaço mínimo de rocha (m) entre dois salões. */
const VAO_ENTRE_SALOES = 42;
/** Inclinação máxima (m por m) do chão de um túnel entre dois salões. */
const RAMPA_MAX = 0.22;
/** Fundura (m) desejada do abismo abaixo do chão do salão (a queda de ~22 m mata; esta tira boa parte da vida). */
const ABISMO = 15;
/** Altura livre (m) para o boneco ficar de pé (1,8 m + folga da cabeça), usada na conferência. */
const ALTURA_LIVRE = 2.05;
/** Subida máxima (m) entre dois pontos vizinhos (1 m) que a conferência aceita andando. */
const DEGRAU = 0.9;

// ---------------------------------------------------------------------------------------------------------------
// Sorteio e ruído determinísticos

function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const rng = mulberry32(SEMENTE);
const entre = (a, b) => a + (b - a) * rng();

function hash(i, j, s) {
  let h = Math.imul(i, 374761393) ^ Math.imul(j, 668265263) ^ Math.imul(s + SEMENTE, 2147483647);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}
const suave = (t) => t * t * (3 - 2 * t);
/** Ruído de valor em [-1, 1], contínuo. */
function ruido(x, z, s) {
  const i = Math.floor(x);
  const j = Math.floor(z);
  const tx = suave(x - i);
  const tz = suave(z - j);
  const a = hash(i, j, s);
  const b = hash(i + 1, j, s);
  const c = hash(i, j + 1, s);
  const d = hash(i + 1, j + 1, s);
  return (a + (b - a) * tx + (c - a) * tz + (a - b - c + d) * tx * tz) * 2 - 1;
}
function fbm(x, z, s) {
  return ruido(x, z, s) * 0.6 + ruido(x * 2.1, z * 2.1, s + 1) * 0.28 + ruido(x * 4.3, z * 4.3, s + 2) * 0.12;
}
const limita = (v, a, b) => Math.max(a, Math.min(b, v));

// ---------------------------------------------------------------------------------------------------------------
// Salões

const saloes = [{ nome: 'Salão da Chegada', x: 0, z: 0, r: 22, H: 12, chao: 0 }];
for (let tent = 0; tent < 20000 && saloes.length < SALOES + 1; tent++) {
  const r = entre(16, 40);
  const lim = MEIO - 30 - r * 1.3;
  const x = entre(-lim, lim);
  const z = entre(-lim, lim);
  if (saloes.every((s) => Math.hypot(s.x - x, s.z - z) >= (s.r + r) * 1.3 + VAO_ENTRE_SALOES))
    saloes.push({ nome: '', x, z, r, H: limita(0.45 * r + entre(-2, 6), 8, 26), chao: NaN });
}
if (saloes.length < SALOES + 1) throw new Error(`só coube ${saloes.length} salões`);

// Túneis: árvore geradora mínima (todos ligados) e mais alguns atalhos curtos, para haver voltas.
const dist = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);
/** Dentro deste múltiplo do raio o túnel tem o chão do salão (a borda do salão varia até 1,2 raio pelo ruído). */
const BOCA = 1.3;
/** Comprimento da rampa de um túnel: a distância entre os centros menos o trecho plano dentro dos salões. */
const util = (a, b) => Math.max(20, dist(a, b) - BOCA * (a.r + b.r));
const pares = [];
for (let a = 0; a < saloes.length; a++)
  for (let b = a + 1; b < saloes.length; b++) pares.push({ a, b, L: dist(saloes[a], saloes[b]) });
pares.sort((p, q) => p.L - q.L);
const grupo = saloes.map((_, i) => i);
const raiz = (i) => (grupo[i] === i ? i : (grupo[i] = raiz(grupo[i])));
const arvore = [];
const sobras = [];
for (const p of pares) {
  if (raiz(p.a) !== raiz(p.b)) {
    grupo[raiz(p.a)] = raiz(p.b);
    arvore.push(p);
  } else sobras.push(p);
}

// Chão de cada salão: desce a partir da chegada, sem passar da rampa máxima nos túneis da árvore.
const vizinhos = saloes.map(() => []);
for (const p of arvore) {
  vizinhos[p.a].push(p.b);
  vizinhos[p.b].push(p.a);
}
const fila = [0];
while (fila.length) {
  const a = fila.shift();
  for (const b of vizinhos[a]) {
    if (!Number.isNaN(saloes[b].chao)) continue;
    const L = util(saloes[a], saloes[b]);
    // Quase sempre desce (quanto mais longe da chegada, mais fundo); às vezes sobe um pouco.
    const passo = (rng() < 0.82 ? -1 : 0.5) * entre(0.06, RAMPA_MAX * 0.9) * L;
    saloes[b].chao = Math.round((saloes[a].chao + passo) * 10) / 10;
    fila.push(b);
  }
}
const tuneis = arvore.map((p) => ({ a: p.a, b: p.b }));
let atalhos = 0;
for (const p of sobras) {
  if (atalhos >= Math.round(SALOES * 0.3)) break;
  const A = saloes[p.a];
  const B = saloes[p.b];
  if (Math.abs(A.chao - B.chao) > RAMPA_MAX * util(A, B) || p.L > 230) continue;
  // Não atravessa outro salão no caminho.
  const corta = saloes.some((s, k) => {
    if (k === p.a || k === p.b) return false;
    const t = limita(((s.x - A.x) * (B.x - A.x) + (s.z - A.z) * (B.z - A.z)) / (p.L * p.L), 0, 1);
    return Math.hypot(A.x + (B.x - A.x) * t - s.x, A.z + (B.z - A.z) * t - s.z) < s.r + 12;
  });
  if (corta) continue;
  tuneis.push({ a: p.a, b: p.b });
  atalhos++;
}

// Biomas pela fundura: perto da chegada, fungos; depois raízes, cristais de âmbar e, no mais fundo, lava.
const porFundura = saloes
  .map((s, i) => ({ i, chao: s.chao }))
  .filter((s) => s.i !== 0)
  .sort((p, q) => q.chao - p.chao);
saloes[0].bioma = 'f';
porFundura.forEach((s, k) => {
  const f = k / (porFundura.length - 1);
  saloes[s.i].bioma = k === porFundura.length - 1 ? 'l' : f < 0.34 ? 'f' : f < 0.67 ? 'r' : 'c';
});
const NOMES = {
  f: ['Gruta dos Fungos', 'Câmara Luminosa', 'Bosque de Esporos', 'Gruta do Musgo', 'Câmara do Orvalho', 'Grota Verde'],
  r: ['Salão das Raízes', 'Galeria Antiga', 'Câmara dos Ossos', 'Salão do Eco'],
  c: ['Galeria de Âmbar', 'Veio Dourado', 'Câmara dos Cristais', 'Coração de Âmbar'],
  l: ['Fornalha'],
};
const usados = { f: 0, r: 0, c: 0, l: 0 };
for (const s of saloes.slice(1)) s.nome = NOMES[s.bioma][usados[s.bioma]++ % NOMES[s.bioma].length];

// Abismo: num salão grande do meio para o fundo, um poço encostado na parede, com saída pelo fundo até outro salão.
let abismo = null;
{
  const candidatos = saloes
    .map((s, i) => ({ s, i }))
    .filter(({ s, i }) => i !== 0 && s.r >= 26 && (s.bioma === 'r' || s.bioma === 'c'));
  let melhor = null;
  for (const { s: A, i: a } of candidatos) {
    const ligados = tuneis.filter((t) => t.a === a || t.b === a).map((t) => saloes[t.a === a ? t.b : t.a]);
    for (let b = 0; b < saloes.length; b++) {
      const B = saloes[b];
      if (b === a || b === 0) continue;
      const dir = Math.atan2(B.x - A.x, B.z - A.z);
      // O poço fica do lado do salão B; nenhum túnel do salão A pode chegar por esse lado (cairia no poço).
      const livre = ligados.every((V) => {
        const d = Math.abs(((Math.atan2(V.x - A.x, V.z - A.z) - dir + 3 * Math.PI) % (2 * Math.PI)) - Math.PI);
        return d > 1.05;
      });
      if (!livre) continue;
      const pr = 0.45 * A.r;
      const px = A.x + Math.sin(dir) * (A.r - pr);
      const pz = A.z + Math.cos(dir) * (A.r - pr);
      const L = Math.max(20, Math.hypot(B.x - px, B.z - pz) - BOCA * (pr + B.r));
      const desejo = A.chao - ABISMO;
      const fundo = limita(desejo, B.chao - RAMPA_MAX * L, B.chao + RAMPA_MAX * L);
      if (A.chao - fundo < 12) continue;
      const nota = Math.abs(fundo - desejo) + L * 0.02;
      if (!melhor || nota < melhor.nota) melhor = { nota, a, b, px, pz, pr, fundo };
    }
  }
  if (melhor) {
    abismo = melhor;
    saloes[melhor.a].nome = 'Salão do Abismo';
  }
}

// Colunas de rocha nos salões grandes, longe das entradas dos túneis e do poço.
const colunas = [];
for (let i = 1; i < saloes.length; i++) {
  const A = saloes[i];
  if (A.r < 27) continue;
  const entradas = tuneis
    .filter((t) => t.a === i || t.b === i)
    .map((t) => saloes[t.a === i ? t.b : t.a])
    .map((V) => Math.atan2(V.x - A.x, V.z - A.z));
  if (abismo?.a === i) entradas.push(Math.atan2(abismo.px - A.x, abismo.pz - A.z));
  const quantas = Math.floor(entre(2, 5));
  for (let k = 0, tent = 0; k < quantas && tent < 40; tent++) {
    const ang = entre(0, Math.PI * 2);
    const longe = entradas.every((e) => Math.abs(((ang - e + 3 * Math.PI) % (2 * Math.PI)) - Math.PI) > 0.6);
    if (!longe) continue;
    const d = entre(0.35, 0.7) * A.r;
    const c = { x: A.x + Math.sin(ang) * d, z: A.z + Math.cos(ang) * d, r: entre(1.6, 3.2) };
    if (colunas.some((o) => Math.hypot(o.x - c.x, o.z - c.z) < o.r + c.r + 6)) continue;
    colunas.push(c);
    k++;
  }
}

// Caminho sinuoso de cada túnel: pontos a cada 5 m, com desvio lateral pelo ruído (zero nas pontas). O chão fica no
// do salão de cada ponta até sair dele (BOCA × raio) e só entre as duas bocas sobe ou desce, em linha reta pelo
// comprimento do caminho: assim o túnel encontra o salão no mesmo nível, sem degrau na entrada.
function trilho(A, B, chaoA, chaoB, s, rA = A.r, rB = B.r) {
  const L = Math.hypot(B.x - A.x, B.z - A.z);
  const passos = Math.max(4, Math.round(L / 5));
  const nx = -(B.z - A.z) / L;
  const nz = (B.x - A.x) / L;
  const amp = entre(6, 18);
  const pts = [];
  for (let k = 0; k <= passos; k++) {
    const t = k / passos;
    const lado = amp * Math.sin(Math.PI * t) * ruido(t * L * 0.03, 0.5, s);
    pts.push({ x: A.x + (B.x - A.x) * t + nx * lado, z: A.z + (B.z - A.z) * t + nz * lado, t, s: 0 });
  }
  for (let k = 1; k < pts.length; k++)
    pts[k].s = pts[k - 1].s + Math.hypot(pts[k].x - pts[k - 1].x, pts[k].z - pts[k - 1].z);
  const total = pts[pts.length - 1].s;
  // Bocas: onde o caminho sai do círculo de cada salão (procura em passos de 0,5 m pela polilinha).
  const ponto = (sv) => {
    let k = 0;
    while (k + 2 < pts.length && pts[k + 1].s < sv) k++;
    const u = (sv - pts[k].s) / Math.max(1e-6, pts[k + 1].s - pts[k].s);
    return { x: pts[k].x + (pts[k + 1].x - pts[k].x) * u, z: pts[k].z + (pts[k + 1].z - pts[k].z) * u };
  };
  let sA = 0;
  for (let sv = 0; sv <= total; sv += 0.5) {
    const p = ponto(sv);
    if (Math.hypot(p.x - A.x, p.z - A.z) <= rA * BOCA) sA = sv;
  }
  let sB = total;
  for (let sv = total; sv >= 0; sv -= 0.5) {
    const p = ponto(sv);
    if (Math.hypot(p.x - B.x, p.z - B.z) <= rB * BOCA) sB = sv;
  }
  if (sB - sA < 10) {
    const meio = (sA + sB) / 2;
    sA = meio - 5;
    sB = meio + 5;
  }
  return { pts, chaoA, chaoB, sA, sB, w: entre(2.6, 4.2), H: entre(4.6, 7), s };
}
/** Chão do túnel a `sv` metros do começo do caminho. */
const chaoDoTrilho = (tr, sv) => tr.chaoA + (tr.chaoB - tr.chaoA) * limita((sv - tr.sA) / (tr.sB - tr.sA), 0, 1);
const trilhos = tuneis.map((t, k) => trilho(saloes[t.a], saloes[t.b], saloes[t.a].chao, saloes[t.b].chao, 100 + k));
const saidaAbismo = abismo
  ? trilho({ x: abismo.px, z: abismo.pz }, saloes[abismo.b], abismo.fundo, saloes[abismo.b].chao, 99, abismo.pr)
  : null;

// ---------------------------------------------------------------------------------------------------------------
// Campo: para cada ponto, a altura livre (h) e o chão (f). Teto = f + h; h negativo é rocha.

/** Altura livre de um espaço de altura H a `d` metros para dentro da parede: arco (raiz), vertical na base. */
const arco = (d, H, E) => (d <= 0 ? 3 * d : H * Math.sqrt(Math.min(1, d / E)));

/** Distância (m) até a polilinha, com o parâmetro t (0 a 1) e o comprimento s do caminho no ponto mais perto. */
function pertoDoTrilho(tr, x, z) {
  let best = Infinity;
  let bt = 0;
  let bs = 0;
  for (let k = 0; k + 1 < tr.pts.length; k++) {
    const p = tr.pts[k];
    const q = tr.pts[k + 1];
    const vx = q.x - p.x;
    const vz = q.z - p.z;
    const u = limita(((x - p.x) * vx + (z - p.z) * vz) / (vx * vx + vz * vz), 0, 1);
    const d = Math.hypot(p.x + vx * u - x, p.z + vz * u - z);
    if (d < best) {
      best = d;
      bt = p.t + (q.t - p.t) * u;
      bs = p.s + (q.s - p.s) * u;
    }
  }
  return { d: best, t: bt, s: bs };
}
const caixa = (tr, folga) => {
  let x0 = Infinity;
  let x1 = -Infinity;
  let z0 = Infinity;
  let z1 = -Infinity;
  for (const p of tr.pts) {
    x0 = Math.min(x0, p.x);
    x1 = Math.max(x1, p.x);
    z0 = Math.min(z0, p.z);
    z1 = Math.max(z1, p.z);
  }
  return { x0: x0 - folga, x1: x1 + folga, z0: z0 - folga, z1: z1 + folga };
};
for (const tr of trilhos) tr.caixa = caixa(tr, tr.w * 1.6 + 6);
if (saidaAbismo) saidaAbismo.caixa = caixa(saidaAbismo, saidaAbismo.w * 1.6 + 6);

/** Uma feição (salão ou túnel) no ponto: altura livre, chão e de qual salão é o bioma. */
function feicoes(x, z) {
  const out = [];
  for (let i = 0; i < saloes.length; i++) {
    const A = saloes[i];
    const dc = Math.hypot(x - A.x, z - A.z);
    if (dc > A.r * 1.4 + 8) continue;
    const ang = Math.atan2(x - A.x, z - A.z);
    const R = A.r * (1 + 0.2 * fbm(Math.sin(ang) * 2.2 + i * 7, Math.cos(ang) * 2.2, 11));
    const d = R - dc;
    const H = A.H * (1 + 0.18 * fbm(x / 9, z / 9, 21));
    const chao = A.chao + 0.7 * fbm(x / 14, z / 14, 31);
    out.push({ h: arco(d, H, Math.min(H * 0.9, A.r * 0.5)), chao, bioma: A.bioma });
  }
  for (const tr of trilhos) {
    const c = tr.caixa;
    if (x < c.x0 || x > c.x1 || z < c.z0 || z > c.z1) continue;
    const { d: dl, t, s: sv } = pertoDoTrilho(tr, x, z);
    const w = tr.w * (1 + 0.25 * ruido(t * 12, 3.3, tr.s));
    const H = tr.H * (1 + 0.15 * fbm(x / 7, z / 7, 41));
    const chao = chaoDoTrilho(tr, sv) + 0.3 * Math.sin(Math.PI * t) * fbm(x / 10, z / 10, 51);
    const tun = tuneis[trilhos.indexOf(tr)];
    out.push({ h: arco(w - dl, H, Math.min(H * 0.9, w)), chao, bioma: saloes[t < 0.5 ? tun.a : tun.b].bioma });
  }
  return out;
}

const chao = new Float32Array(N * N);
const teto = new Float32Array(N * N);
const bioma = new Uint8Array(N * N); // código do caractere do bioma; 'x' na rocha
const lava = new Uint8Array(N * N);

// Poças de lava no salão mais fundo, longe das entradas.
const pocas = [];
{
  const i = saloes.findIndex((s) => s.bioma === 'l');
  const A = saloes[i];
  const entradas = tuneis
    .filter((t) => t.a === i || t.b === i)
    .map((t) => saloes[t.a === i ? t.b : t.a])
    .map((V) => Math.atan2(V.x - A.x, V.z - A.z));
  for (let k = 0, tent = 0; k < 4 && tent < 60; tent++) {
    const ang = entre(0, Math.PI * 2);
    if (!entradas.every((e) => Math.abs(((ang - e + 3 * Math.PI) % (2 * Math.PI)) - Math.PI) > 0.7)) continue;
    const d = entre(0.25, 0.6) * A.r;
    const p = { x: A.x + Math.sin(ang) * d, z: A.z + Math.cos(ang) * d, radius: entre(3.5, 0.22 * A.r + 3) };
    if (pocas.some((o) => Math.hypot(o.x - p.x, o.z - p.z) < o.radius + p.radius + 4)) continue;
    pocas.push(p);
    k++;
  }
  A.pocas = pocas;
}

console.time('campo');
for (let j = 0; j < N; j++) {
  const z = -MEIO + j * CELL;
  for (let i = 0; i < N; i++) {
    const x = -MEIO + i * CELL;
    const k = j * N + i;
    const fs = feicoes(x, z);
    let h = -50;
    let f = 0;
    let soma = 0;
    let pesado = 0;
    let bio = 'x';
    let hb = -Infinity;
    for (const ft of fs) {
      if (ft.h > h) h = ft.h;
      if (ft.h > hb) {
        hb = ft.h;
        bio = ft.bioma;
      }
      if (ft.h > 0) {
        const w = ft.h * ft.h;
        soma += w * ft.chao;
        pesado += w;
      }
    }
    if (pesado > 0) f = soma / pesado;
    else if (fs.length) f = fs.reduce((m, ft) => (ft.h > m.h ? ft : m), fs[0]).chao;
    // Colunas de rocha.
    for (const c of colunas) {
      const dp = Math.hypot(x - c.x, z - c.z) - c.r * (1 + 0.15 * ruido(x * 0.4, z * 0.4, 61));
      if (dp < 6) h = Math.min(h, 3 * dp);
    }
    // Abismo e a saída dele: o chão afunda (borda quase vertical) e o teto continua o do salão.
    if (abismo) {
      const cortes = [];
      const dp = abismo.pr * (1 + 0.12 * ruido(x * 0.15, z * 0.15, 71)) - Math.hypot(x - abismo.px, z - abismo.pz);
      cortes.push({ d: dp, chao: abismo.fundo, h: arco(dp, h + f - abismo.fundo, 4) });
      const c = saidaAbismo.caixa;
      if (x >= c.x0 && x <= c.x1 && z >= c.z0 && z <= c.z1) {
        const { d: dl, s: sv } = pertoDoTrilho(saidaAbismo, x, z);
        const ds = saidaAbismo.w - dl;
        const fc = chaoDoTrilho(saidaAbismo, sv);
        cortes.push({ d: ds, chao: fc, h: arco(ds, saidaAbismo.H, saidaAbismo.w) });
      }
      for (const ct of cortes) {
        if (ct.d <= 0) continue;
        const s = Math.min(1, ct.d / 0.75);
        const novo = Math.min(f, f + (ct.chao - f) * s);
        const tetoAntes = f + h;
        f = novo;
        h = Math.max(tetoAntes, ct.chao + ct.h) - f;
        if (bio === 'x') bio = saloes[abismo.b].bioma;
      }
    }
    // Lava: poça rasa e plana, um pouco abaixo do chão do salão.
    for (const p of pocas) {
      const dp = p.radius * (1 + 0.15 * ruido(x * 0.3, z * 0.3, 81)) - Math.hypot(x - p.x, z - p.z);
      if (dp > 0 && h > 0) {
        lava[k] = 1;
        f -= 0.4 * Math.min(1, dp / 1.5);
        h += 0.4 * Math.min(1, dp / 1.5);
      }
    }
    // Borda do mapa: rocha.
    const borda = MEIO - Math.max(Math.abs(x), Math.abs(z));
    if (borda < 6) h = Math.min(h, 3 * (borda - 6));
    // Rocha funda (mais de 3 m para dentro da parede): chão 0 e teto -1, valores fixos que comprimem bem no bundle. A
    // coluna continua maciça, e entre ela e a vizinha a interpolação de chão e teto segue com teto abaixo do chão.
    if (h < -3) {
      chao[k] = 0;
      teto[k] = -1;
    } else {
      chao[k] = f;
      teto[k] = f + Math.max(h, -5);
    }
    bioma[k] = (h > 0 ? bio : 'x').charCodeAt(0);
  }
}
console.timeEnd('campo');

// ---------------------------------------------------------------------------------------------------------------
// Conferência: quem anda a partir do nascimento alcança todos os salões e sempre consegue voltar.

const livre = (k) => teto[k] - chao[k] >= ALTURA_LIVRE && !lava[k];
const VIZ = [1, -1, N, -N];
function espalha(inicio, sobe) {
  const vis = new Uint8Array(N * N);
  const pilha = [inicio];
  vis[inicio] = 1;
  while (pilha.length) {
    const a = pilha.pop();
    const ai = a % N;
    for (const dk of VIZ) {
      const b = a + dk;
      if (b < 0 || b >= N * N || vis[b]) continue;
      if ((dk === 1 && ai === N - 1) || (dk === -1 && ai === 0)) continue;
      if (!livre(b)) continue;
      // Ida (sobe = chão de b menos o de a): sobe no máximo um degrau; descer é livre (queda). Volta: o contrário.
      const subida = sobe ? chao[b] - chao[a] : chao[a] - chao[b];
      if (subida > DEGRAU) continue;
      vis[b] = 1;
      pilha.push(b);
    }
  }
  return vis;
}
const origem = MEIO * N + MEIO;
if (!livre(origem)) throw new Error('o nascimento ficou dentro da rocha');
const ida = espalha(origem, true);
const volta = espalha(origem, false);
let armadilhas = 0;
let ilhas = 0;
for (let k = 0; k < N * N; k++) {
  if (ida[k] && !volta[k]) armadilhas++;
  if (livre(k) && !ida[k]) ilhas++;
}
const semAcesso = [];
for (const s of saloes) {
  let ok = false;
  for (let dz = -6; dz <= 6 && !ok; dz++)
    for (let dx = -6; dx <= 6 && !ok; dx++) {
      const i = Math.round((s.x + MEIO) / CELL) + dx;
      const j = Math.round((s.z + MEIO) / CELL) + dz;
      if (ida[j * N + i] && volta[j * N + i]) ok = true;
    }
  if (!ok) semAcesso.push(s.nome);
}
if (abismo) {
  const i = Math.round((abismo.px + MEIO) / CELL);
  const j = Math.round((abismo.pz + MEIO) / CELL);
  if (!volta[j * N + i]) semAcesso.push('fundo do abismo (sem saída)');
}

// ---------------------------------------------------------------------------------------------------------------
// Coletáveis por bioma, só em chão alcançável, perto das paredes (os veios ficam na rocha).

const coletaveis = [];
const TIPOS = {
  f: [{ kind: 'fungal_spore', size: 'pequeno', n: 3 }],
  r: [{ kind: 'cave_pearl', size: 'pequeno', n: 2 }],
  c: [
    { kind: 'amber_shard', size: 'medio', n: 3 },
    { kind: 'amber_shard', size: 'grande', n: 1 },
  ],
  l: [{ kind: 'amber_shard', size: 'grande', n: 2 }],
};
for (const s of saloes.slice(1)) {
  for (const tipo of TIPOS[s.bioma]) {
    for (let k = 0, tent = 0; k < tipo.n && tent < 200; tent++) {
      const ang = entre(0, Math.PI * 2);
      const d = entre(0.5, 0.92) * s.r;
      const x = Math.round(s.x + Math.sin(ang) * d);
      const z = Math.round(s.z + Math.cos(ang) * d);
      const kk = (z + MEIO) * N + (x + MEIO);
      if (!ida[kk] || !volta[kk]) continue;
      if (coletaveis.some((c) => Math.hypot(c.x - x, c.z - z) < 8)) continue;
      coletaveis.push({ x, z, kind: tipo.kind, y: 0, size: tipo.size });
      k++;
    }
  }
}

// ---------------------------------------------------------------------------------------------------------------
// Relatório, prévia e gravação

let minChao = Infinity;
let maxChao = -Infinity;
for (let k = 0; k < N * N; k++)
  if (teto[k] > chao[k]) {
    minChao = Math.min(minChao, chao[k]);
    maxChao = Math.max(maxChao, chao[k]);
  }
console.log(
  `Semente ${SEMENTE}: ${saloes.length} salões, ${tuneis.length} túneis (${atalhos} atalhos), ${colunas.length} colunas`,
);
for (const s of saloes)
  console.log(
    `  ${s.nome.padEnd(20)} (${s.x.toFixed(0)}, ${s.z.toFixed(0)}) raio ${s.r.toFixed(0)} m, chão ${s.chao.toFixed(1)} m, teto ${s.H.toFixed(0)} m, bioma ${s.bioma}`,
  );
if (abismo)
  console.log(
    `  abismo em ${saloes[abismo.a].nome}: ${(saloes[abismo.a].chao - abismo.fundo).toFixed(1)} m de queda, saída para ${saloes[abismo.b].nome}`,
  );
console.log(
  `Chão de ${minChao.toFixed(1)} a ${maxChao.toFixed(1)} m; ${pocas.length} poças de lava; ${coletaveis.length} coletáveis`,
);
console.log(`Armadilhas: ${armadilhas} pontos; chão andável fora de alcance: ${ilhas} pontos`);

await previa(PREVIA);
if (semAcesso.length || armadilhas > 0) {
  console.error(
    `FALHA: ${semAcesso.length ? `sem acesso: ${semAcesso.join(', ')}` : ''} ${armadilhas ? `${armadilhas} pontos de armadilha` : ''}`,
  );
  process.exit(1);
}

if (!SO_PREVIA) {
  const i16 = (arr) =>
    Buffer.from(Int16Array.from(arr, (v) => limita(Math.round(v * 100), -32767, 32767)).buffer).toString('base64');
  // Biomas numa grade de 4 m (o caractere do ponto do meio de cada quadrado).
  const BC = 4;
  const bn = Math.floor((2 * MEIO) / BC);
  let biomas = '';
  for (let j = 0; j < bn; j++)
    for (let i = 0; i < bn; i++) {
      const k = Math.round((j * BC + BC / 2) / CELL) * N + Math.round((i * BC + BC / 2) / CELL);
      biomas += lava[k] ? 'l' : String.fromCharCode(bioma[k]);
    }
  const json = {
    nome: 'Subterra',
    semente: SEMENTE,
    gerado: new Date().toISOString().slice(0, 10),
    cell: CELL,
    cols: N,
    rows: N,
    minX: -MEIO,
    minZ: -MEIO,
    scale: 1,
    offset: [0, 0, 0],
    origemNaSuperficie: ORIGEM_NA_SUPERFICIE,
    data16: i16(chao),
    ceil16: i16(teto),
    biomas: { cell: BC, cols: bn, rows: bn, minX: -MEIO, minZ: -MEIO, data: biomas },
    saloes: saloes.map((s) => ({
      nome: s.nome,
      x: +s.x.toFixed(1),
      z: +s.z.toFixed(1),
      r: +s.r.toFixed(1),
      chao: s.chao,
      teto: +s.H.toFixed(1),
      bioma: s.bioma,
    })),
    lava: pocas.map((p) => ({ x: +p.x.toFixed(1), z: +p.z.toFixed(1), radius: +p.radius.toFixed(1) })),
    coletaveis,
  };
  await writeFile(SAIDA, JSON.stringify(json));
  console.log(`Gravado ${SAIDA} (${(JSON.stringify(json).length / 1e6).toFixed(2)} MB)`);
}

async function previa(arq) {
  const S = 2;
  const W = N * S;
  const px = Buffer.alloc(W * W * 3);
  const cores = { f: [70, 170, 120], r: [150, 110, 80], c: [230, 160, 50], l: [170, 60, 40], x: [24, 22, 28] };
  for (let j = 0; j < N; j++)
    for (let i = 0; i < N; i++) {
      const k = j * N + i;
      let c;
      const h = teto[k] - chao[k];
      if (h <= 0) c = cores.x;
      else if (lava[k]) c = [255, 110, 20];
      else {
        const prof = limita((chao[k] - minChao) / Math.max(1, maxChao - minChao), 0, 1);
        const luz = (0.45 + 0.55 * prof) * (h < ALTURA_LIVRE ? 0.55 : 1);
        c = cores[String.fromCharCode(bioma[k])].map((v) => v * luz);
        if (livre(k) && ida[k] && !volta[k]) c = [255, 30, 30];
        else if (livre(k) && !ida[k]) c = [200, 80, 200];
      }
      // Linha de cima da imagem é o maior z (norte em cima, como o minimapa).
      for (let sy = 0; sy < S; sy++)
        for (let sx = 0; sx < S; sx++) {
          const p = ((N - 1 - j) * S + sy) * W + i * S + sx;
          px[p * 3] = c[0];
          px[p * 3 + 1] = c[1];
          px[p * 3 + 2] = c[2];
        }
    }
  const ponto = (x, z, cor, r) => {
    const ci = (x + MEIO) * S;
    const cj = (MEIO - z) * S;
    for (let dy = -r; dy <= r; dy++)
      for (let dx = -r; dx <= r; dx++) {
        const pi = Math.round(ci + dx);
        const pj = Math.round(cj + dy);
        if (pi < 0 || pj < 0 || pi >= W || pj >= W || dx * dx + dy * dy > r * r) continue;
        const p = pj * W + pi;
        px.set(cor, p * 3);
      }
  };
  for (const c of coletaveis) ponto(c.x, c.z, c.kind === 'amber_shard' ? [255, 220, 60] : [230, 240, 255], 3);
  ponto(0, 0, [255, 255, 255], 5);
  await mkdir(dirname(arq), { recursive: true });
  await sharp(px, { raw: { width: W, height: W, channels: 3 } })
    .png()
    .toFile(arq);
  console.log(`Prévia ${W} x ${W} em ${arq}`);
}
