// Gera glb-lista.js com os .glb da pasta originais/ (inclusive subpastas). Os caminhos continuam relativos a
// assets-src/meshy/ (ex.: originais/arvore.glb), que é o que o visualizador e o preparar-meshy esperam.
// Uso: node gerar-lista.mjs   (rode de novo sempre que adicionar modelos em originais/)
import { readdir, stat, writeFile } from 'node:fs/promises';
import { join, relative, sep } from 'node:path';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('.', import.meta.url));

async function walk(dir) {
  const out = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...(await walk(full)));
    else if (/\.glb$/i.test(entry.name)) out.push(full);
  }
  return out;
}

const files = (await walk(join(root, 'originais'))).sort((a, b) => a.localeCompare(b, 'pt-BR'));
// known-glb.json guarda os modelos já vistos; os que não estão nele ganham flag "new".
const knownFile = join(root, 'known-glb.json');
const known = new Set(JSON.parse(await readFile(knownFile, 'utf8').catch(() => '[]')));
const items = [];
for (const f of files) {
  const { size } = await stat(f);
  items.push({
    path: relative(root, f).split(sep).join('/'),
    size,
    new: !known.has(relative(root, f).split(sep).join('/')),
  });
}

const body = `// Gerado por gerar-lista.mjs: ${items.length} modelos.\nglobalThis.GLB_LISTA = ${JSON.stringify(items, null, 1)};\n`;
await writeFile(join(root, 'glb-lista.js'), body, 'utf8');
await writeFile(
  knownFile,
  JSON.stringify(
    items.map((i) => i.path),
    null,
    1,
  ),
  'utf8',
);
console.log(`${items.length} GLB listados em glb-lista.js (${items.filter((i) => i.new).length} novos)`);
