// Baixa e otimiza os modelos de cenário (licença CC0) do Poly Haven e os registra em assets-licenses.json.
// Uso: `npm run assets:models` na raiz do projeto. Precisa de internet e Node 18+.

import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const OUT = join(ROOT, 'packages', 'client', 'public', 'assets', 'props');
const REGISTRY = join(ROOT, 'assets-licenses.json');
const CLI = join(ROOT, 'node_modules', '@gltf-transform', 'cli', 'bin', 'cli.js');
const UA = { 'User-Agent': 'ambar-subterra-asset-script' };

// Arquivo final -> ID no Poly Haven. Manter igual ao catálogo em shared/props.ts.
const MODELS = {
  fern: 'fern_02',
  shrub: 'shrub_03',
  'cave-rock-a': 'moon_rock_02',
  'cave-rock-b': 'moon_rock_06',
  'dead-trunk': 'dead_quiver_trunk',
};

async function download(url, path) {
  const res = await fetch(url, { headers: UA });
  if (!res.ok) throw new Error(`HTTP ${res.status} em ${url}`);
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, Buffer.from(await res.arrayBuffer()));
}

await mkdir(OUT, { recursive: true });
const registry = JSON.parse(await readFile(REGISTRY, 'utf8'));

for (const [name, id] of Object.entries(MODELS)) {
  const res = await fetch(`https://api.polyhaven.com/files/${id}`, { headers: UA });
  if (!res.ok) throw new Error(`Modelo ${id} indisponível (HTTP ${res.status})`);
  const entry = (await res.json()).gltf['1k'].gltf;
  const dir = await mkdtemp(join(tmpdir(), `ambar-${name}-`));
  try {
    const source = join(dir, `${id}.gltf`);
    await download(entry.url, source);
    for (const [path, file] of Object.entries(entry.include)) await download(file.url, join(dir, path));
    const target = join(OUT, `${name}.glb`);
    // Sem Meshopt/Draco: o decodificador viria de uma CDN externa em tempo de execução.
    execFileSync(
      process.execPath,
      [CLI, 'optimize', source, target, '--compress', 'false', '--texture-compress', 'auto', '--texture-size', '512'],
      { stdio: 'inherit' },
    );
    registry.assets[`props/${name}.glb`] = {
      license: 'CC0-1.0',
      source: `https://polyhaven.com/a/${id}`,
      author: 'Poly Haven',
      retrieved: new Date().toISOString().slice(0, 10),
    };
    console.log(`OK ${name}: ${id}`);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

await writeFile(REGISTRY, `${JSON.stringify(registry, null, 2)}\n`);
