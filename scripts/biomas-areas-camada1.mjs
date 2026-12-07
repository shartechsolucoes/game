// Troca o bioma das áreas da Camada 1 listadas em assets-src/mapa/biomas-areas-camada1.json (o usuário pediu, por
// exemplo, tirar a neve das montanhas verdes do noroeste e o deserto da serra do meio). Dentro de cada polígono as
// células da grade de biomas (layer1-biomes.json) com uma letra de `de` viram `para`; fora nada muda.
//
// O gerador (gerar-camada1.mjs) chama trocarBiomas antes de gravar, então as trocas continuam ao gerar de novo.
// Rodado sozinho, aplica no mapa atual (backup em packages/server/backups/). Depois rode
// npx tsx scripts/pintar-mapa-camada1.ts para o minimapa.
//
// Uso: node scripts/biomas-areas-camada1.mjs

import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const RAIZ = join(dirname(fileURLToPath(import.meta.url)), '..');
const AREAS = join(RAIZ, 'assets-src', 'mapa', 'biomas-areas-camada1.json');
const ARQ = join(RAIZ, 'packages', 'shared', 'src', 'layer1-biomes.json');

function dentro(poly, x, z) {
  let r = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, zi] = poly[i];
    const [xj, zj] = poly[j];
    if (zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) r = !r;
  }
  return r;
}

/**
 * Aplica as trocas na grade (array de letras, uma por célula, linha j = z de minZ para cima).
 * Devolve quantas células mudaram.
 */
export async function trocarBiomas(grid, { cols, rows, minX, minZ, cell }) {
  const { areas } = JSON.parse(await readFile(AREAS, 'utf8'));
  let n = 0;
  for (const area of areas) {
    let m = 0;
    for (let j = 0; j < rows; j++)
      for (let i = 0; i < cols; i++) {
        const k = j * cols + i;
        if (!area.de.includes(grid[k])) continue;
        if (!dentro(area.poligono, minX + i * cell, minZ + j * cell)) continue;
        grid[k] = area.para;
        m++;
      }
    console.log(`Biomas "${area.nome}": ${m} células (${m * cell * cell} m²).`);
    n += m;
  }
  return n;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const texto = await readFile(ARQ, 'utf8');
  const bm = JSON.parse(texto);
  const backups = join(RAIZ, 'packages', 'server', 'backups');
  await mkdir(backups, { recursive: true });
  const carimbo = new Date().toISOString().replace(/[:.]/g, '-');
  await writeFile(join(backups, `layer1-biomes-${carimbo}.json`), texto);
  const grid = [...bm.data];
  await trocarBiomas(grid, bm);
  bm.data = grid.join('');
  await writeFile(ARQ, JSON.stringify(bm));
}
