import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import {
  setLayerCustom,
  buildLayout,
  buildWaterSimGrid,
  editShapes,
  editSpans,
  editedTop,
  groundHeight,
  seaWaterOf,
} from '../../shared/src/index.ts';
const RAIZ = join(import.meta.dirname, '..', '..', '..');
const require = createRequire(join(RAIZ, 'packages', 'server', 'package.json'));
const mysql = require('mysql2/promise');
const env: Record<string, string> = {};
for (const l of (await readFile(join(RAIZ, '.env'), 'utf8')).split(/\r?\n/)) {
  const m = l.match(/^\s*([A-Z_]+)\s*=\s*(.*)$/);
  if (m) env[m[1]] = m[2].replace(/^["']|["']$/g, '');
}
const pool = mysql.createPool({
  host: env.DB_HOST,
  port: Number(env.DB_PORT ?? 3306),
  user: env.DB_USER,
  password: env.DB_PASSWORD,
  database: env.DB_NAME,
  connectionLimit: 1,
});
const [rows] = await pool.query('SELECT data FROM layer_custom WHERE layer_id = 1');
const [pos] = await pool.query(
  "SELECT player_name, x, y, z, updated_at FROM player_position WHERE layer_id = 1 AND player_name <> 'testeagua' ORDER BY updated_at DESC LIMIT 1",
);
const custom = typeof rows[0].data === 'string' ? JSON.parse(rows[0].data) : rows[0].data;
await pool.end();
const p = pos[0];
console.log('jogador', p.x.toFixed(1), p.y.toFixed(1), p.z.toFixed(1), p.updated_at);
const dug = custom.dug as { x: number; z: number; y?: number; radius?: number; kind?: string }[];
const near = dug.map((d, n) => ({ ...d, n })).filter((d) => Math.hypot(d.x - p.x, d.z - p.z) < 40);
console.log(
  'cortes perto',
  near.length,
  'últimos',
  near.slice(-6).map((d) => [d.n, d.x.toFixed(1), d.z.toFixed(1), d.y?.toFixed(1), d.radius, d.kind ?? 'corte']),
);
setLayerCustom(1, custom);
const L = buildLayout(1);
const grid = buildWaterSimGrid(L);
const shapes = editShapes(L);
console.log('grade', grid ? [grid.minX, grid.minZ, grid.cols * grid.cell, grid.rows * grid.cell] : 'sem grade');
const sea = seaWaterOf(L)!;
const hm = L.heightmap!;
for (const d of near.slice(-6)) {
  const g = groundHeight(L, d.x, d.z);
  const spans = editSpans(shapes, d.x, d.z, g)
    .map((s) => `[${s.lo.toFixed(1)},${s.hi.toFixed(1)}]`)
    .join(' ');
  const inGrid =
    grid &&
    d.x >= grid.minX &&
    d.z >= grid.minZ &&
    d.x < grid.minX + grid.cols * grid.cell &&
    d.z < grid.minZ + grid.rows * grid.cell;
  const k = grid
    ? Math.round((d.z - grid.minZ) / grid.cell) * grid.cols + Math.round((d.x - grid.minX) / grid.cell)
    : -1;
  const fk = Math.round((d.z - hm.minZ) / hm.cell) * hm.cols + Math.round((d.x - hm.minX) / hm.cell);
  console.log(
    'corte',
    d.n,
    'chão',
    g.toFixed(2),
    'topo editado',
    editedTop(shapes, d.x, d.z, g).toFixed(2),
    'rocha',
    spans,
    'na grade',
    inGrid,
    'chão da simulação',
    inGrid ? grid!.ground[k].toFixed(2) : '-',
    'mar/vale',
    sea[fk],
  );
}
import { WaterSim, setLiveWater } from '../../shared/src/index.ts';
const sim = new WaterSim(grid!);
setLiveWater(sim);
const probe = near.slice(-6);
for (let t = 1; t <= 300; t++) {
  sim.advance(1);
  if (t % 60 === 0) {
    const ds = probe.map((d) => {
      const k = Math.round((d.z - grid!.minZ) / grid!.cell) * grid!.cols + Math.round((d.x - grid!.minX) / grid!.cell);
      return sim.depth[k].toFixed(2);
    });
    // água mais perto do buraco e o nível dela
    let best = 1e9,
      lvl = 0,
      bx = 0,
      bz = 0;
    for (let k = 0; k < sim.depth.length; k++) {
      if (sim.depth[k] < 0.02 || !Number.isNaN(grid!.fixed[k])) continue;
      const i = k % grid!.cols,
        j = (k - i) / grid!.cols;
      const x = grid!.minX + i * grid!.cell,
        z = grid!.minZ + j * grid!.cell;
      const dd = Math.hypot(x - probe[5].x, z - probe[5].z);
      if (dd < best) {
        best = dd;
        lvl = grid!.ground[k] + sim.depth[k];
        bx = x;
        bz = z;
      }
    }
    console.log(
      `t=${t}s lâmina nos cortes`,
      ds.join(' '),
      'água mais perto a',
      best.toFixed(1),
      'm em',
      bx.toFixed(1),
      bz.toFixed(1),
      'nível',
      lvl.toFixed(2),
    );
  }
}
