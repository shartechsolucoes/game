// Teste do teto de rocha (camada subterrânea): monta uma caverna de mentira com `heightmap.ceilingData` em cima do
// layout da Camada 1 e anda com o boneco por ela (applyInput, a mesma física do servidor e do cliente).
// Rode com: npx tsx scripts/teste-caverna.ts
import {
  applyInput,
  buildLayout,
  caveCeiling,
  ceilingHeight,
  groundHeight,
  pointSolid,
  PLAYER_HEIGHT,
  PLAYER_RADIUS,
  type Heightmap,
  type LevelLayout,
  type MoveState,
} from '@ambar/shared';

// Mapa: x de 0 a 100 m, z de -20 a 20 m, ponto a cada 0,5 m. Chão plano em 0, com uma rampa no salão.
const CELL = 0.5;
const MIN_X = 0;
const MIN_Z = -20;
const COLS = 201;
const ROWS = 81;

/** Corredor ao longo de x (|z| < 3) com teto de 4 m; fora dele, rocha maciça. */
const CORRIDOR_HALF = 3;
const CORRIDOR_CEIL = 4;
/** Clarabóia: céu aberto no corredor entre x = 20 e 30. */
const SKY = { x0: 20, x1: 30 };
/** Teto baixo (2,2 m, abaixo do alcance do pulo) entre x = 32 e 38: passa andando, o pulo bate a cabeça. */
const SNUG = { x0: 32, x1: 38, ceil: 2.2 };
/** Salão: x de 40 a 55, |z| < 15, teto de 12 m, com rampa subindo 1,8 m entre x = 44 e 50. */
const HALL = { x0: 40, x1: 55, half: 15, ceil: 12 };
const RAMP = { x0: 44, x1: 50, rise: 1.8 };
/** Passagem baixa: teto a 1,2 m entre x = 60 e 66 (não passa nem agachado). */
const LOW = { x0: 60, x1: 66, ceil: 1.2 };

function floorAt(x: number): number {
  if (x <= RAMP.x0) return 0;
  if (x >= RAMP.x1) return RAMP.rise;
  return ((x - RAMP.x0) / (RAMP.x1 - RAMP.x0)) * RAMP.rise;
}

function ceilAt(x: number, z: number): number {
  const inHall = x >= HALL.x0 && x <= HALL.x1 && Math.abs(z) < HALL.half;
  if (inHall) return HALL.ceil;
  if (Math.abs(z) >= CORRIDOR_HALF) return -1; // abaixo do chão: parede maciça
  if (x >= SKY.x0 && x <= SKY.x1) return NaN;
  if (x >= LOW.x0 && x <= LOW.x1) return LOW.ceil + floorAt(x);
  if (x >= SNUG.x0 && x <= SNUG.x1) return SNUG.ceil;
  return CORRIDOR_CEIL + floorAt(x);
}

const data: number[] = [];
const ceilingData = new Float32Array(COLS * ROWS);
for (let j = 0; j < ROWS; j++)
  for (let i = 0; i < COLS; i++) {
    const x = MIN_X + i * CELL;
    const z = MIN_Z + j * CELL;
    data.push(Math.round(floorAt(x) * 100));
    const c = ceilAt(x, z);
    ceilingData[j * COLS + i] = Number.isNaN(c) ? NaN : Math.round(c * 100);
  }

const heightmap: Heightmap = {
  cell: CELL,
  cols: COLS,
  rows: ROWS,
  minX: MIN_X,
  minZ: MIN_Z,
  scale: 1,
  offset: [0, 0, 0],
  data,
  ceilingData,
};
const base = buildLayout(1, { deferRelief: true });
const cave: LevelLayout = {
  ...base,
  heightmap,
  seaLevel: undefined,
  dug: [],
  tunnels: [],
  cave: undefined,
  solids: [],
  rocks: [],
  pillars: [],
  trees: [],
  props: [],
  portals: [],
  terrain: [],
};
// Mesmo mapa sem teto: o pulo de referência.
const open: LevelLayout = { ...cave, heightmap: { ...heightmap, ceilingData: undefined } };

const EAST = Math.PI / 2; // frente = (sin yaw, cos yaw): +x
const NORTH = 0; // +z

type Keys = { forward?: number; jump?: boolean; crouch?: boolean };
function run(level: LevelLayout, x: number, z: number, yaw: number, seconds: number, keys: Keys) {
  const s: MoveState = { x, y: groundHeight(level, x, z), z, vy: 0, grounded: true, yaw, pitch: 0 };
  let maxY = s.y;
  const frames = Math.round(seconds * 60);
  for (let f = 0; f < frames; f++) {
    applyInput(
      s,
      {
        seq: f,
        forward: keys.forward ?? 0,
        right: 0,
        jump: !!keys.jump && f === 0,
        sprint: false,
        crouch: keys.crouch,
        yaw,
        pitch: 0,
        dt: 1 / 60,
      },
      1 / 60,
      level,
    );
    maxY = Math.max(maxY, s.y);
  }
  return { ...s, maxY };
}

let fails = 0;
function check(name: string, ok: boolean, detail: string) {
  if (!ok) fails++;
  console.log(`${ok ? 'OK   ' : 'FALHA'} ${name} (${detail})`);
}

// Leitura direta do teto.
check('teto do corredor em 4 m', Math.abs(ceilingHeight(cave, 10, 0) - 4) < 0.01, `${ceilingHeight(cave, 10, 0)}`);
check('clarabóia sem teto', ceilingHeight(cave, 25, 0) === Infinity, `${ceilingHeight(cave, 25, 0)}`);
check('rocha acima do teto', pointSolid(cave, 10, 5, 0), 'y = 5 m');
check('ar no corredor', !pointSolid(cave, 10, 2, 0), 'y = 2 m');
check('parede maciça fora do corredor', pointSolid(cave, 10, 1, 5), 'z = 5 m, y = 1 m');
check(
  'caveCeiling vê o teto',
  Math.abs(caveCeiling(cave, 10, 0, 0, PLAYER_RADIUS * 0.7) - 4) < 0.01,
  `${caveCeiling(cave, 10, 0, 0, PLAYER_RADIUS * 0.7)}`,
);

// Andar pelo corredor.
const walk = run(cave, 5, 0, EAST, 2, { forward: 1 });
check('anda pelo corredor', walk.x > 12 && Math.abs(walk.y) < 0.05, `x ${walk.x.toFixed(2)}, y ${walk.y.toFixed(2)}`);

// Pulo: sob o teto a cabeça para nele; na clarabóia, pulo inteiro.
const ref = run(open, 10, 0, EAST, 1.5, { jump: true });
const under = run(cave, 10, 0, EAST, 1.5, { jump: true });
const sky = run(cave, 25, 0, EAST, 1.5, { jump: true });
check('pulo de referência sobe', ref.maxY > 0.5, `pico ${ref.maxY.toFixed(2)} m`);
check(
  'sob o teto a cabeça não atravessa a rocha',
  under.maxY + PLAYER_HEIGHT <= CORRIDOR_CEIL + 0.01,
  `pico dos pés ${under.maxY.toFixed(2)} m, cabeça ${(under.maxY + PLAYER_HEIGHT).toFixed(2)} m, teto ${CORRIDOR_CEIL} m`,
);
check('volta ao chão depois do pulo', under.grounded && Math.abs(under.y) < 0.05, `y ${under.y.toFixed(2)}`);
check('na clarabóia o pulo é inteiro', Math.abs(sky.maxY - ref.maxY) < 0.01, `pico ${sky.maxY.toFixed(2)} m`);

// Teto baixo: entra andando, e o pulo para com a cabeça no teto.
const snugWalk = run(cave, 30.5, 0, EAST, 1, { forward: 1 });
check('entra andando sob o teto de 2,2 m', snugWalk.x > SNUG.x0 + 1, `x ${snugWalk.x.toFixed(2)}`);
const snug = run(cave, 35, 0, EAST, 1.5, { jump: true });
check(
  'pulo sob o teto de 2,2 m bate a cabeça',
  snug.maxY < ref.maxY - 0.2 && snug.maxY + PLAYER_HEIGHT <= SNUG.ceil + 0.01 && snug.grounded,
  `pico dos pés ${snug.maxY.toFixed(2)} m, cabeça ${(snug.maxY + PLAYER_HEIGHT).toFixed(2)} m`,
);

// Pulo andando sob o teto: não pode travar no ar nem atravessar.
const runJump = run(cave, 5, 0, EAST, 1.5, { forward: 1, jump: true });
check(
  'pulo andando sob o teto segue em frente',
  runJump.x > 10 && runJump.maxY + PLAYER_HEIGHT <= CORRIDOR_CEIL + 0.01,
  `x ${runJump.x.toFixed(2)}, cabeça no pico ${(runJump.maxY + PLAYER_HEIGHT).toFixed(2)} m`,
);

// Paredes: a rocha maciça barra o lado, a passagem baixa barra a frente.
const side = run(cave, 10, 0, NORTH, 2, { forward: 1 });
check('parede lateral barra', side.z < CORRIDOR_HALF, `z ${side.z.toFixed(2)}`);
const low = run(cave, 56, 0, EAST, 3, { forward: 1 });
check('passagem baixa (1,2 m) barra', low.x < LOW.x0, `x ${low.x.toFixed(2)}`);
const lowCrouch = run(cave, 56, 0, EAST, 3, { forward: 1, crouch: true });
check('passagem baixa barra agachado', lowCrouch.x < LOW.x0, `x ${lowCrouch.x.toFixed(2)}`);

// Rampa do salão: sobe andando até o patamar.
const ramp = run(cave, 41, 0, EAST, 3, { forward: 1 });
check(
  'sobe a rampa do salão',
  Math.abs(ramp.y - RAMP.rise) < 0.1 && ramp.x > RAMP.x1,
  `x ${ramp.x.toFixed(2)}, y ${ramp.y.toFixed(2)}`,
);

// Sem o teto, a mesma caverna é chão plano: andar para o lado não é barrado.
const sideOpen = run(open, 10, 0, NORTH, 1, { forward: 1 });
check('sem teto nada barra', sideOpen.z > CORRIDOR_HALF, `z ${sideOpen.z.toFixed(2)}`);

// Pinceladas do editor valem por cima do teto: Remover abre a parede, Criar fecha o corredor.
const edited: LevelLayout = {
  ...cave,
  dug: [
    { x: 10, z: 4, y: 1, radius: 1.5 },
    { x: 14, z: 0, y: 1, radius: 1.5, kind: 'add' },
  ],
};
check(
  'Remover abre a parede da caverna',
  !pointSolid(edited, 10, 1, 4) && pointSolid(cave, 10, 1, 4),
  'z = 4 m, y = 1 m',
);
const blocked = run(edited, 8, 0, EAST, 2, { forward: 1 });
check('Criar fecha o corredor', blocked.x < 13, `x ${blocked.x.toFixed(2)}`);

console.log(fails ? `${fails} FALHA(S)` : 'Tudo OK.');
process.exit(fails ? 1 : 0);
