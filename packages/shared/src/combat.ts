// Funções de combate compartilhadas: detecção de acerto usada pelo servidor (autoridade).
// Mesmo sistema de mão esquerda do movimento (shared/movement.ts): yaw 0 olha para +Z, direita é +X.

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

/** Distância até a interseção de um raio com uma esfera, ou null se não acertar dentro do alcance. */
export function raySphereHit(origin: Vec3, dir: Vec3, center: Vec3, radius: number, maxDist: number): number | null {
  const ox = origin.x - center.x;
  const oy = origin.y - center.y;
  const oz = origin.z - center.z;
  const b = ox * dir.x + oy * dir.y + oz * dir.z;
  const c = ox * ox + oy * oy + oz * oz - radius * radius;
  const disc = b * b - c;
  if (disc < 0) return null;
  const sq = Math.sqrt(disc);
  let t = -b - sq;
  if (t < 0) t = -b + sq;
  if (t < 0 || t > maxDist) return null;
  return t;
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
