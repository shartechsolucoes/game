// Gera uma ilha em camadas (Camada 1) como pinceladas de volume do editor, no mesmo material do mapa: praia baixa,
// três patamares de rocha com topo gramado, escadas de pedra entre eles, laguinho na praia, árvores e torre no topo.
// Não grava nada: escreve um JSON com `dug` (pinceladas) e `props` (modelos) para aplicar pelo editor (lote em
// /dev/layer-item) e confere andando com a física de verdade, da praia ao topo.
//
//   npx tsx scripts/gerar-ilha-camadas.ts --x -235 --z -600 [--yaw 0] [--mapa arquivo.json] [--saida ilha.json]
//
// --mapa: o layer_custom atual (GET /api/layer1-custom), para a ilha ser montada e testada por cima do que existe.
// --yaw: para onde ficam as escadas (rad; 0 = +z).
import { readFileSync, writeFileSync } from 'node:fs';
import {
  applyInput,
  buildLayout,
  editShapes,
  editSpans,
  groundHeight,
  LAYER1_TERRAIN,
  setLayerCustom,
  solidSpans,
  STEP_HEIGHT,
  type DugEdit,
  type LevelLayout,
  type MoveState,
  type PlayerInput,
} from '@ambar/shared';

const args = new Map<string, string>();
for (let i = 2; i < process.argv.length; i += 2) args.set(process.argv[i].replace(/^--/, ''), process.argv[i + 1]);
const CX = Number(args.get('x') ?? -235);
const CZ = Number(args.get('z') ?? -600);
const FACE = Number(args.get('yaw') ?? 0);
const OUT = args.get('saida') ?? 'ilha-camadas.json';
const SEA = (LAYER1_TERRAIN as { seaLevel: number }).seaLevel;

/** Altura de cada patamar acima do mar (m) e raio aproximado dele (m). */
const TIERS = [
  { top: 5, radius: 12, lobe: 8 },
  { top: 10, radius: 7.5, lobe: 6 },
  { top: 15, radius: 4.2, lobe: 4.5 },
];
/** Degrau das escadas: altura (menor que STEP_HEIGHT) e avanço (m). */
const RISE = 0.45;
const RUN = 0.8;
/** Raio de cada degrau (largura da escada ~ 2 × 0,95 × isso). */
const STEP_RADIUS = 1.3;

const r2 = (v: number) => Math.round(v * 100) / 100;
let seed = 11;
const rand = () => {
  seed = (seed * 1664525 + 1013904223) >>> 0;
  return seed / 4294967296;
};
const dir = (a: number) => ({ x: Math.sin(a), z: Math.cos(a) });

const custom = args.get('mapa') ? JSON.parse(readFileSync(args.get('mapa')!, 'utf8')) : {};
setLayerCustom(1, custom);
const base = buildLayout(1) as LevelLayout;
const seabed = groundHeight(base, CX, CZ);
if (seabed > SEA - 1)
  console.warn(`Aviso: o chão no centro está a ${(seabed - SEA).toFixed(1)} m do mar (a ideia é mar).`);

const dug: DugEdit[] = [];
const add = (x: number, z: number, y: number, radius: number, extra: Partial<DugEdit> = {}) =>
  dug.push({ x: r2(x), z: r2(z), y: r2(y), radius: r2(radius), kind: 'add', ...extra });

// Praia: uma lente baixa e larga (Elevar sem topo reto) que desce suave até o mar, e um miolo que enche até o fundo.
const BEACH_R = 30;
const BEACH_HALF = 5.1;
dug.push({ x: CX, z: CZ, y: r2(SEA - 4.1), radius: BEACH_R, kind: 'raise', height: BEACH_HALF });
add(CX, CZ, SEA - 6, 14);
// O contorno irregular das pinceladas tem ruído fino: numa lente de 30 m ele vira calombos de ~1 m na praia. Anéis
// de Alisar com o plano inclinado para o mar deixam a praia lisa, descendo BEACH_SLOPE por metro até dentro d'água.
const BEACH_SLOPE = 0.12;
const BEACH_TOP = 1.2; // altura (acima do mar) da praia no pé do primeiro patamar
const beachAt = (d: number) => SEA + BEACH_TOP - BEACH_SLOPE * Math.max(0, d - TIERS[0].radius);
for (const [ringD, ringR] of [
  [TIERS[0].radius + 2, 4.5],
  [TIERS[0].radius + 7, 5],
  [TIERS[0].radius + 13, 5.5],
] as const) {
  const n = Math.ceil((2 * Math.PI * ringD) / (ringR * 0.8));
  for (let k = 0; k < n; k++) {
    const a = (k / n) * Math.PI * 2;
    const x = CX + Math.sin(a) * ringD;
    const z = CZ + Math.cos(a) * ringD;
    // O plano sobe na direção do centro da ilha (yaw aponta para dentro).
    dug.push({
      x: r2(x),
      z: r2(z),
      y: r2(beachAt(ringD)),
      radius: ringR,
      kind: 'smooth',
      yaw: Math.round(Math.atan2(CX - x, CZ - z) * 1000) / 1000,
      delta: BEACH_SLOPE,
    });
  }
}

// Patamares: cada um é um anel de bolas (contorno irregular) empilhadas até o patamar de baixo, para a parede sair reta.
// O miolo de cada patamar recua para o lado oposto às escadas, deixando um terraço na frente.
const tierCenters: { x: number; z: number }[] = [];
TIERS.forEach((t, i) => {
  const back = dir(FACE + Math.PI);
  const shift = i * 0.6;
  const cx = CX + back.x * shift;
  const cz = CZ + back.z * shift;
  tierCenters.push({ x: cx, z: cz });
  const below = i === 0 ? BEACH_TOP - 1 : TIERS[i - 1].top;
  const lobes = i === 2 ? 1 : 5;
  for (let k = 0; k < lobes; k++) {
    const a = (k / lobes) * Math.PI * 2 + rand() * 0.6;
    const d = lobes === 1 ? 0 : t.radius - t.lobe * 0.85;
    const lx = cx + Math.sin(a) * d;
    const lz = cz + Math.cos(a) * d;
    const r = t.lobe * (0.9 + rand() * 0.2);
    for (let y = SEA + t.top - 0.3 * r; y > SEA + below - 0.6 * r; y -= 0.5 * r) add(lx, lz, y, r);
  }
  if (lobes > 1) add(cx, cz, SEA + t.top - 0.3 * t.lobe, t.lobe); // miolo cheio
});

// Topo da rocha (só as pinceladas até aqui) em (x,z), para achar a parede de cada patamar.
const shapesNow = () => editShapes({ dug });
function topAt(shapes: ReturnType<typeof editShapes>, x: number, z: number): number {
  const sp = editSpans(shapes, x, z, groundHeight(base, x, z));
  return sp.length ? sp[sp.length - 1].hi : -1e4;
}
/** Distância do centro até onde o topo cai abaixo de `level` (a beira do patamar) na direção `a`. */
function edgeAlong(shapes: ReturnType<typeof editShapes>, cx: number, cz: number, a: number, level: number): number {
  const d0 = dir(a);
  for (let d = 0; d < 40; d += 0.25) if (topAt(shapes, cx + d0.x * d, cz + d0.z * d) < level - 0.3) return d;
  return 40;
}

// Escadas: de cada patamar para o de cima, contornando a parede (sobem de lado, como na referência). A primeira sai da
// praia na frente da ilha; as outras começam onde a de baixo terminou. Cada degrau tem um apoio maciço (Criar) até o
// chão de baixo e o piso acertado por Aplainar; os pisos são aplicados de cima para baixo, então cada degrau corta o
// excesso do de cima e a escada sai com espelhos de RISE.
/** Distância do centro até a parede do patamar na altura `level` (vindo de fora), na direção `a`. */
function wallAt(shapes: ReturnType<typeof editShapes>, cx: number, cz: number, a: number, level: number): number {
  const d0 = dir(a);
  for (let d = 30; d > 0; d -= 0.2) if (topAt(shapes, cx + d0.x * d, cz + d0.z * d) > level + 0.3) return d;
  return 0;
}
const walk: { x: number; z: number }[] = [];
const treads: DugEdit[] = [];
let startAngle = FACE;
const shapesTiers = shapesNow();
TIERS.forEach((t, i) => {
  const c = tierCenters[i];
  const lower = i === 0 ? null : TIERS[i - 1];
  let a = startAngle;
  // Chão de baixo no pé da escada (a praia é mais baixa perto da beira do que no meio).
  const foot = wallAt(shapesTiers, c.x, c.z, a, SEA + (lower ? lower.top : BEACH_TOP)) + STEP_RADIUS * 2.5;
  const footTop = topAt(shapesTiers, c.x + Math.sin(a) * foot, c.z + Math.cos(a) * foot);
  const floor = Math.max(SEA, Math.min(footTop, SEA + (lower ? lower.top : BEACH_TOP)));
  const steps = Math.ceil((SEA + t.top - floor) / RISE);
  const turn = 1; // sempre no mesmo sentido: as escadas sobem em espiral e uma não cruza a outra
  let last = { x: 0, z: 0 };
  const flight: DugEdit[] = [];
  for (let n = 1; n <= steps; n++) {
    const level = Math.min(SEA + t.top, floor + n * RISE);
    const wall = wallAt(shapesTiers, c.x, c.z, a, Math.min(level, SEA + t.top - 0.6));
    const rr = wall + STEP_RADIUS * 0.75;
    const p = { x: c.x + Math.sin(a) * rr, z: c.z + Math.cos(a) * rr };
    for (let y = level - 0.3 * STEP_RADIUS - 0.1; y > floor - STEP_RADIUS; y -= STEP_RADIUS * 0.9)
      add(p.x, p.z, y, STEP_RADIUS);
    flight.push({ x: r2(p.x), z: r2(p.z), y: r2(level), radius: STEP_RADIUS, kind: 'level' });
    walk.push(p);
    last = p;
    a += (turn * RUN) / rr;
  }
  treads.push(...flight.reverse());
  // O último degrau já está na altura do patamar: entra nele.
  const inward = Math.atan2(c.x - last.x, c.z - last.z);
  walk.push({ x: last.x + Math.sin(inward) * 1.3, z: last.z + Math.cos(inward) * 1.3 });
  // A próxima escada começa um pouco adiante, medida em volta do centro do patamar seguinte.
  const next = tierCenters[i + 1];
  if (next) startAngle = Math.atan2(last.x - next.x, last.z - next.z) + turn * 0.9;
});
dug.push(...treads);

// Laguinho redondo na praia, ao lado da primeira escada: fundo 1 m abaixo do mar (vira lago sozinho).
const pondA = FACE + 1.1;
const pondD = edgeAlong(shapesTiers, CX, CZ, pondA, SEA + TIERS[0].top) + 5;
const POND_R = 3.2;
dug.push({
  x: r2(CX + Math.sin(pondA) * pondD),
  z: r2(CZ + Math.cos(pondA) * pondD),
  y: r2(SEA - 1 + 0.3 * POND_R),
  radius: POND_R,
});

// Modelos: árvores nos terraços e na praia, torre no topo e uma menor no segundo patamar.
const level = { ...base, dug: [...(base.dug ?? []), ...dug] } as LevelLayout;
const finalShapes = editShapes(level);
const props: { x: number; z: number; kind: string; scale: number; yaw: number; y: number }[] = [];
const place = (x: number, z: number, kind: string, scale: number) => {
  const top = topAt(finalShapes, x, z);
  if (top < SEA + 0.4) return;
  // Longe da escada e de outra árvore.
  if (walk.some((w) => Math.hypot(w.x - x, w.z - z) < 2.6)) return;
  if (props.some((p) => Math.hypot(p.x - x, p.z - z) < 3)) return;
  props.push({
    x: r2(x),
    z: r2(z),
    kind,
    scale,
    yaw: r2(rand() * Math.PI * 2),
    y: r2(top - groundHeight(level, x, z)),
  });
};
const top3 = tierCenters[2];
place(top3.x, top3.z, 'g-torre', 1.5);
const t2 = tierCenters[1];
const towerA = FACE + Math.PI * 0.75;
const t2edge = edgeAlong(finalShapes, t2.x, t2.z, towerA, SEA + TIERS[1].top) - 2;
place(t2.x + Math.sin(towerA) * t2edge, t2.z + Math.cos(towerA) * t2edge, 'g-torre', 1);
const trees = ['g-cerejeira-bonsai', 'g-sempre-verde', 'g-arvore-retorcida', 'g-arbusto-redondo', 'g-arbusto-denso'];
for (let k = 0; k < 60 && props.length < 18; k++) {
  const a = rand() * Math.PI * 2;
  const d = 4 + rand() * 16;
  const kind = trees[Math.floor(rand() * trees.length)];
  const scale = kind.startsWith('g-arbusto') ? 1 + rand() * 0.5 : 0.6 + rand() * 0.35;
  place(CX + Math.sin(a) * d, CZ + Math.cos(a) * d, kind, r2(scale));
}

// Conferência: anda da praia até o topo pelos degraus, com a física do jogo.
function walkTo(s: MoveState, tx: number, tz: number, frames: number, seq: { n: number }): boolean {
  for (let f = 0; f < frames; f++) {
    const dx = tx - s.x;
    const dz = tz - s.z;
    if (Math.hypot(dx, dz) < 0.7) return true;
    const yaw = Math.atan2(dx, dz);
    const input: PlayerInput = {
      seq: seq.n++,
      forward: 1,
      right: 0,
      jump: false,
      sprint: false,
      yaw,
      pitch: 0,
      dt: 1 / 60,
    };
    applyInput(s, input, 1 / 60, level);
  }
  return false;
}
const first = walk[0];
const out0 = dir(Math.atan2(first.x - CX, first.z - CZ));
const sx = first.x + out0.x * 3;
const sz = first.z + out0.z * 3;
const startSpans = solidSpans(level, sx, sz);
const s: MoveState = {
  x: sx,
  z: sz,
  y: startSpans[startSpans.length - 1].hi,
  vy: 0,
  grounded: true,
  yaw: 0,
  pitch: 0,
};
const seq = { n: 0 };
let stuck = -1;
for (let i = 0; i < walk.length; i++) {
  if (!walkTo(s, walk[i].x, walk[i].z, 240, seq)) {
    stuck = i;
    break;
  }
}
const summit = SEA + TIERS[2].top;
console.log(
  `Ilha em (${CX}, ${CZ}): ${dug.length} pinceladas, ${props.length} modelos, fundo do mar ${(seabed - SEA).toFixed(1)} m.`,
);
console.log(
  stuck < 0
    ? `Subida OK: chegou a y=${s.y.toFixed(2)} (topo ${summit.toFixed(2)}).`
    : `Travou no ponto ${stuck}/${walk.length} em (${s.x.toFixed(1)}, ${s.y.toFixed(2)}, ${s.z.toFixed(1)}), alvo (${walk[stuck].x.toFixed(1)}, ${walk[stuck].z.toFixed(1)}).`,
);
console.log(`Degrau máximo ${RISE} m (limite ${STEP_HEIGHT} m).`);
writeFileSync(OUT, JSON.stringify({ center: { x: CX, z: CZ }, dug, props, walk }, null, 1));
console.log(`Gravado em ${OUT}.`);
if (stuck >= 0) process.exitCode = 1;
