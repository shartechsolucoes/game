// Baixa as texturas PBR (licença CC0) da Camada 1 a partir do Poly Haven.
// Uso: `npm run assets` na raiz do projeto. Precisa de internet e Node 18+.
//
// Para cada superfície há uma lista de texturas candidatas: usa a primeira que existir.
// Para trocar uma textura, escolha outra em https://polyhaven.com/textures e coloque o ID
// (o final da URL, ex.: polyhaven.com/a/rock_boulder_dry → rock_boulder_dry) no início da lista.

import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const OUT = join(ROOT, 'packages', 'client', 'public', 'assets', 'camada1', 'textures');
const RESOLUTION = process.env.TEX_RES ?? '1k'; // 1k é o padrão do jogo; 2k para testes de qualidade

const SLOTS = {
  ground: ['forrest_ground_01', 'brown_mud_leaves_01', 'rocky_terrain_02', 'aerial_rocks_02'],
  wall: ['rock_face', 'cliff_side', 'rock_wall_08', 'rock_wall_10'],
  rock: ['rock_boulder_dry', 'mossy_rock', 'rock_06', 'aerial_rocks_02'],
  pillar: ['cliff_side', 'rock_face', 'rock_wall_08', 'rock_boulder_dry'],
};

// Mapas que o jogo usa: cor, normal (convenção OpenGL) e ARM (oclusão, rugosidade, metal).
const MAPS = { albedo: ['Diffuse', 'diff'], normal: ['nor_gl'], arm: ['arm'] };

const UA = { 'User-Agent': 'ambar-subterra-asset-script' };

async function getFiles(id) {
  const res = await fetch(`https://api.polyhaven.com/files/${id}`, { headers: UA });
  if (!res.ok) return null;
  return res.json();
}

function pickUrl(files, keys) {
  for (const key of keys) {
    const entry = files[key]?.[RESOLUTION]?.jpg ?? files[key]?.[RESOLUTION]?.png;
    if (entry?.url) return entry.url;
  }
  return null;
}

async function download(url, path) {
  const res = await fetch(url, { headers: UA });
  if (!res.ok) throw new Error(`HTTP ${res.status} em ${url}`);
  await writeFile(path, Buffer.from(await res.arrayBuffer()));
}

await mkdir(OUT, { recursive: true });
const manifest = { source: 'https://polyhaven.com', license: 'CC0 1.0', resolution: RESOLUTION, slots: {} };

for (const [slot, candidates] of Object.entries(SLOTS)) {
  let done = false;
  for (const id of candidates) {
    const files = await getFiles(id).catch(() => null);
    if (!files) {
      console.log(`  ${slot}: "${id}" não encontrado, tentando o próximo`);
      continue;
    }
    const urls = Object.fromEntries(Object.entries(MAPS).map(([name, keys]) => [name, pickUrl(files, keys)]));
    if (!urls.albedo) continue;

    const entry = { id, page: `https://polyhaven.com/a/${id}` };
    for (const [name, url] of Object.entries(urls)) {
      if (!url) continue;
      const ext = url.endsWith('.png') ? 'png' : 'jpg';
      const file = `${slot}_${name}.${ext}`;
      await download(url, join(OUT, file));
      entry[name] = file;
    }
    manifest.slots[slot] = entry;
    console.log(
      `OK ${slot}: ${id} (${Object.keys(entry)
        .filter((k) => !['id', 'page'].includes(k))
        .join(', ')})`,
    );
    done = true;
    break;
  }
  if (!done) console.warn(`FALHA ${slot}: nenhuma candidata disponível; o jogo usará a cor padrão.`);
}

await writeFile(join(OUT, 'manifest.json'), JSON.stringify(manifest, null, 2));
console.log(`\nTexturas salvas em ${OUT}`);
console.log('Créditos e licença registrados em manifest.json (CC0: uso livre, inclusive comercial).');
