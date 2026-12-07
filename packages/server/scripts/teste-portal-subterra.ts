// Teste da entrada da Subterra com a física de verdade (applyInput): na Camada 1, um boneco anda de fora da boca da
// caverna, desce a rampa e chega ao portal no fundo da sala; na Subterra, anda do nascimento até o portal de volta.
// Nos dois lados, quem chega por portal (o mesmo ponto de LayerRoom.portalArrival) fica de pé, fora da rocha e longe
// do gatilho, e consegue andar de novo até o portal.
// Rode com: npx tsx scripts/teste-portal-subterra.ts
import {
  applyInput,
  buildLayout,
  CAVE_ACCESS_TRAIL,
  groundHeight,
  pointSolid,
  portalClearance,
  portalFloor,
  SUBTERRA_LAYER,
  type LevelLayout,
  type MoveState,
  type Portal,
} from '@ambar/shared';

const DT = 1 / 60;
let fails = 0;
function check(name: string, ok: boolean, detail: string) {
  if (!ok) fails++;
  console.log(`${ok ? 'OK   ' : 'FALHA'} ${name} (${detail})`);
}

/** Corpo dentro da rocha: amostra no peito e na cabeça. */
const inRock = (level: LevelLayout, s: MoveState) =>
  pointSolid(level, s.x, s.y + 0.9, s.z) || pointSolid(level, s.x, s.y + 1.6, s.z);

/** Anda até cada ponto, em ordem; devolve se chegou no último (a menos de `reach` m) sem entrar na rocha. */
function walk(level: LevelLayout, s: MoveState, pts: { x: number; z: number }[], reach: number, label: string) {
  let at = 0;
  let rock = 0;
  for (let f = 0; f < 60 / DT; f++) {
    const p = pts[at];
    const d = Math.hypot(p.x - s.x, p.z - s.z);
    if (d < (at === pts.length - 1 ? reach : 0.8)) {
      if (at === pts.length - 1) {
        check(
          label,
          rock === 0,
          `${(f * DT).toFixed(1)} s, pés em ${s.y.toFixed(2)} m${rock ? `, ${rock} quadros na rocha` : ''}`,
        );
        return s;
      }
      at++;
      continue;
    }
    const yaw = Math.atan2(p.x - s.x, p.z - s.z);
    applyInput(s, { seq: f, forward: 1, right: 0, jump: false, sprint: false, yaw, pitch: 0, dt: DT }, DT, level);
    if (inRock(level, s)) rock++;
  }
  check(
    label,
    false,
    `parou em (${s.x.toFixed(1)}, ${s.y.toFixed(2)}, ${s.z.toFixed(1)}), alvo ${at + 1}/${pts.length}`,
  );
  return s;
}

/** Chega por `portal` (ponto de LayerRoom.portalArrival) e espera um segundo parado. */
function arrive(level: LevelLayout, portal: Portal, label: string): MoveState {
  const yaw = portal.yaw ?? 0;
  const dist = portal.radius + 3.6;
  const x = portal.x + Math.sin(yaw) * dist;
  const z = portal.z + Math.cos(yaw) * dist;
  const s: MoveState = { x, y: portalFloor(level, x, z, portal.y), z, vy: 0, grounded: true, yaw, pitch: 0 };
  for (let f = 0; f < 60; f++)
    applyInput(s, { seq: f, forward: 0, right: 0, jump: false, sprint: false, yaw, pitch: 0, dt: DT }, DT, level);
  const ok = s.grounded && !inRock(level, s) && Math.abs(s.y - portalFloor(level, x, z, portal.y)) < 0.3;
  check(`${label}: chega de pé, fora da rocha`, ok, `(${s.x.toFixed(1)}, ${s.y.toFixed(2)}, ${s.z.toFixed(1)})`);
  const gap = Math.hypot(s.x - portal.x, s.z - portal.z) - portal.radius;
  check(`${label}: chega fora do gatilho do portal`, gap > 0.5, `${gap.toFixed(1)} m da borda`);
  return s;
}

// Camada 1: boca da caverna → rampa → sala → portal.
const l1 = buildLayout(1);
const down = l1.portals.find((p) => p.targetLayer === SUBTERRA_LAYER);
const cave = l1.cave!;
check('Camada 1 tem o portal para a Subterra', !!down, `${l1.portals.length} portais`);
if (down) {
  const ux = Math.sin(cave.yaw);
  const uz = Math.cos(cave.yaw);
  // Começa logo depois da boca: do lado de fora o morro é íngreme (o caminho até a boca é outra história).
  const ox = cave.x + ux;
  const oz = cave.z + uz;
  console.log(
    `     portal em (${down.x.toFixed(1)}, ${down.z.toFixed(1)}), chão ${portalFloor(l1, down.x, down.z, down.y).toFixed(2)} m, vão ${portalClearance(l1, down.x, down.z, down.y).toFixed(1)} m`,
  );
  const s: MoveState = { x: ox, y: groundHeight(l1, ox, oz), z: oz, vy: 0, grounded: true, yaw: cave.yaw, pitch: 0 };
  walk(
    l1,
    s,
    [
      { x: cave.x + ux * cave.length, z: cave.z + uz * cave.length },
      { x: down.x, z: down.z },
    ],
    down.radius,
    'Camada 1: anda da boca da caverna até o portal',
  );
  const back = arrive(l1, down, 'Camada 1 (volta da Subterra)');
  check('Camada 1: o portal cabe na sala', portalClearance(l1, down.x, down.z, down.y) > 4.6, 'modelo de 4,5 m');
  walk(l1, back, [{ x: cave.x + ux, z: cave.z + uz }], 1, 'Camada 1: sai da sala pela rampa até a boca');

  // Caminho do vale até a boca (caveAccessDug): de vários pontos do campo ao pé do morro, segue a trilha morro acima
  // (pontos de layout.trails) e chega à boca; depois desce da boca até o campo.
  const trail = (l1.trails ?? []).filter((p) => p.kind === CAVE_ACCESS_TRAIL);
  check('Camada 1 tem a trilha do caminho da caverna', trail.length > 10, `${trail.length} pontos`);
  const upway = [...trail].reverse().filter((_, i) => i % 2 === 0);
  for (const [vx, vz] of [
    [2, -72],
    [15, -55],
    [-10, -62],
    [25, -45],
    [30, -30],
    [-12, -70],
  ]) {
    const x = cave.x + vx;
    const z = cave.z + vz;
    const v: MoveState = { x, y: groundHeight(l1, x, z), z, vy: 0, grounded: true, yaw: 0, pitch: 0 };
    walk(l1, v, [...upway, { x: cave.x, z: cave.z }], 1, `Camada 1: sobe do vale (${vx}, ${vz}) até a boca`);
  }
  const top: MoveState = { x: cave.x - ux * 0.5, y: 0, z: cave.z - uz * 0.5, vy: 0, grounded: true, yaw: 0, pitch: 0 };
  top.y = groundHeight(l1, top.x, top.z);
  walk(l1, top, [...upway].reverse(), 1, 'Camada 1: desce da boca até o vale');
}

// Subterra: nascimento → portal de volta.
const l2 = buildLayout(SUBTERRA_LAYER);
const up = l2.portals.find((p) => p.targetLayer === 1);
check('Subterra tem o portal de volta à Camada 1', !!up, `${l2.portals.length} portais`);
if (up) {
  console.log(
    `     portal em (${up.x.toFixed(1)}, ${up.z.toFixed(1)}), chão ${portalFloor(l2, up.x, up.z).toFixed(2)} m, vão ${portalClearance(l2, up.x, up.z).toFixed(1)} m`,
  );
  check('Subterra: teto acima do modelo do portal', portalClearance(l2, up.x, up.z) > 4.6, 'modelo de 4,5 m');
  const s: MoveState = { x: 0, y: groundHeight(l2, 0, 0), z: 0, vy: 0, grounded: true, yaw: 0, pitch: 0 };
  walk(l2, s, [{ x: up.x, z: up.z }], up.radius, 'Subterra: anda do nascimento até o portal');
  const back = arrive(l2, up, 'Subterra (vem da Camada 1)');
  walk(l2, back, [{ x: up.x, z: up.z }], up.radius, 'Subterra: anda de novo até o portal');
}

console.log(fails ? `\n${fails} falha(s).` : '\nTudo certo.');
process.exit(fails ? 1 : 0);
