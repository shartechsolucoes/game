// Tira dos mapas salvos (tabela layer_custom) as peças que usavam os modelos apagados do jogo.
// Antes de gravar, guarda uma cópia de cada camada em packages/server/backups/antes-limpeza-*.json.
// Mantém portais, terreno, pintura, túneis e o mercador (são lógica de jogo; ficam invisíveis se não tiverem modelo).
// Uso: node packages/server/scripts/limpar-mapas.mjs

import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const RAIZ = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const require = createRequire(join(RAIZ, 'packages', 'server', 'package.json'));
const mysql = require('mysql2/promise');

const env = {};
for (const linha of (await readFile(join(RAIZ, '.env'), 'utf8')).split(/\r?\n/)) {
  const m = linha.match(/^\s*([A-Z_]+)\s*=\s*(.*)$/);
  if (m) env[m[1]] = m[2].replace(/^["']|["']$/g, '');
}

/** Listas de peças com modelo 3D; saem todas. */
const REMOVIDAS = [
  'rocks',
  'pillars',
  'mushrooms',
  'trees',
  'grass',
  'ceilingLights',
  'props',
  'paths',
  'steps',
  'islands',
  'pickups',
  'creatures',
  'pieces',
];

const pool = mysql.createPool({
  host: env.DB_HOST,
  port: Number(env.DB_PORT ?? 3306),
  user: env.DB_USER,
  password: env.DB_PASSWORD,
  database: env.DB_NAME,
  connectionLimit: 2,
});

const [linhas] = await pool.query('SELECT layer_id, data FROM layer_custom');
const pasta = join(RAIZ, 'packages', 'server', 'backups');
await mkdir(pasta, { recursive: true });
const carimbo = Date.now();

for (const linha of linhas) {
  const original = typeof linha.data === 'string' ? JSON.parse(linha.data) : linha.data;
  await writeFile(
    join(pasta, `antes-limpeza-layer${linha.layer_id}-${carimbo}.json`),
    JSON.stringify(original, null, 1),
    'utf8',
  );
  const limpo = { ...original };
  const resumo = [];
  for (const chave of REMOVIDAS) {
    if (Array.isArray(limpo[chave]) && limpo[chave].length) {
      resumo.push(`${chave}: ${limpo[chave].length}`);
      limpo[chave] = [];
    }
  }
  await pool.query('UPDATE layer_custom SET data = ? WHERE layer_id = ?', [JSON.stringify(limpo), linha.layer_id]);
  console.log(`Camada ${linha.layer_id}: ${resumo.length ? resumo.join(', ') : 'nada a remover'}`);
}
console.log(`${linhas.length} camada(s) salva(s) com backup em packages/server/backups/antes-limpeza-*.json`);
await pool.end();
