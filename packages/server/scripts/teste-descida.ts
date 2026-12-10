// Teste da descida da caverna até a Subterra, sem portal: um boneco (applyInput, a física do jogo) desce andando da
// sala da caverna até o chão da Subterra, segue até o Salão da Chegada e volta.
// Rode com: npx tsx scripts/teste-descida.ts
import {
  applyInput,
  buildLayout,
  caveDescentRoute,
  fallDamage,
  pointSolid,
  solidSpans,
  type MoveState,
} from '@ambar/shared';

const level = buildLayout(1, { deferRelief: true });
const under = level.under!;
const DT = 1 / 60;
let fails = 0;
const check = (name: string, ok: boolean, detail: string) => {
  if (!ok) fails++;
  console.log(`${ok ? 'OK   ' : 'FALHA'} ${name} (${detail})`);
};
const route = caveDescentRoute(level.cave!);

function walk(pts: { x: number; y: number; z: number }[], label: string) {
  const s: MoveState = { ...pts[0], y: pts[0].y + 0.1, vy: 0, grounded: true, yaw: 0, pitch: 0 };
  let at = 0;
  let inside = 0;
  let fall = 0;
  let still = 0;
  let n = 0;
  for (; n < 120 / DT && at < pts.length - 1; n++) {
    let moved = false;
    while (at < pts.length - 1 && Math.hypot(pts[at + 1].x - s.x, pts[at + 1].z - s.z) < 1.2) {
      at++;
      moved = true;
    }
    still = moved ? 0 : still + 1;
    if (still > 8 / DT) break;
    const t = pts[Math.min(pts.length - 1, at + 1)];
    const yaw = Math.atan2(t.x - s.x, t.z - s.z);
    applyInput(s, { seq: n, forward: 1, right: 0, jump: false, sprint: true, yaw, pitch: 0, dt: DT }, DT, level);
    if (s.landed) fall = Math.max(fall, fallDamage(s.landed));
    if (pointSolid(level, s.x, s.y + 0.9, s.z)) inside++;
  }
  const end = pts[pts.length - 1];
  check(
    label,
    at === pts.length - 1 && !inside && fall === 0 && Math.abs(s.y - end.y) < 2,
    `${(n * DT).toFixed(0)} s, ponto ${at}/${pts.length - 1}, em (${s.x.toFixed(1)}, ${s.y.toFixed(1)}, ${s.z.toFixed(1)}), dentro da rocha ${inside}, queda ${fall.toFixed(2)}`,
  );
}

// Rocha entre a descida e o céu: só a boca da caverna pode ficar aberta.
let thin = Infinity;
for (const p of route) {
  const above = solidSpans(level, p.x, p.z).filter((sp) => sp.lo > p.y + 1);
  thin = Math.min(
    thin,
    above.reduce((sum, sp) => sum + sp.hi - sp.lo, 0),
  );
}
check('a descida tem rocha por cima', thin > 2, `mínimo ${thin.toFixed(1)} m`);
console.log(
  'fim da descida (na Subterra):',
  (route.at(-1)!.x - under.x).toFixed(1),
  (route.at(-1)!.z - under.z).toFixed(1),
);
walk(route, 'desce até a Subterra');
walk([...route].reverse(), 'sobe até a sala da caverna');
console.log(fails ? `${fails} FALHA(S)` : 'Tudo OK.');
process.exit(fails ? 1 : 0);
