// Lava em pedestal (Camada 1): manchas de lava do modelo que ficaram vários metros acima do chão em volta (o gerador
// nivela a lava grande numa altura só). O usuário pediu para tirar a lava delas. Só a máscara muda: rebaixar o relevo
// foi testado e recusado (os pedestais ficam entre o campo baixo e o platô e viravam um buraco cercado de paredão).
// Rodado sozinho aplica no layer1-biomes.json atual (backup em packages/server/backups/); depois pintar-mapa-camada1.ts.
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { lerAlturas } from './layer1-dados.mjs';

const RAIZ = join(dirname(fileURLToPath(import.meta.url)), '..');
const ARQ = join(RAIZ, 'packages', 'shared', 'src', 'layer1-height.json');
const BIOMAS = join(RAIZ, 'packages', 'shared', 'src', 'layer1-biomes.json');
/** Acima disto (m) da mediana do anel em volta, a lava é pedestal. */
const DESNIVEL = 3;

/** Tira da máscara `lava` as manchas em pedestal; `alturas` em cm na grade `hm`. Devolve um resumo. */
export function removerMesasLava(lava, alturas, hm) {
  const alt = (x, z) => {
    const i = Math.max(0, Math.min(hm.cols - 1, Math.round((x - hm.minX) / hm.cell)));
    const j = Math.max(0, Math.min(hm.rows - 1, Math.round((z - hm.minZ) / hm.cell)));
    return alturas[j * hm.cols + i] / 100;
  };
  const dados = lava.data.split('');
  const visto = new Uint8Array(lava.cols * lava.rows);
  const resumo = [];
  for (let s = 0; s < dados.length; s++) {
    if (visto[s] || dados[s] !== '1') continue;
    const fila = [s];
    const cel = [];
    visto[s] = 1;
    while (fila.length) {
      const k = fila.pop();
      cel.push(k);
      const i = k % lava.cols;
      const j = (k / lava.cols) | 0;
      for (const [a, b] of [
        [1, 0],
        [-1, 0],
        [0, 1],
        [0, -1],
      ]) {
        const ii = i + a;
        const jj = j + b;
        if (ii < 0 || jj < 0 || ii >= lava.cols || jj >= lava.rows) continue;
        const n = jj * lava.cols + ii;
        if (!visto[n] && dados[n] === '1') {
          visto[n] = 1;
          fila.push(n);
        }
      }
    }
    const pts = cel.map((k) => [
      lava.minX + (k % lava.cols) * lava.cell,
      lava.minZ + ((k / lava.cols) | 0) * lava.cell,
    ]);
    const cx = pts.reduce((a, p) => a + p[0], 0) / pts.length;
    const cz = pts.reduce((a, p) => a + p[1], 0) / pts.length;
    const h = pts.reduce((a, p) => a + alt(p[0], p[1]), 0) / pts.length;
    const raio = Math.sqrt((pts.length * lava.cell * lava.cell) / Math.PI);
    const anel = [];
    for (let a = 0; a < 32; a++) {
      const x = cx + Math.cos((a / 32) * 2 * Math.PI) * (raio + 15);
      const z = cz + Math.sin((a / 32) * 2 * Math.PI) * (raio + 15);
      const li = Math.round((x - lava.minX) / lava.cell);
      const lj = Math.round((z - lava.minZ) / lava.cell);
      if (dados[lj * lava.cols + li] === '1') continue;
      anel.push(alt(x, z));
    }
    anel.sort((a, b) => a - b);
    const volta = anel[anel.length >> 1];
    if (volta === undefined || h - volta <= DESNIVEL) continue;
    for (const k of cel) dados[k] = '0';
    resumo.push(
      `lava em pedestal em (${Math.round(cx)}, ${Math.round(cz)}), ${pts.length * lava.cell ** 2} m², tirada`,
    );
  }
  lava.data = dados.join('');
  return resumo;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const textoB = await readFile(BIOMAS, 'utf8');
  const hm = JSON.parse(await readFile(ARQ, 'utf8'));
  const biomas = JSON.parse(textoB);
  const pasta = join(RAIZ, 'packages', 'server', 'backups');
  await mkdir(pasta, { recursive: true });
  await writeFile(join(pasta, `layer1-biomes-antes-mesas-lava-${Date.now()}.json`), textoB);
  const resumo = removerMesasLava(biomas.lava, lerAlturas(hm), hm);
  await writeFile(BIOMAS, JSON.stringify(biomas));
  console.log(resumo.join('\n') || 'Nenhuma lava em pedestal.');
}
