// Talha os paredões da Camada 1 em lajes (no mapa de alturas, então vale no desenho e na física). Só onde o relevo é
// paredão (inclinação acima da faixa de cascalho, SLOPE_DEG.cascalho = 52° em client/src/game/TerrainMaterial.ts),
// a ladeira lisa vira degraus: um patamar quase plano (onde a grama aparece) e um espelho em pé, como blocos de rocha
// empilhados. Cada bloco (célula de Voronoi de ~BLOCO m no chão) tem a sua altura de degrau, o seu começo e um
// patamar um pouco torto, então os degraus não formam curvas de nível e há quinas entre blocos vizinhos.
//
// Só tira altura (nunca põe): o topo do paredão, onde se pisa, fica onde estava. Não desce abaixo do pé do paredão
// em volta (PE_RAIO) nem do mar. Os degraus ficam mais altos que MANTLE_MAX_HEIGHT: não viram escada.
//
// O gerador (gerar-camada1.mjs) chama talharParedoes depois de aplainar as áreas, então o efeito fica ao gerar de novo.
// Rodado sozinho, aplica no mapa atual (backup em packages/server/backups/). Depois rode
// npx tsx scripts/pintar-mapa-camada1.ts para o minimapa.
//
// Uso: node scripts/talhar-paredoes-camada1.mjs [--previa]   (--previa só conta, não grava)

import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gravarAlturas, lerAlturas } from './layer1-dados.mjs';

const RAIZ = join(dirname(fileURLToPath(import.meta.url)), '..');
const ARQ = join(RAIZ, 'packages', 'shared', 'src', 'layer1-height.json');

const RAD = Math.PI / 180;
/** Inclinação em que o talho começa e em que já vale inteiro (graus): a faixa paredão da textura. */
const INICIO_GRAUS = 48;
const CHEIO_GRAUS = 58;
/** Lado (m) dos blocos no chão (células de Voronoi). */
const BLOCO = 9;
/** Altura do degrau (m), sorteada por bloco. */
const DEGRAU = [4, 4];
/** Fração do degrau que é espelho (em pé); o resto é patamar. */
const ESPELHO = 0.15;
/** Inclinação máxima do patamar de cada bloco (m por m), para não ficar tudo nivelado. */
const PATAMAR_TORTO = 0.08;
/** Raio (m) em que se procura o pé do paredão: o talho não desce abaixo dele. */
const PE_RAIO = 8;
/** Raio (m) do amaciamento usado só para medir a inclinação (o mapa tem degraus de célula). */
const MEDIR_RAIO = 1.5;
/** Não mexe perto do nascimento (m). */
const NASCIMENTO_RAIO = 40;
/** Quanto (m) o talho alarga para os dois lados do paredão, e a borda (m) em que ele some aos poucos. */
const FAIXA = 5;
const FAIXA_BORDA = 2;
/** Raio (m) do relevo amaciado de onde saem os degraus. */
const PERFIL_RAIO = 3.5;
/** O degrau que sobe no pé fica pelo menos isto (m) abaixo do topo em volta. */
const TOPO_FOLGA = 0.5;
/** Quanto (m) cada ponto pode subir ou descer, no máximo. */
const MAX_MUDA = 4;
/** Folga (m) em volta de cada edição salva que não é talhada. */
const PROTEGE_FOLGA = 4;

const smooth = (a, b, t) => {
  const s = Math.min(1, Math.max(0, (t - a) / (b - a)));
  return s * s * (3 - 2 * s);
};

function hash(i, j, n) {
  let h = Math.imul(i, 374761393) ^ Math.imul(j, 668265263) ^ Math.imul(n, 1274126177);
  h = Math.imul(h ^ (h >>> 13), 1103515245);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

/** Média em caixa (raio r células), linhas e colunas. */
function caixa(a, w, h, r) {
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

/** Mínimo numa janela quadrada (raio r células), linhas e colunas. */
function minimo(a, w, h, r) {
  const tmp = new Float32Array(a.length);
  const out = new Float32Array(a.length);
  for (let j = 0; j < h; j++)
    for (let i = 0; i < w; i++) {
      let m = Infinity;
      for (let d = Math.max(0, i - r); d <= Math.min(w - 1, i + r); d++) m = Math.min(m, a[j * w + d]);
      tmp[j * w + i] = m;
    }
  for (let i = 0; i < w; i++)
    for (let j = 0; j < h; j++) {
      let m = Infinity;
      for (let d = Math.max(0, j - r); d <= Math.min(h - 1, j + r); d++) m = Math.min(m, tmp[d * w + i]);
      out[j * w + i] = m;
    }
  return out;
}

/** Bloco (célula de Voronoi) de (x, z): degrau, começo e inclinação do patamar. */
function bloco(x, z) {
  const px = x / BLOCO;
  const pz = z / BLOCO;
  const bi = Math.floor(px);
  const bj = Math.floor(pz);
  let best = Infinity;
  let ci = 0;
  let cj = 0;
  for (let dj = -1; dj <= 1; dj++)
    for (let di = -1; di <= 1; di++) {
      const i = bi + di;
      const j = bj + dj;
      const sx = i + 0.1 + 0.8 * hash(i, j, 1);
      const sz = j + 0.1 + 0.8 * hash(i, j, 2);
      const d = (px - sx) ** 2 + (pz - sz) ** 2;
      if (d < best) {
        best = d;
        ci = i;
        cj = j;
      }
    }
  const passo = DEGRAU[0] + hash(ci, cj, 3) * (DEGRAU[1] - DEGRAU[0]);
  return {
    passo,
    inicio: 0,
    ax: (hash(ci, cj, 5) - 0.5) * 2 * PATAMAR_TORTO,
    az: (hash(ci, cj, 6) - 0.5) * 2 * PATAMAR_TORTO,
  };
}

/**
 * Talha os paredões em `alturas` (cm, linha j = z mínimo + j × cell). Muda o vetor no lugar e devolve quantos pontos
 * mudaram e quanto desceram no máximo (m).
 */
export function talharParedoes(alturas, { cols, rows, minX, minZ, cell, seaLevel = -Infinity }, protegidos = []) {
  const n = cols * rows;
  // Círculos que não mudam (edições salvas: pinceladas, modelos, trilhas): o relevo debaixo deles fica como está.
  const fixo = new Uint8Array(n);
  for (const { x, z, r } of protegidos) {
    const i0 = Math.max(0, Math.floor((x - r - minX) / cell));
    const i1 = Math.min(cols - 1, Math.ceil((x + r - minX) / cell));
    const j0 = Math.max(0, Math.floor((z - r - minZ) / cell));
    const j1 = Math.min(rows - 1, Math.ceil((z + r - minZ) / cell));
    for (let j = j0; j <= j1; j++)
      for (let i = i0; i <= i1; i++)
        if (Math.hypot(minX + i * cell - x, minZ + j * cell - z) <= r) fixo[j * cols + i] = 1;
  }
  const H = new Float32Array(n);
  for (let k = 0; k < n; k++) H[k] = alturas[k] / 100;
  const S = caixa(H, cols, rows, Math.max(1, Math.round(MEDIR_RAIO / cell)));
  const pe = minimo(H, cols, rows, Math.round(PE_RAIO / cell));
  const neg = new Float32Array(n);
  for (let k = 0; k < n; k++) neg[k] = -H[k];
  const topoNeg = minimo(neg, cols, rows, Math.round(PE_RAIO / cell));
  const t0 = Math.tan(INICIO_GRAUS * RAD);
  const t1 = Math.tan(CHEIO_GRAUS * RAD);
  // Peso do paredão, alargado FAIXA m para os dois lados (o paredão no mapa tem 2 ou 3 células: sem alargar não sobra
  // lugar para patamar) e amaciado na borda.
  const negW = new Float32Array(n);
  for (let j = 1; j < rows - 1; j++)
    for (let i = 1; i < cols - 1; i++) {
      const k = j * cols + i;
      const gx = (S[k + 1] - S[k - 1]) / (2 * cell);
      const gz = (S[k + cols] - S[k - cols]) / (2 * cell);
      negW[k] = -smooth(t0, t1, Math.hypot(gx, gz));
    }
  const largo = minimo(negW, cols, rows, Math.round(FAIXA / cell));
  for (let k = 0; k < n; k++) largo[k] = -largo[k];
  const W = caixa(largo, cols, rows, Math.max(1, Math.round(FAIXA_BORDA / cell)));
  // Perfil de referência: o relevo amaciado espalha o paredão pela faixa, e os degraus saem dele (descem na beira de
  // cima, sobem no pé).
  const R = caixa(H, cols, rows, Math.max(1, Math.round(PERFIL_RAIO / cell)));
  let mudou = 0;
  let maxDesce = 0;
  let maxSobe = 0;
  for (let j = 1; j < rows - 1; j++) {
    for (let i = 1; i < cols - 1; i++) {
      const k = j * cols + i;
      // Tudo ou nada: degrau pela metade (borda da faixa) vira escada de 1 a 2 m, que se sobe pulando e escalando.
      if (W[k] < 0.5 || fixo[k]) continue;
      const w = 1;
      const x = minX + i * cell;
      const z = minZ + j * cell;
      if (Math.hypot(x, z) < NASCIMENTO_RAIO) continue;
      const h = H[k];
      if (h < seaLevel + 0.4) continue;
      const b = bloco(x, z);
      // Degrau: patamar na base da faixa e espelho em pé nos últimos ESPELHO do degrau.
      const base = b.inicio + b.ax * x + b.az * z;
      const f = (R[k] - base) / b.passo;
      const fi = Math.floor(f);
      const ff = f - fi;
      const talho = base + b.passo * (fi + smooth(1 - ESPELHO, 1, ff));
      // Onde o degrau mudaria mais que MAX_MUDA, fica o relevo (cortar pela metade faria degrau baixo, escalável).
      if (Math.abs(talho - h) > MAX_MUDA) continue;
      let novo = h + w * (talho - h);
      // Não desce abaixo do pé do paredão nem do mar; não sobe acima do topo (a beira onde se pisa).
      novo = Math.max(novo, Math.min(h, Math.max(pe[k], seaLevel + 0.4)));
      novo = Math.min(novo, Math.max(h, -topoNeg[k] - TOPO_FOLGA));
      const cm = Math.round(novo * 100);
      if (cm !== alturas[k]) {
        mudou++;
        maxDesce = Math.max(maxDesce, h - novo);
        maxSobe = Math.max(maxSobe, novo - h);
        alturas[k] = cm;
      }
    }
  }
  return { mudou, maxDesce, maxSobe };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const previa = process.argv.includes('--previa');
  const texto = await readFile(ARQ, 'utf8');
  const hm = JSON.parse(texto);
  const alturas = lerAlturas(hm);
  // Edições salvas no servidor (precisa dele rodando): o relevo debaixo delas não muda.
  const servidor = process.env.SERVIDOR ?? 'http://localhost:2567';
  let protegidos = [];
  try {
    const ed = await (await fetch(`${servidor}/api/layer-custom/1`)).json();
    protegidos = [
      ...(ed.dug ?? []).map((d) => ({ x: d.x, z: d.z, r: (d.radius ?? 1) * 1.6 + PROTEGE_FOLGA })),
      ...(ed.props ?? []).map((p) => ({ x: p.x, z: p.z, r: 2 * (p.scale ?? 1) + PROTEGE_FOLGA })),
      ...(ed.trails ?? []).map((t) => ({ x: t.x, z: t.z, r: (t.radius ?? 1) + PROTEGE_FOLGA })),
      ...(ed.pieces ?? []).map((p) => ({ x: p.x, z: p.z, r: 8 })),
      ...(ed.portals ?? []).map((p) => ({ x: p.x, z: p.z, r: 8 })),
    ];
    console.log(`Edições salvas protegidas: ${protegidos.length}.`);
  } catch {
    console.error(
      `Sem o servidor em ${servidor}: não dá para proteger as edições salvas. Suba o servidor e rode de novo.`,
    );
    process.exit(1);
  }
  const { mudou, maxDesce, maxSobe } = talharParedoes(alturas, hm, protegidos);
  console.log(
    `Paredões talhados: ${mudou} pontos mudaram, descida máxima ${maxDesce.toFixed(1)} m, subida máxima ${maxSobe.toFixed(1)} m.`,
  );
  if (!previa) {
    const pasta = join(RAIZ, 'packages', 'server', 'backups');
    await mkdir(pasta, { recursive: true });
    await writeFile(join(pasta, `layer1-height-antes-talhar-${Date.now()}.json`), texto);
    gravarAlturas(hm, alturas);
    await writeFile(ARQ, JSON.stringify(hm));
    console.log('Gravado (backup em packages/server/backups/).');
  }
}
