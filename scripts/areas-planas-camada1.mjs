// Aplaina as áreas da Camada 1 listadas em assets-src/mapa/areas-planas-camada1.json (o usuário pediu essas áreas mais
// planas e sem montanhas grandes). Dentro de cada polígono o relevo vira uma superfície suave: as alturas são cortadas
// pouco acima da mediana da área (some com cratera, platôs e morros) e borradas (ondulação leve de ~1 m). Na faixa
// `borda` (m) para dentro do contorno o chão passa aos poucos do relevo original para o aplainado; fora nada muda.
//
// Modo "entre-montanhas" (`modo` na área): as montanhas ficam e só o chão entre elas aplaina. O chão de referência é o
// menor relevo num raio de PISO_RAIO, borrado; o que sobe até `degrau` m acima dele é chão (morrinhos e calombos
// somem) e vira a média borrada só do chão em volta (BORRAO_PISO); entre `degrau` e `degrau` + PE_MONTANHA o pé da
// montanha passa aos poucos para o relevo original; mais alto, nada muda.
//
// O gerador (gerar-camada1.mjs) chama aplainarAreas antes de gravar, então as áreas continuam planas ao gerar de novo.
// Rodado sozinho, aplica no mapa atual (backup em packages/server/backups/). Depois rode
// npx tsx scripts/pintar-mapa-camada1.ts para o minimapa.
//
// Uso: node scripts/areas-planas-camada1.mjs [--nome "nome da área"]  (sem --nome, aplica todas)

import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gravarAlturas, lerAlturas } from './layer1-dados.mjs';

const RAIZ = join(dirname(fileURLToPath(import.meta.url)), '..');
const AREAS = join(RAIZ, 'assets-src', 'mapa', 'areas-planas-camada1.json');
const ARQ = join(RAIZ, 'packages', 'shared', 'src', 'layer1-height.json');

/** Quanto (m) acima da mediana da área o relevo é cortado antes de borrar. */
const CORTE_ACIMA = 1;
/** Raio (m) do borrão (três passadas de média em caixa, quase gaussiano). */
const BORRAO = 18;
/** Modo entre-montanhas: raio (m) do menor relevo em volta (o chão de referência). */
const PISO_RAIO = 25;
/** Modo entre-montanhas: raio (m) do borrão do chão (só os pontos de chão entram na média). */
const BORRAO_PISO = 10;
/** Modo entre-montanhas: faixa (m) acima do `degrau` em que o pé da montanha passa para o relevo original. */
const PE_MONTANHA = 5;

const smooth = (t) => {
  const s = Math.min(1, Math.max(0, t));
  return s * s * (3 - 2 * s);
};

function dentro(poly, x, z) {
  let r = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, zi] = poly[i];
    const [xj, zj] = poly[j];
    if (zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) r = !r;
  }
  return r;
}

function distBorda(poly, x, z) {
  let best = Infinity;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [ax, az] = poly[j];
    const [bx, bz] = poly[i];
    const dx = bx - ax;
    const dz = bz - az;
    const t = Math.min(1, Math.max(0, ((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz)));
    best = Math.min(best, Math.hypot(x - ax - t * dx, z - az - t * dz));
  }
  return best;
}

/** Média em caixa (raio r células) nas linhas e depois nas colunas de uma grade w × h. */
function caixa(a, w, h, r) {
  const tmp = new Float32Array(a.length);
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
      a[j * w + i] = s / (2 * r + 1);
      s += tmp[Math.min(h - 1, j + r + 1) * w + i] - tmp[Math.max(0, j - r) * w + i];
    }
  }
}

/** Menor valor numa janela quadrada de raio r células (linhas e depois colunas). */
function minimo(a, w, h, r) {
  const tmp = new Float32Array(a.length);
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
      a[j * w + i] = m;
    }
}

/**
 * Modo entre-montanhas numa caixa (i0..i0+w, j0..j0+h) do mapa: devolve a altura nova (m) de cada ponto da caixa e o
 * peso (0 = montanha, 1 = chão) para a prévia.
 */
function entreMontanhas(alturas, cols, i0, j0, w, h, cell, degrau) {
  const H = new Float32Array(w * h);
  for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) H[j * w + i] = alturas[(j0 + j) * cols + i0 + i] / 100;
  const L = H.slice();
  minimo(L, w, h, Math.round(PISO_RAIO / cell));
  for (let p = 0; p < 3; p++) caixa(L, w, h, Math.round(PISO_RAIO / 3 / cell));
  const peso = new Float32Array(w * h);
  const num = new Float32Array(w * h);
  const den = new Float32Array(w * h);
  for (let k = 0; k < w * h; k++) {
    const rel = H[k] - L[k];
    peso[k] = 1 - smooth((rel - degrau) / PE_MONTANHA);
    const chao = rel < degrau ? 1 : 0;
    num[k] = H[k] * chao;
    den[k] = chao;
  }
  const rb = Math.round(BORRAO_PISO / 3 / cell);
  for (let p = 0; p < 3; p++) {
    caixa(num, w, h, rb);
    caixa(den, w, h, rb);
  }
  const novo = new Float32Array(w * h);
  for (let k = 0; k < w * h; k++) {
    const piso = den[k] > 0.05 ? num[k] / den[k] : H[k];
    novo[k] = H[k] + (piso - H[k]) * peso[k];
  }
  return { novo, peso, antes: H };
}

/**
 * Aplaina as áreas em `alturas` (cm, linha j = z mínimo + j × cell). Muda o vetor no lugar e devolve quantos pontos
 * mudaram.
 */
export async function aplainarAreas(alturas, { cols, rows, minX, minZ, cell }, { nome, previa } = {}) {
  const { areas } = JSON.parse(await readFile(AREAS, 'utf8'));
  let mudou = 0;
  for (const area of areas) {
    if (nome && area.nome !== nome) continue;
    const { poligono: poly, borda } = area;
    if (area.modo === 'entre-montanhas') {
      const xs = poly.map((p) => p[0]);
      const zs = poly.map((p) => p[1]);
      const folga = Math.ceil((PISO_RAIO * 2 + BORRAO_PISO * 2) / cell);
      const i0 = Math.max(0, Math.floor((Math.min(...xs) - minX) / cell) - folga);
      const i1 = Math.min(cols - 1, Math.ceil((Math.max(...xs) - minX) / cell) + folga);
      const j0 = Math.max(0, Math.floor((Math.min(...zs) - minZ) / cell) - folga);
      const j1 = Math.min(rows - 1, Math.ceil((Math.max(...zs) - minZ) / cell) + folga);
      const w = i1 - i0 + 1;
      const h = j1 - j0 + 1;
      const r = entreMontanhas(alturas, cols, i0, j0, w, h, cell, area.degrau ?? 7);
      const novas = new Int32Array(w * h);
      for (let j = 0; j < h; j++)
        for (let i = 0; i < w; i++) {
          const x = minX + (i0 + i) * cell;
          const z = minZ + (j0 + j) * cell;
          const k = (j0 + j) * cols + i0 + i;
          novas[j * w + i] = alturas[k];
          if (!dentro(poly, x, z)) continue;
          let t = smooth(distBorda(poly, x, z) / borda);
          // Círculos protegidos ([x, z, raio]): pinceladas do editor ali ficariam soltas se o chão baixasse.
          for (const [px, pz, pr] of area.protegido ?? []) t *= smooth((Math.hypot(x - px, z - pz) - pr) / 6);
          const novo = Math.round((r.antes[j * w + i] + (r.novo[j * w + i] - r.antes[j * w + i]) * t) * 100);
          novas[j * w + i] = novo;
          if (previa) continue;
          if (novo !== alturas[k]) mudou++;
          alturas[k] = novo;
        }
      previa?.({ area, i0, j0, w, h, antes: r.antes, peso: r.peso, novas });
      continue;
    }
    const xs = poly.map((p) => p[0]);
    const zs = poly.map((p) => p[1]);
    const r = Math.round(BORRAO / cell);
    const folga = 3 * r + 2;
    const i0 = Math.max(0, Math.floor((Math.min(...xs) - minX) / cell) - folga);
    const i1 = Math.min(cols - 1, Math.ceil((Math.max(...xs) - minX) / cell) + folga);
    const j0 = Math.max(0, Math.floor((Math.min(...zs) - minZ) / cell) - folga);
    const j1 = Math.min(rows - 1, Math.ceil((Math.max(...zs) - minZ) / cell) + folga);
    const w = i1 - i0 + 1;
    const h = j1 - j0 + 1;
    // Mediana da área (m).
    const vals = [];
    for (let j = j0; j <= j1; j++)
      for (let i = i0; i <= i1; i++)
        if (dentro(poly, minX + i * cell, minZ + j * cell)) vals.push(alturas[j * cols + i] / 100);
    vals.sort((a, b) => a - b);
    const teto = vals[Math.floor(vals.length / 2)] + CORTE_ACIMA;
    const base = new Float32Array(w * h);
    for (let j = 0; j < h; j++)
      for (let i = 0; i < w; i++) base[j * w + i] = Math.min(teto, alturas[(j0 + j) * cols + i0 + i] / 100);
    for (let p = 0; p < 3; p++) caixa(base, w, h, r);
    for (let j = 0; j < h; j++)
      for (let i = 0; i < w; i++) {
        const x = minX + (i0 + i) * cell;
        const z = minZ + (j0 + j) * cell;
        if (!dentro(poly, x, z)) continue;
        const t = smooth(distBorda(poly, x, z) / borda);
        const k = (j0 + j) * cols + i0 + i;
        const novo = Math.round((alturas[k] / 100 + (base[j * w + i] - alturas[k] / 100) * t) * 100);
        if (novo !== alturas[k]) mudou++;
        alturas[k] = novo;
      }
  }
  return mudou;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const texto = await readFile(ARQ, 'utf8');
  const hm = JSON.parse(texto);
  const pasta = join(RAIZ, 'packages', 'server', 'backups');
  await mkdir(pasta, { recursive: true });
  await writeFile(join(pasta, `layer1-height-antes-aplainar-${Date.now()}.json`), texto);
  const alturas = lerAlturas(hm);
  const i = process.argv.indexOf('--nome');
  const mudou = await aplainarAreas(alturas, hm, { nome: i > 0 ? process.argv[i + 1] : undefined });
  gravarAlturas(hm, alturas);
  await writeFile(ARQ, JSON.stringify(hm));
  console.log(`Aplainadas as áreas de ${AREAS}: ${mudou} pontos mudaram.`);
}
