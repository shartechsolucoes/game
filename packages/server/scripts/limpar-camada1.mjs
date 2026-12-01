// Apaga tudo o que foi editado na Camada 1 (tabela layer_custom, layer_id = 1): a camada volta a ser só o mapa.
// Antes de gravar, guarda uma cópia em packages/server/backups/antes-limpar-layer1-*.json.
// Uso: node packages/server/scripts/limpar-camada1.mjs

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

const [linhas] = await pool.query('SELECT data FROM layer_custom WHERE layer_id = 1');
if (!linhas.length) {
  console.log('Camada 1 já está sem edições.');
} else {
  const original = typeof linhas[0].data === 'string' ? JSON.parse(linhas[0].data) : linhas[0].data;
  const pasta = join(RAIZ, 'packages', 'server', 'backups');
  await mkdir(pasta, { recursive: true });
  const arquivo = join(pasta, `antes-limpar-layer1-${Date.now()}.json`);
  await writeFile(arquivo, JSON.stringify(original, null, 1), 'utf8');
  const vazio = {};
  for (const [chave, valor] of Object.entries(original)) if (Array.isArray(valor)) vazio[chave] = [];
  delete vazio.portals; // sem lista própria, a camada volta aos portais de fábrica
  await pool.query('UPDATE layer_custom SET data = ? WHERE layer_id = 1', [JSON.stringify(vazio)]);
  console.log(`Camada 1 limpa. Backup: ${arquivo}`);
}
await pool.end();
