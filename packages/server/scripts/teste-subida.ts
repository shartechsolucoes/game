// Teste de subida na rocha criada (Camada 1): monta a torre de 5 volumes na areia e anda o boneco de frente para ela.
// Passa se o boneco nunca fica com a cabeça ou o peito dentro da rocha. Rode com: npx tsx scripts/teste-subida.ts
import {
  applyInput,
  buildLayout,
  groundHeight,
  pointSolid,
  PLAYER_HEIGHT,
  type LevelLayout,
  type MoveState,
  type PlayerInput,
} from '@ambar/shared';

const X = -49;
const Z = -372;
const G = -4.1;
const STACK = [
  { dy: 2, r: 3.5 },
  { dy: 4.5, r: 3 },
  { dy: 7, r: 2.5 },
  { dy: 9.5, r: 2 },
  { dy: 12, r: 1.6 },
];

const base = buildLayout(1, { deferRelief: true }) as LevelLayout;
const tower = STACK.map((s) => ({ x: X, z: Z, y: +(G + s.dy).toFixed(2), radius: s.r, kind: 'add' }));
const level = { ...base, dug: [...(base.dug ?? []), ...tower] } as LevelLayout;

function walk(startX: number, startZ: number, yaw: number, frames: number) {
  const s: MoveState = {
    x: startX,
    y: groundHeight(level, startX, startZ),
    z: startZ,
    vy: 0,
    grounded: true,
    yaw,
    pitch: 0,
  };
  let seq = 0;
  let bad = 0;
  let maxY = s.y;
  for (let f = 0; f < frames; f++) {
    const input: PlayerInput = {
      seq: seq++,
      forward: 1,
      right: 0,
      jump: false,
      sprint: false,
      yaw,
      pitch: 0,
      dt: 1 / 60,
    };
    applyInput(s, input, 1 / 60, level);
    maxY = Math.max(maxY, s.y);
    // Peito e cabeça dentro da rocha (o corpo tem PLAYER_HEIGHT; olha o meio e o topo).
    if (pointSolid(level, s.x, s.y + 0.9, s.z) || pointSolid(level, s.x, s.y + PLAYER_HEIGHT - 0.1, s.z)) bad++;
  }
  return { x: s.x, z: s.z, y: s.y, maxY, bad };
}

// Procura o giro que anda na direção da torre a partir de 9 m de distância.
const start = { x: X + 9, z: Z };
let best = { yaw: 0, dist: Infinity };
for (let k = 0; k < 24; k++) {
  const yaw = (k / 24) * Math.PI * 2;
  const r = walk(start.x, start.z, yaw, 180);
  const d = Math.hypot(r.x - X, r.z - Z);
  if (d < best.dist) best = { yaw, dist: d };
}
const r = walk(start.x, start.z, best.yaw, 600);
console.log(`chão em (${X}, ${Z}) = ${G} m; boneco começa em (${start.x}, ${start.z})`);
console.log(
  `giro ${((best.yaw * 180) / Math.PI).toFixed(0)}°: fim em (${r.x.toFixed(2)}, ${r.z.toFixed(2)}), y=${r.y.toFixed(2)} m, y máx=${r.maxY.toFixed(2)} m`,
);
console.log(r.bad === 0 ? 'OK: não entrou na rocha' : `FALHA: ${r.bad} quadros com o corpo dentro da rocha`);
