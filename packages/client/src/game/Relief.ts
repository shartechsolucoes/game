import { Mesh } from '@babylonjs/core/Meshes/mesh';
import { MeshBuilder } from '@babylonjs/core/Meshes/meshBuilder';
import type { Scene } from '@babylonjs/core/scene';
import { GRID_CELL, cellKey, groundHeight, reliefNoise, type LevelLayout } from '@ambar/shared';
import { VertexBuffer } from '@babylonjs/core/Buffers/buffer';

/** Tamanho da malha do chão e do teto (m): maior = menos vértices. */
const TERRAIN_CELL = 2.5;

/** Plano subdividido cujos vértices são deslocados em Y por `heightAt`. */
function displacedPlane(
  scene: Scene,
  name: string,
  size: number,
  cell: number,
  heightAt: (x: number, z: number) => number,
  keep?: (x: number, z: number) => boolean,
): Mesh {
  const mesh = MeshBuilder.CreateGround(
    name,
    { width: size, height: size, subdivisions: Math.round(size / cell), updatable: true },
    scene,
  );
  const pos = mesh.getVerticesData(VertexBuffer.PositionKind);
  if (!pos) return mesh;
  for (let i = 0; i < pos.length; i += 3) pos[i + 1] = heightAt(pos[i], pos[i + 2]);
  mesh.updateVerticesData(VertexBuffer.PositionKind, pos);
  mesh.createNormals(true);
  // Descarta os triângulos fora da área do mapa: o que está atrás das paredes nunca é visto.
  const idx = mesh.getIndices();
  if (keep && idx) {
    const kept: number[] = [];
    for (let i = 0; i < idx.length; i += 3) {
      const cx = (pos[idx[i] * 3] + pos[idx[i + 1] * 3] + pos[idx[i + 2] * 3]) / 3;
      const cz = (pos[idx[i] * 3 + 2] + pos[idx[i + 1] * 3 + 2] + pos[idx[i + 2] * 3 + 2]) / 3;
      if (keep(cx, cz)) kept.push(idx[i], idx[i + 1], idx[i + 2]);
    }
    mesh.setIndices(kept);
  }
  return mesh;
}

/** O ponto está num bloco aberto ou encostado em um (cobre a espessura das paredes)? */
function nearOpenCell(level: LevelLayout) {
  return (x: number, z: number) => {
    const cx = Math.floor(x / GRID_CELL);
    const cz = Math.floor(z / GRID_CELL);
    for (let dx = -1; dx <= 1; dx++)
      for (let dz = -1; dz <= 1; dz++) if (level.openCells.has(cellKey(cx + dx, cz + dz))) return true;
    return false;
  };
}

/** Chão com colinas, desenhado a partir da mesma função de altura que a física usa (`groundHeight`). */
export function createReliefGround(scene: Scene, level: LevelLayout): Mesh {
  return displacedPlane(
    scene,
    'ground',
    (level.radius + 1) * 2,
    TERRAIN_CELL,
    (x, z) => groundHeight(level, x, z),
    nearOpenCell(level),
  );
}

const FIELD_REACH = 5; // até quantos blocos da parede o teto "desce" em abóbada
let wallField: Map<string, number> | null = null;

/** Distância (em blocos) de cada bloco aberto até a rocha sólida mais próxima, limitada a FIELD_REACH. */
function buildWallField(openCells: Set<string>): Map<string, number> {
  const dist = new Map<string, number>();
  let frontier: [number, number][] = [];
  const dirs = [
    [1, 0],
    [-1, 0],
    [0, 1],
    [0, -1],
  ];
  for (const key of openCells) {
    const [cx, cz] = key.split(',').map(Number);
    if (dirs.some(([dx, dz]) => !openCells.has(cellKey(cx + dx, cz + dz)))) {
      dist.set(key, 1);
      frontier.push([cx, cz]);
    }
  }
  for (let d = 2; d <= FIELD_REACH && frontier.length; d++) {
    const next: [number, number][] = [];
    for (const [cx, cz] of frontier) {
      for (const [dx, dz] of dirs) {
        const k = cellKey(cx + dx, cz + dz);
        if (openCells.has(k) && !dist.has(k)) {
          dist.set(k, d);
          next.push([cx + dx, cz + dz]);
        }
      }
    }
    frontier = next;
  }
  return dist;
}

/** Distância suave até a parede, em blocos (0 na rocha sólida, FIELD_REACH+ longe das paredes). */
function wallDistance(x: number, z: number): number {
  if (!wallField) return FIELD_REACH;
  const fx = x / GRID_CELL - 0.5;
  const fz = z / GRID_CELL - 0.5;
  const x0 = Math.floor(fx);
  const z0 = Math.floor(fz);
  const tx = fx - x0;
  const tz = fz - z0;
  const v = (cx: number, cz: number) => wallField!.get(cellKey(cx, cz)) ?? 0;
  return (
    v(x0, z0) * (1 - tx) * (1 - tz) +
    v(x0 + 1, z0) * tx * (1 - tz) +
    v(x0, z0 + 1) * (1 - tx) * tz +
    v(x0 + 1, z0 + 1) * tx * tz
  );
}

/**
 * Altura do teto em (x,z): abóbada com saliências e vãos, e perto das paredes ele desce em curva
 * (como cúpula de caverna), mais em alguns pontos e menos em outros.
 */
export function ceilingY(x: number, z: number, ceilingHeight: number): number {
  const big = reliefNoise(x, z, 2);
  const rough = reliefNoise(x * 3.1, z * 3.1, 3) * 0.35;
  const base = ceilingHeight - (big + rough) * 1.1 - 0.5;
  // Largura da curva varia com o ruído: em alguns pontos a cúpula é larga, em outros quase reta.
  const reach = FIELD_REACH * (0.45 + 0.55 * (0.5 + 0.5 * reliefNoise(x, z, 8)));
  const t = Math.min(1, wallDistance(x, z) / reach);
  const dome = 1 - Math.sqrt(1 - (1 - t) * (1 - t)); // quarto de elipse: desce rápido junto à parede
  return base - dome * 5.5 * (0.6 + 0.4 * (0.5 + 0.5 * reliefNoise(x, z, 9)));
}

/** Teto irregular desenhado a partir de `ceilingY` (precisa dos blocos abertos para curvar junto às paredes). */
export function createReliefCeiling(scene: Scene, level: LevelLayout, ceilingHeight: number): Mesh {
  wallField = buildWallField(level.openCells);
  const c = displacedPlane(
    scene,
    'ceiling',
    (level.radius + 3) * 2,
    TERRAIN_CELL,
    (x, z) => ceilingY(x, z, ceilingHeight),
    nearOpenCell(level),
  );
  c.flipFaces(true); // face visível para baixo
  return c;
}

/** Recalcula o chão depois de um ajuste de altura no editor (vértices e normais). */
export function refreshReliefGround(scene: Scene, level: LevelLayout): void {
  const mesh = scene.getMeshByName('ground') as Mesh | null;
  const pos = mesh?.getVerticesData(VertexBuffer.PositionKind);
  if (!mesh || !pos) return;
  for (let i = 0; i < pos.length; i += 3) pos[i + 1] = groundHeight(level, pos[i], pos[i + 2]);
  mesh.updateVerticesData(VertexBuffer.PositionKind, pos);
  mesh.createNormals(true);
  mesh.refreshBoundingInfo({});
}
