// Gera uma ponte de pedra em arco (Camada 1) como pinceladas de volume do editor, no mesmo material do mapa. A conta é a
// mesma da ferramenta Ponte do editor (planStoneBridge em shared/stonework.ts): tabuleiro em degraus com corcova, corpo
// do arco, pilares opcionais e mureta. Não grava nada: escreve um JSON com `dug` (aplicar como a ilha em camadas, ver
// gerar-ilha-camadas.ts) e confere a travessia nos dois sentidos com a física do jogo.
//
//   npx tsx scripts/gerar-ponte-pedra.ts --de 190,-552 --ate 240,-531 [--corcova 2] [--largura 1.7]
//     [--pilares 1] [--mureta 1] --mapa layer1.json --saida ponte.json
import { readFileSync, writeFileSync } from 'node:fs';
import {
  buildLayout,
  checkWalk,
  LAYER1_TERRAIN,
  levelWithPlan,
  planStoneBridge,
  setLayerCustom,
  type LevelLayout,
  type WalkResult,
} from '@ambar/shared';

const args = new Map<string, string>();
for (let i = 2; i < process.argv.length; i += 2) args.set(process.argv[i].replace(/^--/, ''), process.argv[i + 1]);
const pair = (v: string | undefined) => (v ?? '').split(',').map(Number) as [number, number];
const [AX, AZ] = pair(args.get('de'));
const [BX, BZ] = pair(args.get('ate'));
const OUT = args.get('saida') ?? 'ponte.json';
const SEA = (LAYER1_TERRAIN as { seaLevel: number }).seaLevel;
if (![AX, AZ, BX, BZ].every(Number.isFinite)) throw new Error('Use --de x,z --ate x,z');

const custom = args.get('mapa') ? JSON.parse(readFileSync(args.get('mapa')!, 'utf8')) : {};
setLayerCustom(1, custom);
const base = buildLayout(1) as LevelLayout;
const plan = planStoneBridge(
  base,
  { x: AX, z: AZ },
  { x: BX, z: BZ },
  {
    hump: Number(args.get('corcova') ?? 2),
    halfWidth: Number(args.get('largura') ?? 1.7),
    pillars: args.get('pilares') !== '0',
    parapet: args.get('mureta') !== '0',
  },
);
if (!plan) throw new Error('Pontas inválidas (vão entre 2 e 120 m).');
const { go, back } = checkWalk(levelWithPlan(base, plan), plan);
const fmt = (r: WalkResult) =>
  r.ok ? 'OK' : `travou em (${r.stuck!.x.toFixed(1)}, ${(r.stuck!.y - SEA).toFixed(2)}, ${r.stuck!.z.toFixed(1)})`;
console.log(`Ponte: ${plan.info}.`);
console.log(`Ida: ${fmt(go)}. Volta: ${fmt(back)}.`);
writeFileSync(OUT, JSON.stringify({ dug: plan.dug, props: [], from: { x: AX, z: AZ }, to: { x: BX, z: BZ } }, null, 1));
console.log(`Gravado em ${OUT}.`);
if (!go.ok || !back.ok) process.exitCode = 1;
