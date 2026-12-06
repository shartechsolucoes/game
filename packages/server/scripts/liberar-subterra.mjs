// Prepara o banco para a Subterra (Camada 2): o id 2 era das antigas Ilhas Suspensas. Guarda em
// packages/server/backups/antes-subterra-*.json a linha 2 de layer_custom e as posições salvas na camada 2, apaga a
// linha (pinceladas e modelos das ilhas cairiam dentro da caverna) e manda quem parou na camada 2 nascer na 1.
// Uso: node packages/server/scripts/liberar-subterra.mjs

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

const pool = mysql.createPool({
  host: env.DB_HOST,
  port: Number(env.DB_PORT ?? 3306),
  user: env.DB_USER,
  password: env.DB_PASSWORD,
  database: env.DB_NAME,
  connectionLimit: 2,
});

const [linhas] = await pool.query('SELECT data FROM layer_custom WHERE layer_id = 2');
const [posicoes] = await pool.query('SELECT * FROM player_position WHERE layer_id = 2');
if (!linhas.length && !posicoes.length) {
  console.log('Nada da antiga Camada 2 no banco.');
} else {
  const pasta = join(RAIZ, 'packages', 'server', 'backups');
  await mkdir(pasta, { recursive: true });
  const arquivo = join(pasta, `antes-subterra-${Date.now()}.json`);
  const layer = linhas[0] ? (typeof linhas[0].data === 'string' ? JSON.parse(linhas[0].data) : linhas[0].data) : null;
  await writeFile(arquivo, JSON.stringify({ layer_custom_2: layer, player_position_2: posicoes }, null, 1), 'utf8');
  await pool.query('DELETE FROM layer_custom WHERE layer_id = 2');
  await pool.query('DELETE FROM player_position WHERE layer_id = 2');
  console.log(`Linha 2 de layer_custom e ${posicoes.length} posições da camada 2 apagadas. Backup: ${arquivo}`);
}
await pool.end();
