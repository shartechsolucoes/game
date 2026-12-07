// Estrada da Trilha (Camada 1): a passada da ferramenta Trilha pode esculpir o relevo embaixo dela, como uma estrada de
// serra cortada na encosta. O perfil de altura ao longo da linha é suavizado e tem a subida limitada; cada ponto vira
// uma pincelada de volume `ramp` (Aplainar inclinado: corta o morro acima do plano e aterra abaixo dele, só onde já há
// rocha). De lado a lado a estrada fica plana; ao longo dela, sobe na inclinação do perfil.

import type { DugEdit, LevelLayout } from './level.ts';
import { ROAD_MAX_V, solidSpans } from './terrain.ts';

/** Opções da estrada: meia largura (m) e subida máxima (m por m). */
export interface TrailRoadOptions {
  halfWidth: number;
  maxSlope: number;
  /** A pista termina no chão do último ponto também (desce por igual entre as pontas, em vez de seguir o morro e
   * ficar alta no fim). Para obras fixas como o acesso da caverna; o editor não usa. */
  anchorEnd?: boolean;
}

/** Subida máxima padrão da estrada (m por m, ~24°): bem abaixo do que o jogador consegue subir. */
export const TRAIL_ROAD_SLOPE = 0.45;
/** Limites da subida escolhida no editor. */
export const TRAIL_ROAD_SLOPE_MIN = 0.1;
export const TRAIL_ROAD_SLOPE_MAX = 0.8;
/** Raio da pincelada sobre a meia largura: o contorno irregular encolhe até 18%, e a pista tem de ficar inteira. */
const ROAD_RADIUS_K = 1.4;
/** Janela (m) da média móvel do perfil: tira os calombos do chão sem perder a forma do morro. */
const ROAD_SMOOTH = 6;
/** Janela (m) da média que arredonda as quebras do perfil já limitado. */
const ROAD_KINK_SMOOTH = 5;
/** Folga (m) acima do morro no corte e abaixo da pista no aterro. */
const ROAD_CLEAR = 1.2;

/** Topo da rocha mais alto em (x,z) (a superfície do morro). */
function surfaceAt(level: LevelLayout, x: number, z: number): number {
  const spans = solidSpans(level, x, z);
  return spans.length ? spans[spans.length - 1].hi : -1e4;
}

/** Pontos da linha a cada `step` metros (as pontas entram sempre). */
function resample(points: { x: number; z: number }[], step: number): { x: number; z: number }[] {
  const out = [{ x: points[0].x, z: points[0].z }];
  let carry = 0;
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1];
    const b = points[i];
    const len = Math.hypot(b.x - a.x, b.z - a.z);
    if (len < 1e-6) continue;
    let t = step - carry;
    while (t <= len) {
      out.push({ x: a.x + ((b.x - a.x) * t) / len, z: a.z + ((b.z - a.z) * t) / len });
      t += step;
    }
    carry = len - (t - step);
  }
  const last = points[points.length - 1];
  const tail = out[out.length - 1];
  if (Math.hypot(last.x - tail.x, last.z - tail.z) > step * 0.3) out.push({ x: last.x, z: last.z });
  return out;
}

/** Perfil (altura da pista) e pontos da estrada, sem gravar nada. */
export function trailRoadProfile(
  level: LevelLayout,
  points: { x: number; z: number }[],
  opts: TrailRoadOptions,
): { pts: { x: number; z: number; s: number }[]; ground: number[]; road: number[] } {
  const r = opts.halfWidth * ROAD_RADIUS_K;
  const step = Math.max(0.5, Math.min(1.5, r * 0.45));
  const raw = resample(points, step);
  let s = 0;
  const pts = raw.map((p, i) => {
    if (i) s += Math.hypot(p.x - raw[i - 1].x, p.z - raw[i - 1].z);
    return { ...p, s };
  });
  const ground = pts.map((p) => surfaceAt(level, p.x, p.z));
  // Média móvel pela distância ao longo da linha.
  const average = (values: number[], window: number) =>
    pts.map((p) => {
      let sum = 0;
      let n = 0;
      for (let j = 0; j < pts.length; j++) {
        if (Math.abs(pts[j].s - p.s) > window / 2) continue;
        sum += values[j];
        n++;
      }
      return sum / n;
    });
  const smooth = average(ground, ROAD_SMOOTH);
  // A estrada começa no chão do primeiro ponto e sobe ou desce no máximo `maxSlope` por metro, seguindo o morro
  // suavizado. Morro mais íngreme que isso: a pista corta (ou aterra) até onde der; faça zigue-zague.
  const m = opts.maxSlope;
  const road = smooth.slice();
  road[0] = ground[0];
  for (let i = 1; i < road.length; i++) {
    const ds = pts[i].s - pts[i - 1].s;
    road[i] = Math.min(road[i - 1] + m * ds, Math.max(road[i - 1] - m * ds, road[i]));
  }
  if (opts.anchorEnd) {
    // Mesma conta de trás para frente, a partir do chão do último ponto: cada par vizinho continua no limite.
    const n = road.length - 1;
    road[n] = ground[n];
    for (let i = n - 1; i >= 0; i--) {
      const ds = pts[i + 1].s - pts[i].s;
      road[i] = Math.min(road[i + 1] + m * ds, Math.max(road[i + 1] - m * ds, road[i]));
    }
  }
  // Arredonda as quebras (onde a pista passa de subir no limite para seguir o morro): cada pincelada é um plano, e
  // planos vizinhos com inclinações diferentes deixavam degraus de ~30 cm. A média não passa do limite de subida.
  return { pts, ground, road: average(road, ROAD_KINK_SMOOTH) };
}

/**
 * Pinceladas `ramp` que transformam a faixa da trilha numa estrada plana de lado a lado. Aplicadas depois das outras
 * edições (entram no fim de `dug`).
 */
export function trailRoadStrokes(
  level: LevelLayout,
  points: { x: number; z: number }[],
  opts: TrailRoadOptions,
): DugEdit[] {
  if (points.length < 2) return [];
  const { pts, road } = trailRoadProfile(level, points, opts);
  const w = opts.halfWidth;
  const r = w * ROAD_RADIUS_K;
  // Meia altura do volume na beira da pista, por metro de escala vertical (contorno no menor raio, 0,82 r).
  const edgeHalf = Math.sqrt(Math.max(0.05, (0.82 * r) ** 2 - w * w));
  const r2 = (v: number) => Math.round(v * 100) / 100;
  const out: DugEdit[] = [];
  for (let i = 0; i < pts.length; i++) {
    const a = pts[Math.max(0, i - 1)];
    const b = pts[Math.min(pts.length - 1, i + 1)];
    const len = Math.hypot(b.x - a.x, b.z - a.z) || 1;
    const tx = (b.x - a.x) / len;
    const tz = (b.z - a.z) / len;
    const ds = b.s - a.s || 1;
    const slope = (road[Math.min(pts.length - 1, i + 1)] - road[Math.max(0, i - 1)]) / ds;
    const p = pts[i];
    const y = road[i];
    // Quanto o morro passa da pista (corte) ou fica abaixo dela (aterro), de lado a lado.
    let need = 1.5;
    for (const k of [-1, -0.5, 0, 0.5, 1]) {
      const g = surfaceAt(level, p.x - tz * w * k, p.z + tx * w * k);
      if (g < -1e3) continue;
      need = Math.max(need, Math.abs(g - y) + ROAD_CLEAR);
    }
    const v = Math.min(ROAD_MAX_V, Math.max(0.5, need / edgeHalf));
    // O plano sobe para `yaw` com inclinação `delta` (sempre positiva): descendo, o giro vira para trás.
    const up = slope >= 0;
    out.push({
      x: r2(p.x),
      z: r2(p.z),
      y: r2(y),
      radius: r2(r),
      kind: 'ramp',
      height: r2(v * r),
      yaw: Math.round(Math.atan2(up ? tx : -tx, up ? tz : -tz) * 1000) / 1000,
      delta: Math.round(Math.abs(slope) * 1000) / 1000,
    });
  }
  return out;
}
