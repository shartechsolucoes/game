// Apaga os cortes da Remover (lista `dug` da Camada 1) perto da última posição salva de um jogador.
// Antes de gravar, guarda uma cópia em packages/server/backups/antes-remover-cortes-*.json.
// Uso: node packages/server/scripts/remover-cortes-perto.mjs <jogador> [raio_m=12]   (sem jogador: lista as posições)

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
const nome = process.argv[2];
const raio = Number(process.argv[3] ?? 12);
if (!nome) {
  const [pos] = await pool.query(
    'SELECT player_name, x, y, z, updated_at FROM player_position WHERE layer_id = 1 ORDER BY updated_at DESC LIMIT 5',
  );
  console.table(pos);
} else {
  const [[p]] = await pool.query('SELECT x, z FROM player_position WHERE player_name = ? AND layer_id = 1', [nome]);
  const [linhas] = await pool.query('SELECT data FROM layer_custom WHERE layer_id = 1');
  const data = typeof linhas[0].data === 'string' ? JSON.parse(linhas[0].data) : linhas[0].data;
  const pasta = join(RAIZ, 'packages', 'server', 'backups');
  await mkdir(pasta, { recursive: true });
  await writeFile(join(pasta, `antes-remover-cortes-${Date.now()}.json`), JSON.stringify(data, null, 1), 'utf8');
  const antes = (data.dug ?? []).length;
  data.dug = (data.dug ?? []).filter((d) => Math.hypot(d.x - p.x, d.z - p.z) > raio);
  await pool.query('UPDATE layer_custom SET data = ? WHERE layer_id = 1', [JSON.stringify(data)]);
  console.log(
    `Posição de ${nome}: (${p.x.toFixed(1)}, ${p.z.toFixed(1)}). Cortes removidos: ${antes - data.dug.length} de ${antes}.`,
  );
}
await pool.end();
