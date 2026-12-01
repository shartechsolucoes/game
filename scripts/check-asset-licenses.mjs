// Falha se algum asset publicado estiver sem registro em assets-licenses.json ou com licença não permitida.
// Uso: `npm run check:assets`. Rode antes de cada lançamento comercial.

import { readFile, readdir } from 'node:fs/promises';
import { dirname, join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const ASSETS = join(ROOT, 'packages', 'client', 'public', 'assets');
const IGNORED = new Set(['.gitkeep', 'manifest.json']);

const { allowedLicenses, assets } = JSON.parse(await readFile(join(ROOT, 'assets-licenses.json'), 'utf8'));
const files = (await readdir(ASSETS, { recursive: true, withFileTypes: true }))
  .filter((f) => f.isFile() && !IGNORED.has(f.name))
  .map((f) => relative(ASSETS, join(f.parentPath, f.name)).split(sep).join('/'));

const problems = [];
for (const file of files) {
  const entry = assets[file];
  if (!entry) problems.push(`${file}: sem registro`);
  else if (!allowedLicenses.includes(entry.license)) problems.push(`${file}: licença "${entry.license}" não permitida`);
  else if (!entry.source) problems.push(`${file}: sem origem`);
}
for (const file of Object.keys(assets))
  if (!files.includes(file)) problems.push(`${file}: registrado, mas o arquivo não existe`);

if (problems.length > 0) {
  console.error(`Assets com pendência (${problems.length} de ${files.length}):\n  ${problems.join('\n  ')}`);
  process.exit(1);
}
console.log(`Licenças em ordem: ${files.length} assets.`);
