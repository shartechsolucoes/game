// Funções de combate compartilhadas: detecção de acerto usada pelo servidor (autoridade).
// Mesmo sistema de mão esquerda do movimento (shared/movement.ts): yaw 0 olha para +Z, direita é +X.

import { cellKey, worldToCell, type LevelLayout } from './level.ts';
import { groundHeight, pointSolid } from './terrain.ts';

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

/** Vetor de mira a partir de yaw/pitch. */
export function forwardVector(yaw: number, pitch: number): Vec3 {
  const cosPitch = Math.cos(pitch);
  return {
    x: Math.sin(yaw) * cosPitch,
    y: -Math.sin(pitch),
    z: Math.cos(yaw) * cosPitch,
  };
}

/** Corpo em pé: cilindro com a base nos pés (x, y, z). */
export interface Body extends Vec3 {
  radius: number;
  height: number;
}

/**
 * Distância até onde um raio entra num corpo (0 se já começa dentro), ou null se não acertar dentro do alcance.
 * Cilindro, e não esfera: a esfera deixava de fora a cabeça dos jogadores e o peito dos monstros altos.
 */
export function rayBodyHit(origin: Vec3, dir: Vec3, body: Body, maxDist: number): number | null {
  let enter = 0;
  let exit = maxDist;
  // Entre a base e o topo.
  if (Math.abs(dir.y) < 1e-9) {
    if (origin.y < body.y || origin.y > body.y + body.height) return null;
  } else {
    const t0 = (body.y - origin.y) / dir.y;
    const t1 = (body.y + body.height - origin.y) / dir.y;
    enter = Math.max(enter, Math.min(t0, t1));
    exit = Math.min(exit, Math.max(t0, t1));
  }
  // Dentro do círculo, visto de cima.
  const ox = origin.x - body.x;
  const oz = origin.z - body.z;
  const a = dir.x * dir.x + dir.z * dir.z;
  const c = ox * ox + oz * oz - body.radius * body.radius;
  if (a < 1e-12) {
    if (c > 0) return null;
  } else {
    const b = ox * dir.x + oz * dir.z;
    const disc = b * b - a * c;
    if (disc < 0) return null;
    const sq = Math.sqrt(disc);
    enter = Math.max(enter, (-b - sq) / a);
    exit = Math.min(exit, (-b + sq) / a);
  }
  return enter <= exit ? enter : null;
}

/** Distância de um ponto até a superfície de um corpo (0 se está dentro). */
export function bodyDistance(p: Vec3, body: Body): number {
  const side = Math.max(0, Math.hypot(p.x - body.x, p.z - body.z) - body.radius);
  const up = Math.max(0, body.y - p.y, p.y - (body.y + body.height));
  return Math.hypot(side, up);
}

/** Passo (m) da procura de rocha ao longo de um tiro. */
const RAY_STEP = 0.25;

/**
 * Distância até o cenário (chão, rocha, pedras, pilares, troncos, borda do mapa) ao longo de um raio, ou null se o
 * caminho está livre até `maxDist`. Percorre o terreno em passos: use ao atacar, não a cada quadro.
 */
export function raySceneHit(level: LevelLayout, origin: Vec3, dir: Vec3, maxDist: number): number | null {
  let best = maxDist;
  let found = false;
  for (const c of [...level.rocks, ...level.pillars, ...(level.trees ?? [])]) {
    if (Math.hypot(c.x - origin.x, c.z - origin.z) > best + c.radius) continue;
    const y = groundHeight(level, c.x, c.z) + (c.y ?? 0);
    const t = rayBodyHit(origin, dir, { x: c.x, y, z: c.z, radius: c.radius, height: c.height }, best);
    if (t !== null) {
      best = t;
      found = true;
    }
  }
  const solid = (t: number) => {
    const x = origin.x + dir.x * t;
    const z = origin.z + dir.z * t;
    return !level.openCells.has(cellKey(...worldToCell(x, z))) || pointSolid(level, x, origin.y + dir.y * t, z);
  };
  for (let t = RAY_STEP; t < best + RAY_STEP; t += RAY_STEP) {
    if (!solid(Math.min(t, best))) continue;
    let lo = t - RAY_STEP;
    let hi = Math.min(t, best);
    for (let i = 0; i < 4; i++) {
      const mid = (lo + hi) / 2;
      if (solid(mid)) hi = mid;
      else lo = mid;
    }
    return lo;
  }
  return found ? best : null;
}

/** Testa se um ponto está dentro do alcance e do arco frontal de um ataque corpo a corpo (plano XZ). */
export function withinMeleeArc(
  originX: number,
  originZ: number,
  yaw: number,
  targetX: number,
  targetZ: number,
  range: number,
  halfAngleRad: number,
): boolean {
  const dx = targetX - originX;
  const dz = targetZ - originZ;
  const distSq = dx * dx + dz * dz;
  if (distSq > range * range) return false;
  const dist = Math.sqrt(distSq) || 0.0001;
  const dot = (dx / dist) * Math.sin(yaw) + (dz / dist) * Math.cos(yaw);
  return Math.acos(Math.min(1, Math.max(-1, dot))) <= halfAngleRad;
}

/** Passo de um projétil em arco (usado igual pelo servidor e pelos clientes). Altera `p`. */
export function stepProjectile(
  p: { x: number; y: number; z: number; vx: number; vy: number; vz: number },
  dt: number,
  gravity: number,
): void {
  p.vy -= gravity * dt;
  p.x += p.vx * dt;
  p.y += p.vy * dt;
  p.z += p.vz * dt;
}
