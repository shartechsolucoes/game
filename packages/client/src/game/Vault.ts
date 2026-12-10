import { Color3 } from '@babylonjs/core/Maths/math.color';
import { MeshBuilder } from '@babylonjs/core/Meshes/meshBuilder';
import { TransformNode } from '@babylonjs/core/Meshes/transformNode';
import { StandardMaterial } from '@babylonjs/core/Materials/standardMaterial';
import type { Mesh } from '@babylonjs/core/Meshes/mesh';
import type { Scene } from '@babylonjs/core/scene';
import { RAID_RADIUS, WORLD_VAULT } from '@ambar/shared';

/** Cofre do mundo: baú de madeira com cintas de ouro sobre uma laje, e o círculo onde o invasor precisa ficar. */
export function createVault(scene: Scene, y: number): void {
  const root = new TransformNode('vault', scene);
  root.position.set(WORLD_VAULT.x, y, WORLD_VAULT.z);
  root.rotation.y = WORLD_VAULT.yaw;
  const mat = (name: string, color: Color3, glow = 0) => {
    const m = new StandardMaterial(`vault-${name}`, scene);
    m.diffuseColor = color;
    m.emissiveColor = color.scale(glow);
    m.specularColor = new Color3(0.15, 0.15, 0.15);
    return m;
  };
  const stone = mat('stone', new Color3(0.42, 0.42, 0.44));
  const wood = mat('wood', new Color3(0.36, 0.2, 0.1));
  const gold = mat('gold', new Color3(0.95, 0.7, 0.25), 0.25);
  const add = (mesh: Mesh, m: StandardMaterial, px: number, py: number, pz: number) => {
    mesh.material = m;
    mesh.parent = root;
    mesh.position.set(px, py, pz);
    mesh.isPickable = false;
    return mesh;
  };
  const box = (n: string, width: number, height: number, depth: number) =>
    MeshBuilder.CreateBox(`vault-${n}`, { width, height, depth }, scene);
  add(MeshBuilder.CreateCylinder('vault-base', { diameter: 3.4, height: 0.5, tessellation: 8 }, scene), stone, 0, 0, 0);
  add(box('chest', 1.7, 0.8, 1.1), wood, 0, 0.65, 0);
  const lid = (n: string, diameter: number, height: number, m: StandardMaterial, x: number) =>
    (add(
      MeshBuilder.CreateCylinder(`vault-${n}`, { diameter, height, tessellation: 16 }, scene),
      m,
      x,
      1.05,
      0,
    ).rotation.z = Math.PI / 2);
  lid('lid', 1.1, 1.7, wood, 0);
  for (const x of [-0.65, 0.65]) {
    add(box('band', 0.16, 0.84, 1.16), gold, x, 0.65, 0);
    lid('lid-band', 1.17, 0.16, gold, x);
  }
  add(box('rim', 1.74, 0.1, 1.16), gold, 0, 1.05, 0);
  add(box('lock', 0.3, 0.36, 0.1), gold, 0, 0.95, 0.6);
  const ring = add(
    MeshBuilder.CreateTorus('vault-ring', { diameter: RAID_RADIUS * 2, thickness: 0.1, tessellation: 64 }, scene),
    gold,
    0,
    0.08,
    0,
  );
  ring.visibility = 0.7;
}
