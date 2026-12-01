import { Mesh } from '@babylonjs/core/Meshes/mesh';
import { MeshBuilder } from '@babylonjs/core/Meshes/meshBuilder';
import type { Material } from '@babylonjs/core/Materials/material';
import type { Scene } from '@babylonjs/core/scene';
import type { Room } from '@ambar/shared';

/** Teto em cúpula de uma sala (ex.: a do mercador). As paredes vêm da malha (GridWalls.ts). */
export function createChamberDome(scene: Scene, room: Room, domeMat: Material): void {
  const dome = MeshBuilder.CreateSphere(
    `chamber-dome-${room.x.toFixed(1)}_${room.z.toFixed(1)}`,
    { diameter: room.radius * 2.2, segments: 18, slice: 0.55, sideOrientation: Mesh.BACKSIDE },
    scene,
  );
  dome.position.set(room.x, room.wallHeight - 0.3, room.z);
  dome.material = domeMat;
}
