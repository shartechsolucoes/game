// Teste da estrada da Trilha (Camada 1): acha uma encosta íngreme, traça uma trilha reta morro acima, esculpe a
// estrada (trailRoadStrokes) e anda o boneco por ela com applyInput, virando para o próximo ponto da pista.
// Passa se o boneco chega ao fim da trilha, sobe o que a pista sobe e nunca fica com o corpo dentro da rocha.
// Rode com: npx tsx scripts/teste-trilha.ts [--x X --z Z --yaw GRAUS --len M]
import {
  MAX_WALK_SLOPE,
  PLAYER_HEIGHT,
  TRAIL_ROAD_SLOPE,
  applyInput,
  buildLayout,
  pointSolid,
  solidSpans,
  trailRoadProfile,
  trailRoadStrokes,
  type LevelLayout,
  type MoveState,
  type PlayerInput,
} from '@ambar/shared';

const arg = (name: string) => {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? Number(process.argv[i + 1]) : undefined;
};
const LEN = arg('len') ?? 45;
const HALF = 1.1;
/** Subida média da encosta procurada (m por m); --ingreme procura uma mais íngreme que a pista. */
const [RISE_MIN, RISE_MAX] = process.argv.includes('--ingreme') ? [0.5, 0.9] : [0.3, 0.5];

const base = buildLayout(1, { deferRelief: true }) as LevelLayout;
const top = (lv: LevelLayout, x: number, z: number) => {
  const s = solidSpans(lv, x, z);
  return s.length ? s[s.length - 1].hi : -1e4;
};
const sea = base.seaLevel ?? 0;

/** Encosta: subida média forte (mais que a pista deixa) ao longo de LEN m, toda acima do mar. */
function findSlope(): { x: number; z: number; dir: number } {
  const fx = arg('x');
  const fz = arg('z');
  const fy = arg('yaw');
  if (fx !== undefined && fz !== undefined && fy !== undefined) return { x: fx, z: fz, dir: (fy * Math.PI) / 180 };
  let best = { x: 0, z: 0, dir: 0, score: -Infinity };
  for (let x = -600; x <= 600; x += 23) {
    for (let z = -600; z <= 600; z += 23) {
      const g0 = top(base, x, z);
      if (g0 < sea + 2) continue;
      for (let k = 0; k < 8; k++) {
        const dir = (k / 8) * Math.PI * 2;
        const ex = x + Math.sin(dir) * LEN;
        const ez = z + Math.cos(dir) * LEN;
        const rise = (top(base, ex, ez) - g0) / LEN;
        // Quer uma encosta que suba entre RISE_MIN e RISE_MAX m por m, sem buracos no meio.
        if (rise < RISE_MIN || rise > RISE_MAX) continue;
        let ok = true;
        for (let t = 5; t < LEN; t += 5) {
          const g = top(base, x + Math.sin(dir) * t, z + Math.cos(dir) * t);
          if (g < g0 - 1 || g < sea + 1) ok = false;
        }
        if (ok && rise > best.score) best = { x, z, dir, score: rise };
      }
    }
  }
  if (!Number.isFinite(best.score)) throw new Error('Nenhuma encosta encontrada');
  return best;
}

const { x: X, z: Z, dir } = findSlope();
const line = Array.from({ length: Math.round(LEN / 1.5) + 1 }, (_, i) => ({
  x: X + Math.sin(dir) * i * 1.5,
  z: Z + Math.cos(dir) * i * 1.5,
}));
const opts = { halfWidth: HALF, maxSlope: TRAIL_ROAD_SLOPE };
const prof = trailRoadProfile(base, line, opts);
const strokes = trailRoadStrokes(base, line, opts);
const level = { ...base, dug: [...(base.dug ?? []), ...strokes] } as LevelLayout;

// Direção do andar para cada giro: mede num passo sobre a pista.
function stepDir(yaw: number) {
  const s: MoveState = { x: X, y: top(level, X, Z), z: Z, vy: 0, grounded: true, yaw, pitch: 0 };
  for (let f = 0; f < 10; f++)
    applyInput(
      s,
      { seq: f, forward: 1, right: 0, jump: false, sprint: false, yaw, pitch: 0, dt: 1 / 60 },
      1 / 60,
      level,
    );
  return Math.atan2(s.x - X, s.z - Z);
}
const yawOffset = stepDir(0); // direção (atan2 dx,dz) andada com giro 0

function walk(lv: LevelLayout, frames: number) {
  const s: MoveState = { x: X, y: top(lv, X, Z), z: Z, vy: 0, grounded: true, yaw: 0, pitch: 0 };
  let bad = 0;
  let next = 1;
  for (let f = 0; f < frames && next < line.length; f++) {
    while (next < line.length - 1 && Math.hypot(line[next].x - s.x, line[next].z - s.z) < 1.5) next++;
    const want = Math.atan2(line[next].x - s.x, line[next].z - s.z);
    const yaw = want - yawOffset;
    const input: PlayerInput = { seq: f, forward: 1, right: 0, jump: false, sprint: false, yaw, pitch: 0, dt: 1 / 60 };
    applyInput(s, input, 1 / 60, lv);
    if (pointSolid(lv, s.x, s.y + 0.9, s.z) || pointSolid(lv, s.x, s.y + PLAYER_HEIGHT - 0.1, s.z)) bad++;
  }
  const end = line[line.length - 1];
  return { x: s.x, y: s.y, z: s.z, bad, left: Math.hypot(end.x - s.x, end.z - s.z) };
}

let maxRoad = 0;
for (let i = 1; i < prof.road.length; i++)
  maxRoad = Math.max(maxRoad, Math.abs(prof.road[i] - prof.road[i - 1]) / (prof.pts[i].s - prof.pts[i - 1].s));
// Inclinação de verdade da pista esculpida, no meio dela.
let maxCarved = 0;
let roofs = 0;
/** Maior desnível (m) entre a beira e o centro da pista. */
let tilt = 0;
/** Chão da pista esculpida: topo de rocha mais alto até 1,5 m acima do perfil. */
const floor = (x: number, z: number, y: number) => {
  const s = solidSpans(level, x, z).filter((sp) => sp.hi <= y + 1.5);
  return s.length ? s[s.length - 1].hi : -1e4;
};
for (let i = 1; i < prof.pts.length; i++) {
  const a = prof.pts[i - 1];
  const b = prof.pts[i];
  maxCarved = Math.max(
    maxCarved,
    Math.abs(floor(b.x, b.z, prof.road[i]) - floor(a.x, a.z, prof.road[i - 1])) / (b.s - a.s),
  );
  // De lado a lado: chão a 90% da meia largura, dos dois lados, contra o centro (fora das pontas).
  if (i > 2 && i < prof.pts.length - 3) {
    const t = Math.atan2(b.x - a.x, b.z - a.z);
    const c = floor(b.x, b.z, prof.road[i]);
    for (const k of [-0.9, 0.9]) {
      const g = floor(b.x + Math.cos(t) * HALF * k, b.z - Math.sin(t) * HALF * k, prof.road[i]);
      tilt = Math.max(tilt, Math.abs(g - c));
    }
  }
  // Sem teto: nada de rocha até 3 m acima da pista.
  if (pointSolid(level, b.x, floor(b.x, b.z, prof.road[i]) + 2.5, b.z)) roofs++;
}
const before = walk(base, 60 * 40);
const after = walk(level, 60 * 40);
const y0 = top(level, X, Z);
console.log(
  `encosta em (${X}, ${Z}) rumo ${((dir * 180) / Math.PI).toFixed(0)}°, ${LEN} m; morro sobe ${(prof.ground[prof.ground.length - 1] - prof.ground[0]).toFixed(1)} m`,
);
console.log(
  `${strokes.length} pinceladas; perfil: subida máx ${(maxRoad * 100).toFixed(0)}% (limite ${TRAIL_ROAD_SLOPE * 100}%), pista esculpida ${(maxCarved * 100).toFixed(0)}% (andável até ${(MAX_WALK_SLOPE * 100).toFixed(0)}%)`,
);
console.log(
  `sem estrada: parou a ${before.left.toFixed(1)} m do fim, subiu ${(before.y - top(base, X, Z)).toFixed(1)} m`,
);
console.log(
  `com estrada: parou a ${after.left.toFixed(1)} m do fim, subiu ${(after.y - y0).toFixed(1)} m (pista sobe ${(prof.road[prof.road.length - 1] - prof.road[0]).toFixed(1)} m), quadros dentro da rocha: ${after.bad}, pontos com teto: ${roofs}, desnível de lado a lado: ${tilt.toFixed(2)} m`,
);
const ok = after.left < 2.5 && after.bad === 0 && maxCarved < MAX_WALK_SLOPE && roofs === 0 && tilt < 0.3;
console.log(ok ? 'OK: a estrada se sobe andando' : 'FALHA');
process.exit(ok ? 0 : 1);
