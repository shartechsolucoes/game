// Escala a Camada 1 salva no banco (tabela layer_custom e posições dos jogadores) por um fator, para acompanhar o
// mapa refeito em outra escala (scripts/bake-layer1-height.mjs com outra escala do modelo). O nascimento é o centro
// da escala, então tudo (x, y, z relativos a ele) é multiplicado pelo fator.
// Posições, alturas e raios dos pincéis (relevo, aplainar, pintura, cortes da Remover) crescem; o tamanho das peças
// (pedras, árvores, colunas, módulos de túnel) não muda.
// Antes de gravar, guarda uma cópia em packages/server/backups/antes-escala-*.json.
// Uso: node packages/server/scripts/escalar-camada1.mjs 1.5

import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const RAIZ = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const require = createRequire(join(RAIZ, 'packages', 'server', 'package.json'));
const mysql = require('mysql2/promise');

const K = Number(process.argv[2]);
if (!(K > 0)) {
  console.error('Informe o fator, por exemplo: node packages/server/scripts/escalar-camada1.mjs 1.5');
  process.exit(1);
}

const env = {};
for (const linha of (await readFile(join(RAIZ, '.env'), 'utf8')).split(/\r?\n/)) {
  const m = linha.match(/^\s*([A-Z_]+)\s*=\s*(.*)$/);
  if (m) env[m[1]] = m[2].replace(/^["']|["']$/g, '');
}

/** Listas cujo `radius` é o tamanho de um pincel no chão (cresce com o mapa). */
const RAIO_DE_PINCEL = new Set(['terrain', 'sculpt', 'surfacePaint']);
const r2 = (v) => Math.round(v * 100) / 100;

const pool = mysql.createPool({
  host: env.DB_HOST,
  port: Number(env.DB_PORT ?? 3306),
  user: env.DB_USER,
  password: env.DB_PASSWORD,
  database: env.DB_NAME,
  connectionLimit: 2,
});

const pasta = join(RAIZ, 'packages', 'server', 'backups');
await mkdir(pasta, { recursive: true });
const carimbo = Date.now();

const [linhas] = await pool.query('SELECT data FROM layer_custom WHERE layer_id = 1');
if (linhas.length) {
  const original = typeof linhas[0].data === 'string' ? JSON.parse(linhas[0].data) : linhas[0].data;
  await writeFile(join(pasta, `antes-escala-layer1-${carimbo}.json`), JSON.stringify(original, null, 1), 'utf8');
  const novo = { ...original };
  const resumo = [];
  for (const [chave, valor] of Object.entries(original)) {
    if (chave === 'openCells') continue; // dados da caverna antiga, não usados pela ilha
    if (Array.isArray(valor) && valor.length && typeof valor[0] === 'object' && valor[0] !== null && 'x' in valor[0]) {
      novo[chave] = valor.map((it) => {
        const out = { ...it, x: r2(it.x * K), z: r2(it.z * K) };
        if (typeof it.y === 'number') out.y = r2(it.y * K);
        if (chave === 'dug' && !it.radius) {
          // Bloco de 1 m: continua no centro de um bloco inteiro.
          out.x = Math.floor(it.x * K) + 0.5;
          out.z = Math.floor(it.z * K) + 0.5;
          if (typeof it.y === 'number') out.y = Math.floor(it.y * K) + 0.5;
        }
        if (typeof it.radius === 'number' && (RAIO_DE_PINCEL.has(chave) || (chave === 'dug' && it.radius))) {
          out.radius = r2(it.radius * K);
        }
        if (chave === 'terrain' && typeof it.delta === 'number') out.delta = r2(it.delta * K);
        return out;
      });
      resumo.push(`${chave}: ${valor.length}`);
    } else if (valor && typeof valor === 'object' && !Array.isArray(valor) && typeof valor.x === 'number') {
      novo[chave] = { ...valor, x: r2(valor.x * K), z: r2(valor.z * K) };
      resumo.push(chave);
    }
  }
  await pool.query('UPDATE layer_custom SET data = ? WHERE layer_id = 1', [JSON.stringify(novo)]);
  console.log(`Camada 1 escalada ${K}x: ${resumo.join(', ')}`);
} else {
  console.log('Camada 1 sem dados salvos no banco.');
}

const [pos] = await pool.query('SELECT player_name, x, y, z FROM player_position WHERE layer_id = 1');
await writeFile(join(pasta, `antes-escala-posicoes-${carimbo}.json`), JSON.stringify(pos, null, 1), 'utf8');
for (const p of pos) {
  await pool.query('UPDATE player_position SET x = ?, y = ?, z = ? WHERE player_name = ? AND layer_id = 1', [
    p.x * K,
    p.y * K,
    p.z * K,
    p.player_name,
  ]);
}
console.log(
  `${pos.length} posição(ões) de jogador escalada(s). Backups em packages/server/backups/antes-escala-*.json`,
);
await pool.end();
