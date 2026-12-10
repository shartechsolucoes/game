// Ajusta para o jogo os GLB de assets-src/meshy/originais e grava em packages/client/public/assets/meshy/<nome>.glb
// (os nomes são os que o código carrega: NatureModels, Portal, Bridge, MeshyCreature, editor...).
// Uso: node scripts/ajustar-originais.mjs [nomes...]   (sem nomes: todos os originais, menos os *-antigo)
//
// Para cada modelo:
//   1. malha reduzida ao polycount do plano (assets-src/meshy/plan.json); os sem plano usam PADRAO_TRIANGULOS;
//      modelos já abaixo do alvo não são simplificados;
//   2. texturas em WebP de até 1024 px (o mesmo padrão de scripts/preparar-meshy.mjs);
//   3. base no chão e 1 m de altura (normalizeGlb); a altura real vem do catálogo do jogo (NatureModels, PROPS).
// O relatório mostra triângulos antes e depois, para conferir o que a simplificação fez.

import { readdir, readFile, mkdir, stat } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { join, dirname, basename } from 'node:path';
import { fileURLToPath } from 'node:url';
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { normalizeGlb } from './normalize-glb.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const ORIG = join(ROOT, 'assets-src', 'meshy', 'originais');
const PLANO = join(ROOT, 'assets-src', 'meshy', 'plan.json');
const OUT = join(ROOT, 'packages', 'client', 'public', 'assets', 'meshy');
const CLI = join(ROOT, 'node_modules', '@gltf-transform', 'cli', 'bin', 'cli.js');

/** Polycount para os modelos que não estão no plano. */
const PADRAO_TRIANGULOS = 30000;
/** Erro máximo da simplificação, em fração do tamanho do modelo (0,5%). */
const ERRO_SIMPLIFICACAO = '0.005';

const io = new NodeIO().registerExtensions(ALL_EXTENSIONS);

/** Conta os triângulos de todas as malhas do arquivo. */
/** Modelo com esqueleto (skin): a redução do meshoptimizer apaga os ossos, então esses ficam sem simplificar. */
async function temEsqueleto(caminho) {
  const doc = await io.read(caminho);
  return doc.getRoot().listSkins().length > 0;
}

async function contarTriangulos(caminho) {
  const doc = await io.read(caminho);
  let tris = 0;
  for (const mesh of doc.getRoot().listMeshes()) {
    for (const prim of mesh.listPrimitives()) {
      const indices = prim.getIndices();
      const pos = prim.getAttribute('POSITION');
      if (indices) tris += indices.getCount() / 3;
      else if (pos) tris += pos.getCount() / 3;
    }
  }
  return Math.round(tris);
}

const plano = JSON.parse(await readFile(PLANO, 'utf8'));
const nomesPedidos = process.argv.slice(2).map((n) => n.replace(/\.glb$/i, ''));
const arquivos = (await readdir(ORIG))
  .filter((f) => f.toLowerCase().endsWith('.glb') && !f.includes('-antigo'))
  .filter((f) => nomesPedidos.length === 0 || nomesPedidos.includes(basename(f, '.glb')))
  .sort();

if (arquivos.length === 0) {
  console.error('Nenhum GLB encontrado em assets-src/meshy/originais para: ' + (nomesPedidos.join(', ') || '(todos)'));
  process.exit(1);
}

await mkdir(OUT, { recursive: true });
for (const arquivo of arquivos) {
  const nome = basename(arquivo, '.glb');
  const entrada = join(ORIG, arquivo);
  const saida = join(OUT, `${nome}.glb`);
  const alvo = plano[nome]?.polycount ?? PADRAO_TRIANGULOS;
  const antes = await contarTriangulos(entrada);
  const razao = (await temEsqueleto(entrada)) ? 1 : Math.min(1, alvo / Math.max(antes, 1));

  const args = [
    CLI,
    'optimize',
    entrada,
    saida,
    '--compress',
    'false',
    '--texture-compress',
    'webp',
    '--texture-size',
    '1024',
  ];
  if (razao < 1)
    args.push('--simplify', 'true', '--simplify-ratio', razao.toFixed(4), '--simplify-error', ERRO_SIMPLIFICACAO);
  else args.push('--simplify', 'false');
  execFileSync(process.execPath, args, { stdio: 'pipe' });
  await normalizeGlb(saida);

  const depois = await contarTriangulos(saida);
  const kb = Math.round((await stat(saida)).size / 1024);
  console.log(
    `${nome.padEnd(22)} tris ${String(antes).padStart(8)} -> ${String(depois).padStart(7)} (alvo ${alvo})  ${kb} KB`,
  );
}
console.log(`${arquivos.length} modelo(s) em packages/client/public/assets/meshy/`);
