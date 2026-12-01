// Passa packages/shared/src/layer1-height.json para o formato compacto (`data16`, ver layer1-dados.mjs).
// Rode depois de qualquer script que grave `data` como lista (bake).
// Uso: node scripts/compactar-camada1.mjs
import { readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gravarAlturas, lerAlturas } from './layer1-dados.mjs';

const ARQ = join(dirname(fileURLToPath(import.meta.url)), '..', 'packages', 'shared', 'src', 'layer1-height.json');
const hm = JSON.parse(await readFile(ARQ, 'utf8'));
const alturas = lerAlturas(hm);
gravarAlturas(hm, alturas);
await writeFile(ARQ, JSON.stringify(hm));
console.log(`Camada 1 compactada: ${alturas.length} pontos.`);
