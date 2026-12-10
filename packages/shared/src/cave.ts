// Caverna da Camada 1: uma rampa que desce da boca no relevo até uma sala de módulos de túnel (piso e teto
// próprios, ver tunnelAt em terrain.ts). A rampa é esculpida no mapa de alturas, então a física e o visual
// seguem o mesmo chão. Tudo sai do mapa de alturas do GLB e de constantes, igual no servidor e no cliente.
import { TUNNEL_LENGTH } from './constants.ts';
import type { DugEdit, LevelLayout, TrailPoint, TunnelModule } from './level.ts';
import { SUBTERRA_ORIGIN } from './subterra.ts';
import { trailRoadStrokes } from './trailRoad.ts';

/** Boca da caverna, em metros a partir do nascimento (escolhida no mapa: a boca escura da textura). */
export const CAVE_MOUTH = { x: 372, z: -199.5 }; // 1,5x a posição antiga (248, -133): o mapa cresceu 1,5x
/** Comprimento da rampa, da boca até a sala (m). */
const RAMP_LENGTH = 12;
/** Quanto a rampa desce, da superfície até o piso da sala (m). */
const RAMP_DROP = 6;
/** Meia-largura da rampa (m): a faixa que o GLB é cortado e o chão é esculpido. */
export const CAVE_RAMP_HALF_WIDTH = 1.1;
/** Sala: colunas (perpendicular à rampa) e linhas (na direção da rampa) de módulos de túnel. */
const ROOM_COLS = 3;
const ROOM_ROWS = 4;
/** Largura de um módulo, para os módulos se encostarem (a meia-largura do túnel é 0,85 m). */
const TILE_WIDTH = 1.7;

/** Raio (m) de cada corte da sala da caverna: chão plano de ~3,8 m de raio e teto 5,2 m acima dele no meio. */
const ROOM_CUT_RADIUS = 4;
/** Centros dos cortes da sala, em metros além do fim da rampa: o primeiro encosta na rampa, o último é o fundo. */
const ROOM_CUTS_ALONG = [3.5, 7];
/** Centros (m a partir da boca) das pinceladas que alisam a rampa; a última termina pouco depois do fim dela. */
const RAMP_STROKES_ALONG = [3, 6.5, 10];
/** Meia largura (m) da rampa alisada e altura (m) livre acima do piso no meio dela. */
const RAMP_STROKE_RADIUS = 2;
const RAMP_STROKE_HEIGHT = 4;
/** Fração do raio entre o centro do corte e o chão dele (DIG_FLOOR em terrain.ts). */
const CUT_FLOOR = 0.3;

/**
 * Sala da caverna no fim da rampa, debaixo do morro: cortes de rocha (os mesmos da ferramenta Remover do editor, com
 * chão reto) no nível do fim da rampa. Entram como cortes fixos (LevelLayout.fixedDug), antes das edições.
 * Substitui a sala antiga de módulos de túnel, em que a física de hoje não entrava (parede na boca da sala).
 */
export function caveRoomDug(cave: CaveLayout): DugEdit[] {
  const ux = Math.sin(cave.yaw);
  const uz = Math.cos(cave.yaw);
  const slope = cave.drop / cave.length;
  // Rampa alisada e alargada: a do mapa de alturas tem só 2,2 m e termina em dentes de 0,75 m (a grade), que
  // prendiam quem subia da sala. Aplainar inclinado (kind 'ramp', o da estrada), subindo em direção à boca.
  const ramp: DugEdit[] = RAMP_STROKES_ALONG.map((a) => ({
    x: cave.x + ux * a,
    z: cave.z + uz * a,
    y: cave.floor + cave.drop - slope * a,
    radius: RAMP_STROKE_RADIUS,
    kind: 'ramp',
    yaw: cave.yaw + Math.PI,
    delta: slope,
    height: RAMP_STROKE_HEIGHT,
  }));
  const room = ROOM_CUTS_ALONG.map((a) => ({
    x: cave.x + ux * (cave.length + a),
    z: cave.z + uz * (cave.length + a),
    y: cave.floor + CUT_FLOOR * ROOM_CUT_RADIUS,
    radius: ROOM_CUT_RADIUS,
  }));
  return [...ramp, ...room];
}

/**
 * Caminho do vale até a boca da caverna, em metros a partir da boca (x para leste, z para o norte). A boca fica numa
 * encosta virada para leste, íngreme demais para subir direto do vale: o caminho sai da boca, desce rente à encosta
 * para o sul (as curvas de nível correm de norte a sul) e termina no campo plano ao pé do morro.
 */
const ACCESS_ROUTE: [number, number][] = [
  [0, 0],
  [1.5, -3.7],
  [2.5, -12],
  [3, -25],
  [3, -40],
  [3, -50],
  [4, -58],
  [5, -66],
];
/** Meia largura (m) e subida máxima (m por m) do caminho da caverna. */
const ACCESS_HALF_WIDTH = 1.6;
const ACCESS_SLOPE = 0.5;

let accessCache: DugEdit[] | undefined;

/**
 * Caminho de acesso à caverna: as mesmas pinceladas da estrada do editor (trailRoadStrokes), presas ao chão nas duas
 * pontas. `level` é a Camada 1 sem as edições do editor (o caminho não muda quando alguém edita perto). Calculado uma
 * vez: o relevo ali (30–60 m) não depende da conta da água, então servidor e cliente chegam às mesmas pinceladas.
 */
export function caveAccessDug(level: LevelLayout, cave: CaveLayout): DugEdit[] {
  accessCache ??= trailRoadStrokes(
    level,
    ACCESS_ROUTE.map(([x, z]) => ({ x: cave.x + x, z: cave.z + z })),
    { halfWidth: ACCESS_HALF_WIDTH, maxSlope: ACCESS_SLOPE, anchorEnd: true },
  );
  return accessCache;
}

/** Descida em espiral da sala até a Subterra: centro (a partir da boca), raio, subida por metro e tamanho do vão. */
const DESCENT_CENTER = { x: -21, z: 29 };
const DESCENT_RADIUS = 13;
const DESCENT_SLOPE = 0.4;
/** A espiral termina numa galeria que já existe, cujo chão fica isto (m) abaixo da origem da Subterra. */
const DESCENT_END_FLOOR = 1.7;
const DESCENT_HALF_WIDTH = 2.6;
const DESCENT_HEIGHT = 4;
/** Distância (m) entre as pinceladas da descida e entre os pontos da rota. */
const DESCENT_STEP = 1.4;

/** Rota da descida (pontos no chão, de cima para baixo): fundo da sala → espiral → chão da Subterra. */
export function caveDescentRoute(cave: CaveLayout): { x: number; y: number; z: number }[] {
  const start = cavePortalSpot(cave);
  const cx = cave.x + DESCENT_CENTER.x;
  const cz = cave.z + DESCENT_CENTER.z;
  const flat: { x: number; z: number }[] = [{ x: start.x, z: start.z }];
  const a0 = Math.atan2(start.x - cx, start.z - cz);
  const drop = cave.floor - SUBTERRA_ORIGIN.y + DESCENT_END_FLOOR;
  const length = (drop - DESCENT_END_FLOOR) / DESCENT_SLOPE;
  let walked = 0;
  const go = (x: number, z: number) => {
    const p = flat[flat.length - 1];
    walked += Math.hypot(x - p.x, z - p.z);
    flat.push({ x, z });
  };
  // Da sala até o círculo em linha que encosta nele aos poucos, depois voltas até gastar a altura.
  const r0 = Math.hypot(start.x - cx, start.z - cz);
  for (let a = 0; walked < length; a += DESCENT_STEP / DESCENT_RADIUS) {
    const r = DESCENT_RADIUS + (r0 - DESCENT_RADIUS) * Math.max(0, 1 - a / 1.2);
    go(cx + Math.sin(a0 - a) * r, cz + Math.cos(a0 - a) * r);
  }
  let done = 0;
  return flat.map((p, n) => {
    if (n) done += Math.hypot(p.x - flat[n - 1].x, p.z - flat[n - 1].z);
    return { ...p, y: cave.floor - (drop * done) / walked };
  });
}

/** Marca das pinceladas da descida (o cliente as desenha com a rocha da Subterra). */
export const DESCENT_GROUP = 'descida';

/** Pinceladas (Aplainar inclinado, as da estrada) que abrem a descida na rocha. */
export function caveDescentDug(cave: CaveLayout): DugEdit[] {
  const route = caveDescentRoute(cave);
  return route.slice(1).map((p, n) => {
    const q = route[n];
    const run = Math.hypot(q.x - p.x, q.z - p.z) || 1;
    return {
      x: p.x,
      z: p.z,
      y: p.y,
      radius: DESCENT_HALF_WIDTH,
      kind: 'ramp',
      yaw: Math.atan2(q.x - p.x, q.z - p.z),
      delta: (q.y - p.y) / run,
      height: DESCENT_HEIGHT,
      group: DESCENT_GROUP,
    };
  });
}

/** Id da trilha de terra desenhada sobre o caminho da caverna (layout.trails). */
export const CAVE_ACCESS_TRAIL = 'caverna-acesso';
/** Distância (m) entre os pontos da trilha desenhada. */
const ACCESS_TRAIL_STEP = 1.5;

/** Pontos da trilha de terra que marca o caminho da caverna (só visual; a física é caveAccessDug). */
export function caveAccessTrail(cave: CaveLayout): TrailPoint[] {
  const out: TrailPoint[] = [];
  for (let i = 1; i < ACCESS_ROUTE.length; i++) {
    const [ax, az] = ACCESS_ROUTE[i - 1];
    const [bx, bz] = ACCESS_ROUTE[i];
    const n = Math.max(1, Math.round(Math.hypot(bx - ax, bz - az) / ACCESS_TRAIL_STEP));
    for (let k = i === 1 ? 0 : 1; k <= n; k++) {
      const t = k / n;
      out.push({
        x: cave.x + ax + (bx - ax) * t,
        z: cave.z + az + (bz - az) * t,
        radius: ACCESS_HALF_WIDTH * 0.8,
        kind: CAVE_ACCESS_TRAIL,
      });
    }
  }
  return out;
}

/**
 * Portal da caverna para a Subterra: no fundo da sala (centro do último corte), virado para a rampa. Quem chega da
 * Subterra nasce na frente dele, na sala, olhando para a saída. `y` é o chão da sala (o relevo ali é o topo do morro).
 */
export function cavePortalSpot(cave: CaveLayout): { x: number; z: number; yaw: number; y: number } {
  const along = cave.length + ROOM_CUTS_ALONG[ROOM_CUTS_ALONG.length - 1];
  return {
    x: cave.x + Math.sin(cave.yaw) * along,
    z: cave.z + Math.cos(cave.yaw) * along,
    yaw: cave.yaw + Math.PI,
    y: cave.floor,
  };
}

/** Layout da caverna que o cliente também usa para cortar e desenhar a rampa. */
export interface CaveLayout {
  /** Boca (início da rampa), em metros relativos ao nascimento. */
  x: number;
  z: number;
  /** Direção da rampa: eixo do comprimento (sin yaw, cos yaw) e do lado (cos yaw, -sin yaw). */
  yaw: number;
  length: number;
  halfWidth: number;
  drop: number;
  /** Altura (m) do chão no fim da rampa (e da sala). */
  floor: number;
}

export interface CaveGrid {
  minX: number;
  minZ: number;
  cell: number;
  cols: number;
  rows: number;
  /** Alturas em cm, relativas ao nascimento, como no JSON do bake. */
  data: number[];
}

/** Altura (m) do mapa de alturas em (x,z), por interpolação bilinear. */
function sampleGrid(g: CaveGrid, x: number, z: number): number {
  const fx = Math.min(g.cols - 1, Math.max(0, (x - g.minX) / g.cell));
  const fz = Math.min(g.rows - 1, Math.max(0, (z - g.minZ) / g.cell));
  const i = Math.min(g.cols - 2, Math.floor(fx));
  const j = Math.min(g.rows - 2, Math.floor(fz));
  const tx = fx - i;
  const tz = fz - j;
  const at = (ii: number, jj: number) => g.data[jj * g.cols + ii] / 100;
  return (at(i, j) * (1 - tx) + at(i + 1, j) * tx) * (1 - tz) + (at(i, j + 1) * (1 - tx) + at(i + 1, j + 1) * tx) * tz;
}

/**
 * Monta a caverna: escolhe a direção da rampa (para o lado onde o terreno sobe, ou seja, para dentro do morro),
 * põe a sala no fim da rampa, e rebaixa o mapa de alturas ao longo da rampa. Rebaixar nunca sobe o chão.
 */
export function buildCave(g: CaveGrid): { cave: CaveLayout; tiles: TunnelModule[]; data: number[] } {
  const mx = CAVE_MOUTH.x;
  const mz = CAVE_MOUTH.z;
  const top = sampleGrid(g, mx, mz);

  // Direção: a que mais sobe nos primeiros 6 m (a sala fica no morro, sob o teto de rocha).
  let best = { ang: 0, rise: -Infinity };
  for (let k = 0; k < 16; k++) {
    const ang = (k / 16) * Math.PI * 2;
    const rise = sampleGrid(g, mx + Math.sin(ang) * 6, mz + Math.cos(ang) * 6) - top;
    if (rise > best.rise) best = { ang, rise };
  }
  const ux = Math.sin(best.ang);
  const uz = Math.cos(best.ang);
  const yaw = best.ang; // tunnelLocal: lz = dx·sin(yaw) + dz·cos(yaw) → o comprimento segue (sin, cos)
  const vx = Math.cos(yaw);
  const vz = -Math.sin(yaw);
  const floor = top - RAMP_DROP;

  // Sala: módulos de túnel a partir da ponta da rampa, de modo que o primeiro começa onde a rampa termina.
  const tiles: TunnelModule[] = [];
  const ex = mx + ux * RAMP_LENGTH;
  const ez = mz + uz * RAMP_LENGTH;
  for (let i = 0; i < ROOM_ROWS; i++) {
    for (let j = -(ROOM_COLS - 1) / 2; j <= (ROOM_COLS - 1) / 2; j++) {
      const along = 1 + i * TUNNEL_LENGTH;
      const across = j * TILE_WIDTH;
      tiles.push({
        x: ex + ux * along + vx * across,
        z: ez + uz * along + vz * across,
        y: floor,
        yaw,
      });
    }
  }

  // Rebaixa o mapa ao longo da rampa: na boca, o chão da superfície; na sala, o piso. Só baixa, nunca sobe.
  const data = g.data.slice();
  const reach = RAMP_LENGTH + 2;
  const i0 = Math.max(0, Math.floor((mx - reach - g.minX) / g.cell));
  const i1 = Math.min(g.cols - 1, Math.ceil((mx + reach - g.minX) / g.cell));
  const j0 = Math.max(0, Math.floor((mz - reach - g.minZ) / g.cell));
  const j1 = Math.min(g.rows - 1, Math.ceil((mz + reach - g.minZ) / g.cell));
  for (let j = j0; j <= j1; j++) {
    for (let i = i0; i <= i1; i++) {
      const px = g.minX + i * g.cell - mx;
      const pz = g.minZ + j * g.cell - mz;
      const along = px * ux + pz * uz;
      const across = px * vx + pz * vz;
      if (along < -1 || along > RAMP_LENGTH || Math.abs(across) > CAVE_RAMP_HALF_WIDTH) continue;
      const t = Math.min(1, Math.max(0, along / RAMP_LENGTH));
      const target = (top + (floor - top) * t) * 100;
      const k = j * g.cols + i;
      if (target < data[k]) data[k] = Math.round(target);
    }
  }

  return {
    cave: { x: mx, z: mz, yaw, length: RAMP_LENGTH, halfWidth: CAVE_RAMP_HALF_WIDTH, drop: RAMP_DROP, floor },
    tiles,
    data,
  };
}
