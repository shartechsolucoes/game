import { Color3 } from '@babylonjs/core/Maths/math.color';
import { MeshBuilder } from '@babylonjs/core/Meshes/meshBuilder';
import type { Scene } from '@babylonjs/core/scene';
import { StandardMaterial } from '@babylonjs/core/Materials/standardMaterial';
import { ISLAND_PLAZA_RADIUS, groundHeight, type LevelLayout } from '@ambar/shared';
import { paintedTexture } from './PaintedTextures.ts';

/** Praça circular de pedra no centro da ilha (Camada 1): anéis concêntricos de tons diferentes e um selo no meio. */
export function createIslandPlaza(scene: Scene, layout: LevelLayout) {
  const y = groundHeight(layout, 0, 0);
  const rings: [number, [number, number, number]][] = [
    [ISLAND_PLAZA_RADIUS, [0.58, 0.55, 0.5]],
    [ISLAND_PLAZA_RADIUS - 1.2, [0.7, 0.66, 0.58]],
    [ISLAND_PLAZA_RADIUS - 2.6, [0.5, 0.48, 0.45]],
    [ISLAND_PLAZA_RADIUS - 3.8, [0.72, 0.68, 0.6]],
    [ISLAND_PLAZA_RADIUS - 7, [0.46, 0.45, 0.43]],
    [ISLAND_PLAZA_RADIUS - 8.2, [0.74, 0.7, 0.62]],
    [3.2, [0.45, 0.62, 0.78]],
    [1.6, [0.7, 0.9, 1]],
  ];
  rings.forEach(([radius, [r, g, b]], i) => {
    const disc = MeshBuilder.CreateCylinder(
      `plaza${i}`,
      { diameter: radius * 2, height: 0.04, tessellation: 28 },
      scene,
    );
    disc.position.y = y + 0.02 + i * 0.004;
    const mat = new StandardMaterial(`plaza${i}-mat`, scene);
    mat.diffuseColor = new Color3(r * 0.62, g * 0.62, b * 0.62); // as luzes do mapa são fortes: escurece para não estourar
    mat.specularColor = Color3.Black();
    // Pedra pintada: uma repetição a cada ~2,5 m, igual em todos os anéis.
    const tex = paintedTexture(scene, 'rock', `plaza${i}`);
    tex.uScale = tex.vScale = Math.max(1, (radius * 2) / 2.5);
    mat.diffuseTexture = tex;
    if (i >= rings.length - 2) mat.emissiveColor = new Color3(r * 0.18, g * 0.3, b * 0.4); // selo de âmbar no centro
    disc.material = mat;
    disc.isPickable = false;
  });
}
