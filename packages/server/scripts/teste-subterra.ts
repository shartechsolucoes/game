// Teste da Subterra (Camada 2) com a física de verdade (applyInput, a mesma do servidor e do cliente): nasce de pé na
// origem, e um boneco vai da chegada até o meio de cada salão e volta, seguindo um caminho achado na grade de 1 m.
// Confere que ele chega, que nunca fica dentro da rocha, que nada vira NaN e quanto custa cada applyInput.
// Rode com: npx tsx scripts/teste-subterra.ts [--salao nome]
import {
  applyInput,
  buildLayout,
  ceilingHeight,
  fallDamage,
  groundHeight,
  pointSolid,
  SUBTERRA,
  SUBTERRA_LAYER,
  type LevelLayout,
  type MoveState,
} from '@ambar/shared';

const level: LevelLayout = buildLayout(SUBTERRA_LAYER);
const hm = level.heightmap!;
// --ilha: os mesmos caminhos, com a física da ilha e a Subterra embaixo dela.
const island = process.argv.includes('--ilha') ? buildLayout(1, { deferRelief: true }) : undefined;
const off = island?.under ?? { x: 0, y: 0, z: 0 };
const solidAt = (x: number, y: number, z: number) => pointSolid(island ?? level, x + off.x, y + off.y, z + off.z);
const N = hm.cols;
const DT = 1 / 60;
const only = process.argv.includes('--salao') ? process.argv[process.argv.indexOf('--salao') + 1] : undefined;

let fails = 0;
let calls = 0;
let spent = 0;
function check(name: string, ok: boolean, detail: string) {
  if (!ok) fails++;
  console.log(`${ok ? 'OK   ' : 'FALHA'} ${name} (${detail})`);
}

// ---------------------------------------------------------------------------------------------------------------
// Nascimento

const g0 = groundHeight(level, 0, 0);
const c0 = ceilingHeight(level, 0, 0);
check(
  'nascimento com chão e teto',
  Number.isFinite(g0) && c0 - g0 > 5,
  `chão ${g0.toFixed(2)} m, teto ${c0.toFixed(2)} m`,
);
check('rocha acima do teto do salão', solidAt(0, c0 + 1, 0), `y ${(c0 + 1).toFixed(1)}`);
if (!island) check('borda do mapa é rocha', solidAt(298, 0, 0) && solidAt(298, 20, 0), 'x = 298');
{
  const s: MoveState = { x: 0, y: g0 + 0.5, z: 0, vy: 0, grounded: false, yaw: 0, pitch: 0 };
  for (let f = 0; f < 120; f++) step(s, 0, 0, false);
  check('cai e fica de pé no salão da chegada', s.grounded && Math.abs(s.y - g0) < 0.1, `y ${s.y.toFixed(2)}`);
}

// ---------------------------------------------------------------------------------------------------------------
// Caminhos: Dijkstra na grade de 1 m, longe das paredes (custo maior com pouca altura livre). Sobe no máximo 0,6 m por
// metro; descer é livre (a queda vale, como o abismo).

const floor = new Float32Array(N * N);
const room = new Float32Array(N * N);
for (let j = 0; j < N; j++)
  for (let i = 0; i < N; i++) {
    const x = hm.minX + i * hm.cell;
    const z = hm.minZ + j * hm.cell;
    floor[j * N + i] = groundHeight(level, x, z);
    room[j * N + i] = ceilingHeight(level, x, z) - floor[j * N + i];
  }
const inLava = (x: number, z: number) => level.lavaPools.some((p) => Math.hypot(p.x - x, p.z - z) < p.radius + 1.5);
const walkable = new Uint8Array(N * N);
for (let k = 0; k < N * N; k++) {
  const x = hm.minX + (k % N) * hm.cell;
  const z = hm.minZ + Math.floor(k / N) * hm.cell;
  // A célula e as quatro vizinhas com folga para o corpo inteiro.
  let ok = room[k] >= 2.6 && !inLava(x, z);
  for (const d of [1, -1, N, -N]) if (ok && !(room[k + d] >= 2.3)) ok = false;
  walkable[k] = ok ? 1 : 0;
}
const idx = (x: number, z: number) => Math.round((z - hm.minZ) / hm.cell) * N + Math.round((x - hm.minX) / hm.cell);

function path(from: number, to: number): number[] | null {
  const dist = new Float32Array(N * N).fill(Infinity);
  const prev = new Int32Array(N * N).fill(-1);
  const heap: number[] = [];
  const push = (k: number) => {
    heap.push(k);
    let i = heap.length - 1;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (dist[heap[p]] <= dist[heap[i]]) break;
      [heap[p], heap[i]] = [heap[i], heap[p]];
      i = p;
    }
  };
  const pop = () => {
    const top = heap[0];
    const last = heap.pop()!;
    if (heap.length) {
      heap[0] = last;
      let i = 0;
      for (;;) {
        const l = 2 * i + 1;
        const r = l + 1;
        let m = i;
        if (l < heap.length && dist[heap[l]] < dist[heap[m]]) m = l;
        if (r < heap.length && dist[heap[r]] < dist[heap[m]]) m = r;
        if (m === i) break;
        [heap[m], heap[i]] = [heap[i], heap[m]];
        i = m;
      }
    }
    return top;
  };
  dist[from] = 0;
  push(from);
  const done = new Uint8Array(N * N);
  while (heap.length) {
    const a = pop();
    if (done[a]) continue;
    done[a] = 1;
    if (a === to) break;
    const ai = a % N;
    for (const d of [1, -1, N, -N, N + 1, N - 1, -N + 1, -N - 1]) {
      const b = a + d;
      const bi = b % N;
      if (b < 0 || b >= N * N || !walkable[b] || Math.abs(bi - ai) > 1) continue;
      if (floor[b] - floor[a] > 0.6) continue;
      // Diagonal só se as duas laterais também passam (não corta quina de parede).
      if (Math.abs(d) !== 1 && Math.abs(d) !== N && !(walkable[a + (bi - ai)] && walkable[a + (d - (bi - ai))]))
        continue;
      const len = Math.abs(d) === 1 || Math.abs(d) === N ? 1 : Math.SQRT2;
      const cost = len * (1 + (room[b] < 4 ? 2 : 0) + (room[b] < 3 ? 6 : 0));
      if (dist[a] + cost < dist[b]) {
        dist[b] = dist[a] + cost;
        prev[b] = a;
        push(b);
      }
    }
  }
  if (!done[to]) return null;
  const out: number[] = [];
  for (let k = to; k !== -1; k = prev[k]) out.push(k);
  return out.reverse();
}

// ---------------------------------------------------------------------------------------------------------------
// Boneco: mira um ponto 3 m à frente no caminho e corre; parado mais de 1 s, pula.

function step(s: MoveState, yaw: number, forward: number, jump: boolean) {
  const t = performance.now();
  s.x += off.x;
  s.y += off.y;
  s.z += off.z;
  applyInput(s, { seq: calls, forward, right: 0, jump, sprint: true, yaw, pitch: 0, dt: DT }, DT, island ?? level);
  s.x -= off.x;
  s.y -= off.y;
  s.z -= off.z;
  spent += performance.now() - t;
  calls++;
}

function follow(s: MoveState, route: number[], label: string): boolean {
  const pts = route.map((k) => ({ x: hm.minX + (k % N) * hm.cell, z: hm.minZ + Math.floor(k / N) * hm.cell }));
  let at = 0;
  let best = 0;
  let still = 0;
  let worstFall = 0;
  let insideRock = 0;
  const maxFrames = Math.ceil((pts.length / 4 + 30) / DT);
  for (let f = 0; f < maxFrames; f++) {
    // Ponto do caminho mais perto, procurando só um pouco adiante (o caminho pode passar perto de si mesmo).
    for (let k = at; k < Math.min(pts.length, at + 12); k++)
      if (Math.hypot(pts[k].x - s.x, pts[k].z - s.z) < Math.hypot(pts[at].x - s.x, pts[at].z - s.z)) at = k;
    if (at >= pts.length - 2 && Math.hypot(pts[pts.length - 1].x - s.x, pts[pts.length - 1].z - s.z) < 1.5) {
      const ok = insideRock === 0 && Number.isFinite(s.x + s.y + s.z);
      check(
        label,
        ok,
        `${(f * DT).toFixed(0)} s, ${pts.length} m de caminho${worstFall ? `, maior queda tira ${(worstFall * 100).toFixed(0)}% da vida` : ''}${insideRock ? `, ${insideRock} quadros dentro da rocha` : ''}`,
      );
      return ok;
    }
    if (at > best) {
      best = at;
      still = 0;
    } else still++;
    if (still > 15 / DT) break;
    const tgt = pts[Math.min(pts.length - 1, at + 3)];
    const yaw = Math.atan2(tgt.x - s.x, tgt.z - s.z);
    step(s, yaw, 1, still > 60 && still % 40 === 0);
    if (!Number.isFinite(s.x + s.y + s.z + s.vy)) break;
    if (s.landed) worstFall = Math.max(worstFall, fallDamage(s.landed));
    if (solidAt(s.x, s.y + 0.9, s.z)) insideRock++;
  }
  check(
    label,
    false,
    `parou em (${s.x.toFixed(1)}, ${s.y.toFixed(1)}, ${s.z.toFixed(1)}), ${best}/${pts.length} do caminho`,
  );
  return false;
}

const start = idx(0, 0);
for (const hall of SUBTERRA.saloes.slice(1)) {
  if (only && !hall.nome.includes(only)) continue;
  // Meio do salão, ou o ponto andável mais perto dele (pode haver coluna ou lava no meio).
  let goal = -1;
  for (let r = 0; r < 12 && goal < 0; r++)
    for (let dz = -r; dz <= r && goal < 0; dz++)
      for (let dx = -r; dx <= r && goal < 0; dx++) {
        const k = idx(hall.x + dx, hall.z + dz);
        if (walkable[k]) goal = k;
      }
  const there = goal >= 0 ? path(start, goal) : null;
  const back = goal >= 0 ? path(goal, start) : null;
  if (!there || !back) {
    check(`caminho até ${hall.nome}`, false, 'a grade não acha caminho');
    continue;
  }
  const s: MoveState = { x: 0, y: g0, z: 0, vy: 0, grounded: true, yaw: 0, pitch: 0 };
  if (follow(s, there, `vai até ${hall.nome}`)) follow(s, back, `volta de ${hall.nome}`);
}

// Abismo: pula da beira do salão para o fundo do poço (o ponto andável mais baixo do salão), a queda não mata, e de lá
// sai andando pelo túnel do fundo até a chegada.
const abyss = SUBTERRA.saloes.find((h) => h.nome === 'Salão do Abismo');
if (abyss && (!only || abyss.nome.includes(only))) {
  let pit = -1;
  for (let dz = -abyss.r * 1.3; dz <= abyss.r * 1.3; dz++)
    for (let dx = -abyss.r * 1.3; dx <= abyss.r * 1.3; dx++) {
      const k = idx(abyss.x + dx, abyss.z + dz);
      if (walkable[k] && Math.hypot(dx, dz) < abyss.r * 1.3 && (pit < 0 || floor[k] < floor[pit])) pit = k;
    }
  const px = hm.minX + (pit % N) * hm.cell;
  const pz = hm.minZ + Math.floor(pit / N) * hm.cell;
  const s: MoveState = { x: px, y: abyss.chao, z: pz, vy: 0, grounded: false, yaw: 0, pitch: 0 };
  let hurt = 0;
  for (let f = 0; f < 240 && !s.grounded; f++) {
    step(s, 0, 0, false);
    if (s.landed) hurt = fallDamage(s.landed);
  }
  check(
    'queda no abismo machuca sem matar',
    s.grounded && hurt > 0.2 && hurt < 1,
    `${(abyss.chao - s.y).toFixed(1)} m, tira ${(hurt * 100).toFixed(0)}% da vida`,
  );
  const out = path(pit, start);
  if (!out) check('sai do fundo do abismo', false, 'a grade não acha caminho');
  else follow(s, out, 'sai do fundo do abismo andando até a chegada');
}

console.log(`applyInput: ${calls} chamadas, ${((spent / calls) * 1000).toFixed(0)} µs em média`);
console.log(fails ? `${fails} FALHA(S)` : 'Tudo OK.');
process.exit(fails ? 1 : 0);
