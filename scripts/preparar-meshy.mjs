// Prepara para o jogo os modelos marcados no visualizador (assets-src/meshy/visualizador.html).
// Uso: node scripts/preparar-meshy.mjs [caminho/etiquetas.json]   (padrão: assets-src/meshy/etiquetas.json, do botão Exportar)
//
// Para cada modelo com "Vai para o jogo" marcado:
//   1. otimiza o GLB (texturas WebP 1024 px) em packages/client/public/assets/meshy/gerados/<slug>.glb;
//   2. deixa a base no chão e 1 m de altura (normalizeGlb);
//   3. escreve packages/shared/src/meshy-catalog.ts, que o PROPS e o editor leem.
// Monstros e coletáveis ficam de fora: têm sistema próprio (servidor), não são cenário.
// Apaga da pasta gerados/ os arquivos que não estão mais marcados.

import { readFile, writeFile, mkdir, readdir, rm, access, stat } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { join, dirname, basename, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { NodeIO } from '@gltf-transform/core';
import { normalizeGlb } from './normalize-glb.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const SRC = join(ROOT, 'assets-src', 'meshy');
const OUT = join(ROOT, 'packages', 'client', 'public', 'assets', 'meshy', 'gerados');
const CATALOG = join(ROOT, 'packages', 'shared', 'src', 'meshy-catalog.ts');
const CLI = join(ROOT, 'node_modules', '@gltf-transform', 'cli', 'bin', 'cli.js');

/** Altura padrão em metros por aba (o visualizador ainda não tem campo de altura). */
const ALTURA_PADRAO = {
  terrain: 1,
  paint: 1,
  trees: 6,
  plants: 1.5,
  rocks: 3,
  build: 4,
  blocks: 1,
  portals: 4.5,
};
/** Abas que não viram cenário: monstros e coletáveis têm sistema próprio. */
const FORA = new Set(['creatures', 'collectibles']);
/** Vértices máximos de um modelo no jogo: acima disso o otimizador simplifica a malha até caber (a caverna do Meshy
 * vem com 2,2 milhões). */
const MAX_VERTICES = 60000;

/** Vértices de todas as malhas do GLB (para decidir se precisa simplificar). */
async function vertexCount(path) {
  try {
    const doc = await new NodeIO().read(path);
    let n = 0;
    for (const mesh of doc.getRoot().listMeshes())
      for (const prim of mesh.listPrimitives()) n += prim.getAttribute('POSITION')?.getCount() ?? 0;
    return n;
  } catch {
    return 0;
  }
}

const exists = (p) =>
  access(p).then(
    () => true,
    () => false,
  );

function slugOf(path) {
  const stem = basename(path, '.glb')
    .replace(/^Meshy_AI_?/i, '')
    .replace(/_?\d{6,}/g, '')
    .replace(/_?(image-to-3d-)?texture/gi, '')
    .replace(/\s*\(\d+\)\s*/g, ' ');
  return (
    stem
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '') || 'modelo'
  );
}

function labelOf(path) {
  const stem = basename(path, '.glb')
    .replace(/^Meshy_AI_?/i, '')
    .replace(/_?\d{6,}/g, '')
    .replace(/_?(image-to-3d-)?texture/gi, '')
    .replace(/_/g, ' ')
    .trim();
  return stem.charAt(0).toUpperCase() + stem.slice(1) || 'Modelo';
}

const arg = process.argv[2] ? resolve(process.argv[2]) : join(SRC, 'etiquetas.json');
if (!(await exists(arg))) {
  console.error(
    `Arquivo não encontrado: ${arg}\nNo visualizador, clique em "Exportar" e salve etiquetas.json em assets-src/meshy/.`,
  );
  process.exit(1);
}
const PARAM_PADRAO = {
  monstros: {
    'golem-cristal': {
      maxHp: 160,
      damage: 14,
      speed: 2.4,
      attackRange: 1.8,
      attackCooldownMs: 1500,
      comportamento: 'reage',
    },
    'golem-pedra': {
      maxHp: 220,
      damage: 18,
      speed: 1.8,
      attackRange: 1.9,
      attackCooldownMs: 1900,
      comportamento: 'reage',
    },
    'aranha-gelo': {
      maxHp: 80,
      damage: 9,
      speed: 4.0,
      attackRange: 1.4,
      attackCooldownMs: 900,
      comportamento: 'reage',
    },
    'criatura-folha': {
      maxHp: 100,
      damage: 10,
      speed: 3.0,
      attackRange: 1.6,
      attackCooldownMs: 1100,
      comportamento: 'reage',
    },
    'lagarto-brasa': {
      maxHp: 110,
      damage: 16,
      speed: 3.4,
      attackRange: 1.7,
      attackCooldownMs: 1000,
      comportamento: 'reage',
    },
    umbraelys: { maxHp: 300, damage: 24, speed: 3.2, attackRange: 2.0, attackCooldownMs: 1300, comportamento: 'reage' },
    'filhote-ametista': {
      maxHp: 70,
      damage: 7,
      speed: 3.2,
      attackRange: 1.5,
      attackCooldownMs: 1000,
      comportamento: 'reage',
    },
  },
  tamanhos: { pequeno: 1, medio: 2, grande: 3 },
  coletaveis: { amber_shard: 1, fungal_spore: 2, bone_fragment: 1, energy_tonic: 1, cave_pearl: 1, coracao_azure: 1 },
};
/** Ficha de combate padrão de um GLB (vida, dano, velocidade, alcance, intervalo). */
const FICHA_PADRAO = { maxHp: 100, damage: 10, speed: 2.4, attackRange: 1.6, attackCooldownMs: 1000 };

/** Junta o que foi salvo no visualizador com os valores padrão (o que faltar usa o padrão). */
function mesclarParametros(d) {
  const out = JSON.parse(JSON.stringify(PARAM_PADRAO));
  out.modelos = d && typeof d.modelos === 'object' ? d.modelos : {};
  if (!d || typeof d !== 'object') return out;
  for (const kind of Object.keys(out.monstros)) Object.assign(out.monstros[kind], d.monstros?.[kind] ?? {});
  for (const g of ['tamanhos', 'coletaveis'])
    for (const k of Object.keys(out[g])) if (typeof d[g]?.[k] === 'number') out[g][k] = d[g][k];
  return out;
}

const dados = JSON.parse(await readFile(arg, 'utf8'));
const jogo = dados.jogo ?? {};
const par = mesclarParametros(dados.parametros);

/** Tipos de monstro do jogo: lidos de CREATURE_KINDS em shared/src/constants.ts. */
const CRIATURAS_DO_JOGO = [
  ...(
    (await readFile(join(ROOT, 'packages', 'shared', 'src', 'constants.ts'), 'utf8')).match(
      /CREATURE_KINDS = \[([^\]]*)\]/,
    )?.[1] ?? ''
  ).matchAll(/'([^']+)'/g),
].map((m) => m[1]);

const entradas = [];
const usados = new Set();
const monstros = [];
const pulados = [];
for (const [path, cfg] of Object.entries(jogo)) {
  if (!cfg?.usar) continue;
  if (cfg.aba === 'creatures') {
    // Monstro marcado no visualizador: entra no menu Monstros do editor. O tipo é o nome do arquivo (ex.: originais/filhote-ametista.glb).
    const tipo = path.replace(/^originais\//, '').replace(/\.glb$/i, '');
    if (!CRIATURAS_DO_JOGO.includes(tipo))
      pulados.push(`${path} (monstro sem tipo no jogo: o nome precisa estar em CREATURE_KINDS)`);
    else if (!monstros.includes(tipo)) monstros.push(tipo);
    continue;
  }
  if (FORA.has(cfg.aba)) {
    pulados.push(`${path} (${cfg.aba}: sistema próprio)`);
    continue;
  }
  if (!(await exists(join(SRC, path)))) {
    pulados.push(`${path} (arquivo não está na pasta)`);
    continue;
  }
  let slug = slugOf(path);
  for (let n = 2; usados.has(slug); n++) slug = `${slugOf(path)}-${n}`;
  usados.add(slug);
  entradas.push({
    path,
    slug,
    label: labelOf(path),
    aba: cfg.aba,
    altura: ALTURA_PADRAO[cfg.aba] ?? 2,
    solido: !!cfg.solido,
    destino: cfg.aba === 'portals' ? (cfg.destino ?? '2') : undefined,
    ficha: { ...FICHA_PADRAO, ...(par.modelos[path] ?? {}) },
  });
}

await mkdir(OUT, { recursive: true });
for (const e of entradas) {
  const out = join(OUT, `${e.slug}.glb`);
  // Já preparado e mais novo que o original: não refaz (o visualizador roda isto a cada mudança).
  if ((await exists(out)) && (await stat(out)).mtimeMs >= (await stat(join(SRC, e.path))).mtimeMs) continue;
  const verts = await vertexCount(join(SRC, e.path));
  const simplify =
    verts > MAX_VERTICES ? ['--simplify-ratio', (MAX_VERTICES / verts).toFixed(4), '--simplify-error', '0.01'] : [];
  console.log(
    `Otimizando ${e.path} -> gerados/${e.slug}.glb${simplify.length ? ` (${verts} vértices, simplificando)` : ''}`,
  );
  execFileSync(
    process.execPath,
    [
      CLI,
      'optimize',
      join(SRC, e.path),
      out,
      '--compress',
      'false',
      '--texture-compress',
      'webp',
      '--texture-size',
      '1024',
      ...simplify,
    ],
    { stdio: 'inherit' },
  );
  await normalizeGlb(out);
}

// Remove da pasta o que não está mais marcado.
const atuais = new Set(entradas.map((e) => `${e.slug}.glb`));
for (const f of await readdir(OUT).catch(() => [])) if (f.endsWith('.glb') && !atuais.has(f)) await rm(join(OUT, f));

const corpo = entradas.map((e) => `  ${JSON.stringify(e)},`).join('\n');
await writeFile(
  CATALOG,
  `// Gerado por scripts/preparar-meshy.mjs a partir de assets-src/meshy/etiquetas.json. Não edite à mão.\n` +
    `export interface MeshyCatalogEntry {\n  path: string;\n  slug: string;\n  label: string;\n  aba: string;\n  altura: number;\n  solido: boolean;\n  destino?: string;\n  ficha: { maxHp: number; damage: number; speed: number; attackRange: number; attackCooldownMs: number };\n}\n` +
    `export const MESHY_CATALOG: MeshyCatalogEntry[] = [\n${corpo}\n];\n` +
    `/** Monstros marcados no visualizador (aba Monstros): só esses aparecem no menu do editor. */\n` +
    `export const MESHY_CREATURE_MENU: string[] = ${JSON.stringify(monstros)};\n`,
  'utf8',
);
await writeFile(
  join(ROOT, 'packages', 'shared', 'src', 'parametros-jogo.ts'),
  `// Gerado por scripts/preparar-meshy.mjs a partir dos parâmetros do visualizador. Não edite à mão.\n` +
    `export const CREATURE_STATS = ${JSON.stringify(par.monstros, null, 2)} as const;\n` +
    `export const PICKUP_SIZES = ${JSON.stringify(par.tamanhos)} as const;\n` +
    `export const QUANTIDADE_COLETAVEL: Record<string, number> = ${JSON.stringify(par.coletaveis, null, 2)};\n`,
  'utf8',
);
console.log(`${entradas.length} modelo(s) preparados em packages/client/public/assets/meshy/gerados/`);
for (const p of pulados) console.log(`Pulado: ${p}`);
