// Teste das obras de pedra do editor (shared/stonework.ts): monta pontes e escadas em lugares do mapa da Camada 1 e
// anda por elas com a física do jogo (applyInput), nos dois sentidos.
//
//   npx tsx scripts/teste-obras-pedra.ts [--mapa layer1-custom.json]
import { readFileSync } from 'node:fs';
import {
  buildLayout,
  checkWalk,
  levelWithPlan,
  planStoneBridge,
  planStoneStairs,
  setLayerCustom,
  stoneTopAt,
  type LevelLayout,
  type StonePlan,
  type WalkResult,
} from '@ambar/shared';

const args = new Map<string, string>();
for (let i = 2; i < process.argv.length; i += 2) args.set(process.argv[i].replace(/^--/, ''), process.argv[i + 1]);
const custom = args.get('mapa') ? JSON.parse(readFileSync(args.get('mapa')!, 'utf8')) : {};
setLayerCustom(1, custom);
const base = buildLayout(1) as LevelLayout;
const sea = base.seaLevel ?? 0;

let failed = 0;
const fmt = (r: WalkResult) =>
  r.ok ? 'OK' : `travou em (${r.stuck!.x.toFixed(1)}, ${(r.stuck!.y - sea).toFixed(2)}, ${r.stuck!.z.toFixed(1)})`;
function run(name: string, plan: StonePlan | null) {
  if (!plan) {
    console.log(`${name}: sem plano`);
    failed++;
    return;
  }
  const t0 = performance.now();
  const { go, back } = checkWalk(levelWithPlan(base, plan, 30), plan);
  const ms = performance.now() - t0;
  console.log(`${name}: ${plan.info}. Ida ${fmt(go)}, volta ${fmt(back)} (${ms.toFixed(0)} ms).`);
  if (!go.ok || !back.ok) failed++;
}

// Ponte entre a praia da ilha em camadas e o platô da costa (os pontos do primeiro script), sobre o mapa sem edições.
for (const opts of [
  {},
  { hump: 0, pillars: false, parapet: false },
  { halfWidth: 2.5, hump: 4 },
  { halfWidth: 1 },
  { material: 'wood', hump: 0 },
  { material: 'wood', hump: 2, halfWidth: 1 },
  { material: 'wood', hump: 1, pillars: false, parapet: false },
  { material: 'rope', halfWidth: 1 },
  { material: 'rope', halfWidth: 1.6 },
] as const) {
  run(`Ponte ${JSON.stringify(opts)}`, planStoneBridge(base, { x: 190, z: -552 }, { x: 240, z: -531 }, opts));
}

// Escadas: procura encostas perto do nascimento (sobe de 4 a 9 m em ~18 m) e desenha caminhos retos e em curva nelas.
type P = { x: number; z: number };
function findSlopes(count: number): P[][] {
  const out: P[][] = [];
  for (let r = 40; r < 600 && out.length < count; r += 23) {
    for (let k = 0; k < 24 && out.length < count; k++) {
      const a = (k / 24) * Math.PI * 2 + r;
      const x = Math.sin(a) * r;
      const z = Math.cos(a) * r;
      const h0 = stoneTopAt(base, x, z);
      if (h0 < sea + 1) continue;
      for (let d = 0; d < 8; d++) {
        const dir = (d / 8) * Math.PI * 2;
        const ex = x + Math.sin(dir) * 18;
        const ez = z + Math.cos(dir) * 18;
        const h1 = stoneTopAt(base, ex, ez);
        if (h1 - h0 < 4 || h1 - h0 > 9) continue;
        // Caminho em curva: o meio desviado 4 m para o lado.
        const mx = (x + ex) / 2 + Math.cos(dir) * 4;
        const mz = (z + ez) / 2 - Math.sin(dir) * 4;
        const pts: P[] = [];
        for (let t = 0; t <= 1.0001; t += 1 / 12) {
          const u = 1 - t;
          pts.push({ x: u * u * x + 2 * u * t * mx + t * t * ex, z: u * u * z + 2 * u * t * mz + t * t * ez });
        }
        out.push(Object.assign(pts, { dir }));
        break;
      }
    }
  }
  return out;
}
const slopes = findSlopes(4);
slopes.forEach((path, i) => {
  const s = path[0];
  run(
    `Escada ${i + 1} em (${s.x.toFixed(1)}, ${s.z.toFixed(1)}, dir ${(path as P[] & { dir?: number }).dir?.toFixed(3)})`,
    planStoneStairs(base, path, {}),
  );
});
if (slopes[0]) {
  run('Escada 1, degrau 0,3, sem bordas', planStoneStairs(base, slopes[0], { rise: 0.3, borders: false }));
  run('Escada 1, larga e degrau 0,55', planStoneStairs(base, slopes[0], { rise: 0.55, halfWidth: 2.2 }));
}
console.log(failed ? `${failed} falharam.` : 'Tudo OK.');
if (failed) process.exitCode = 1;
