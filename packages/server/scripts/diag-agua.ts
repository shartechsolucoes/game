// Diagnóstico: monta a Camada 1 com o mapa salvo (--mapa json) e roda a água simulada por alguns minutos.
import { readFileSync } from 'node:fs';
import { buildLayout, setLayerCustom, computeLayer1Relief, adoptLayer1Relief, buildWaterSimGrid, WaterSim } from '@ambar/shared';
const file = process.argv[process.argv.indexOf('--mapa') + 1];
const j = JSON.parse(readFileSync(file, 'utf8'));
const custom = j.custom ?? j;
setLayerCustom(1, custom);
adoptLayer1Relief(computeLayer1Relief(custom));
const level = buildLayout(1, { deferRelief: true });
const box = level.heightmap?.water;
console.log('recorte', box && { minX: box.minX, minZ: box.minZ, cols: box.cols, rows: box.rows, cell: box.cell });
const grid = buildWaterSimGrid(level);
if (!grid) { console.log('sem grade'); process.exit(0); }
console.log('fontes', grid.sources.map((s) => ({ cells: s.cells.length, rate: s.rate })));
const sim = new WaterSim(grid);
for (let t = 0; t < 180; t += 0.25) sim.advance(0.25);
const anySim = sim as unknown as { depth?: Float32Array; h?: Float32Array };
const d = anySim.depth ?? anySim.h;
if (d) { let n = 0, sum = 0; for (const v of d) if (v > 0.01) { n++; sum += v; } console.log('molhados', n, 'volume', sum.toFixed(1)); }
else console.log(Object.keys(sim));
import { groundHeight, biomeWeights, lavaAt } from '@ambar/shared';
for (const s of (custom.surfacePaint ?? []).filter((p: { kind: string }) => p.kind === 'w')) {
  const g = groundHeight(level, s.x, s.z);
  const i = Math.round((s.x - grid.minX) / grid.cell), k = Math.round((s.z - grid.minZ) / grid.cell);
  console.log(s.x.toFixed(0), s.z.toFixed(0), 'chão', g.toFixed(1), 'mar', level.seaLevel, 'lava', lavaAt(s.x, s.z), 'bioma', JSON.stringify(biomeWeights(s.x, s.z)), 'fundura', d?.[k * grid.cols + i]?.toFixed(2));
}
