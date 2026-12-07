// Teste do paredão (Camada 1, relevo sem edição): acha encostas íngremes perto da costa e tenta subir andando (correndo
// morro acima) e pulando sem parar. Mede a maior altura (acima do início) em que o boneco fica em pé num ponto com
// inclinação acima de 2 (~63°). Andando, passa de 3 m é falha; pulando, até ~2 m é normal (pulo 0,84 m + escalar borda
// até 1,3 m sobre bordas baixas). Parado, o boneco não pode terminar no paredão. Rode com: npx tsx scripts/teste-paredao.ts
import {
  applyInput,
  buildLayout,
  groundHeight,
  type LevelLayout,
  type MoveState,
  type PlayerInput,
} from '@ambar/shared';

const level = buildLayout(1, { deferRelief: true }) as LevelLayout;
const hm = level.heightmap!;
const sea = level.seaLevel ?? 0;

function slopeAt(x: number, z: number) {
  const e = 0.75;
  const gx = (groundHeight(level, x + e, z) - groundHeight(level, x - e, z)) / (2 * e);
  const gz = (groundHeight(level, x, z + e) - groundHeight(level, x, z - e)) / (2 * e);
  return { gx, gz, s: Math.hypot(gx, gz) };
}

// Procura pontos de paredão: inclinação > 2 com 2..15 m acima do mar.
const spots: { x: number; z: number; s: number }[] = [];
for (let j = 10; j < hm.rows - 10 && spots.length < 4000; j += 7) {
  for (let i = 10; i < hm.cols - 10; i += 7) {
    const x = hm.minX + i * hm.cell;
    const z = hm.minZ + j * hm.cell;
    const h = groundHeight(level, x, z);
    if (h < sea + 1 || h > sea + 15) continue;
    const { s } = slopeAt(x, z);
    if (s > 1.6 && s < 8) spots.push({ x, z, s });
  }
}
console.log(`mar ${sea.toFixed(2)}; ${spots.length} pontos íngremes`);

const mm = (a: number, b: number) => (a * b <= 0 ? 0 : Math.abs(a) < Math.abs(b) ? a : b);
/** Inclinação "de verdade" sob o boneco: os dois lados íngremes (minmod), como no escorregar. */
function wallSlope(x: number, z: number) {
  const e = 0.75;
  const f0 = groundHeight(level, x, z);
  const g = (a: number, b: number) => groundHeight(level, a, b);
  return Math.hypot(mm(g(x + e, z) - f0, f0 - g(x - e, z)), mm(g(x, z + e) - f0, f0 - g(x, z - e))) / e;
}

function run(x0: number, z0: number, mode: 'walk' | 'jump' | 'idle', frames = 600) {
  const { gx, gz } = slopeAt(x0, z0);
  const yaw = Math.atan2(gx, gz); // olha morro acima (yaw 0 = +z, sin -> x)
  const s: MoveState = { x: x0, y: groundHeight(level, x0, z0), z: z0, vy: 0, grounded: true, yaw, pitch: 0 };
  const y0 = s.y;
  let maxY = s.y;
  let steepClimb = 0;
  for (let f = 0; f < frames; f++) {
    const input: PlayerInput = {
      seq: f,
      forward: mode === 'idle' ? 0 : 1,
      right: 0,
      jump: mode === 'jump',
      sprint: mode !== 'idle',
      yaw,
      pitch: 0,
      dt: 1 / 60,
    };
    const pSteep = s.grounded && wallSlope(s.x, s.z) > 2;
    applyInput(s, input, 1 / 60, level);
    if (pSteep && s.grounded && wallSlope(s.x, s.z) > 2) steepClimb = Math.max(steepClimb, s.y - y0);
    maxY = Math.max(maxY, s.y);
  }
  return { gain: maxY - y0, end: s.y - y0, steepClimb, rest: wallSlope(s.x, s.z) };
}

const seed = (k: number) => spots[Math.floor((k * 7919) % spots.length)];
let worstWalk = 0,
  worstJump = 0;
const bad: string[] = [];
let idleBad = 0;
const res: { w: number; j: number }[] = [];
for (let k = 0; k < Math.min(300, spots.length); k++) {
  const p = seed(k);
  const w = run(p.x, p.z, 'walk');
  const j = run(p.x, p.z, 'jump');
  const i = run(p.x, p.z, 'idle', 240);
  worstWalk = Math.max(worstWalk, w.steepClimb);
  worstJump = Math.max(worstJump, j.steepClimb);
  if (i.rest > 1.5) idleBad++;
  res.push({ w: w.steepClimb, j: j.steepClimb });
  if (w.steepClimb > 1.5 || j.steepClimb > 1.5 || i.rest > 1.5)
    bad.push(
      `(${p.x.toFixed(1)}, ${p.z.toFixed(1)}) incl ${p.s.toFixed(2)}: subida no paredão andando ${w.steepClimb.toFixed(2)} pulando ${j.steepClimb.toFixed(2)}; parado termina em incl ${i.rest.toFixed(2)}`,
    );
}
console.log(
  `pior subida em paredão: andando ${worstWalk.toFixed(2)} m, pulando ${worstJump.toFixed(2)} m; parado em paredão: ${idleBad}`,
);
const hist = (k: 'w' | 'j') =>
  [0.5, 1, 1.5, 2, 3, 5, 10].map((t) => `${t}:${res.filter((r) => r[k] > t).length}`).join(' ');
console.log('andando >', hist('w'));
console.log('pulando >', hist('j'));
console.log(`${bad.length} casos ruins`);
for (const b of bad.slice(0, 25)) console.log(' ', b);
const fail = worstWalk > 3 || idleBad > res.length * 0.05;
console.log(fail ? 'FALHA: o boneco sobe ou fica parado no paredão' : 'OK: o paredão não se sobe andando');
