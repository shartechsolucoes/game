import { Color3 } from '@babylonjs/core/Maths/math.color';
import { MeshBuilder } from '@babylonjs/core/Meshes/meshBuilder';
import { PBRMaterial } from '@babylonjs/core/Materials/PBR/pbrMaterial';
import { PointLight } from '@babylonjs/core/Lights/pointLight';
import { StandardMaterial } from '@babylonjs/core/Materials/standardMaterial';
import { Vector3 } from '@babylonjs/core/Maths/math.vector';
import '@babylonjs/core/Meshes/instancedMesh';
import { TransformNode } from '@babylonjs/core/Meshes/transformNode';
import type { Scene } from '@babylonjs/core/scene';

import { MERCHANT_STALL, PROPS } from '@ambar/shared';
import { Character, loadCharacterTemplate } from './CharacterModel.ts';

/** NPC fixo do mercador. Só decorativo: a interação acontece por proximidade (ver main.ts). */
export function createMerchantNpc(scene: Scene, x: number, z: number, y = 0): void {
  // Mercador (modelo 3D) virado para quem chega perto, com animação de quem anuncia a loja.
  // Se o arquivo faltar, fica a figura simples de antes (cápsula com capuz).
  void loadCharacterTemplate(scene, '/assets/camada1/models/mage.glb').then((template) => {
    if (template) {
      const merchant = new Character(scene, template, 'merchant', 1.9);
      merchant.root.position.set(x, y, z);
      merchant.setLoop('trade');
      let yaw = merchant.root.rotation.y;
      scene.onBeforeRenderObservable.add(() => {
        const dt = scene.getEngine().getDeltaTime() / 1000;
        const cam = scene.activeCamera;
        if (cam) {
          const dx = cam.globalPosition.x - x;
          const dz = cam.globalPosition.z - z;
          if (Math.hypot(dx, dz) < 12) {
            const target = Math.atan2(dx, dz);
            let d = (target - yaw) % (Math.PI * 2);
            if (d > Math.PI) d -= Math.PI * 2;
            if (d < -Math.PI) d += Math.PI * 2;
            yaw += d * Math.min(1, dt * 3);
            merchant.root.rotation.y = yaw;
          }
        }
        merchant.update(dt, 0);
      });
      return;
    }
    const robeMat = new PBRMaterial('merchant-robe', scene);
    robeMat.albedoColor = new Color3(0.45, 0.12, 0.12);
    robeMat.roughness = 0.9;
    robeMat.metallic = 0;
    const body = MeshBuilder.CreateCapsule('merchant-body', { height: 1.9, radius: 0.42 }, scene);
    body.position.set(x, y + 0.95, z);
    body.material = robeMat;
    const hood = MeshBuilder.CreateSphere('merchant-hood', { diameter: 0.5, slice: 0.6 }, scene);
    hood.position.set(x, y + 1.75, z);
    hood.material = robeMat;
  });

  const lanternMat = new StandardMaterial('merchant-lantern-mat', scene);
  lanternMat.emissiveColor = new Color3(1, 0.7, 0.25);
  lanternMat.disableLighting = true;
  const lantern = MeshBuilder.CreateSphere('merchant-lantern', { diameter: 0.18 }, scene);
  lantern.position.set(x + 0.55, y + 1.3, z);
  lantern.material = lanternMat;

  const light = new PointLight('merchant-light', new Vector3(x + 0.55, y + 1.4, z), scene);
  light.diffuse = new Color3(1, 0.75, 0.35);
  light.intensity = 10;
  light.range = 9;

  // Banca do mercador, atrás dele (a colisão está em buildLayer1).
  const prop = PROPS[MERCHANT_STALL.kind];
  if (!prop) return;
  void loadCharacterTemplate(scene, `/assets/${prop.dir}/${prop.file}.glb`).then((template) => {
    if (!template) return;
    const holder = new TransformNode('merchant-stall', scene);
    holder.position.set(MERCHANT_STALL.x, y, MERCHANT_STALL.z);
    holder.rotation.y = MERCHANT_STALL.yaw;
    holder.scaling.setAll(prop.baseScale);
    template.meshes.forEach((m, i) => {
      const inst = m.createInstance(`merchant-stall-${i}`);
      inst.parent = holder;
      inst.position.y = -template.modelMinY;
    });
  });
}
