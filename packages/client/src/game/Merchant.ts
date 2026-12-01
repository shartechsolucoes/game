import { Color3 } from '@babylonjs/core/Maths/math.color';
import { MeshBuilder } from '@babylonjs/core/Meshes/meshBuilder';
import { PBRMaterial } from '@babylonjs/core/Materials/PBR/pbrMaterial';
import { PointLight } from '@babylonjs/core/Lights/pointLight';
import { StandardMaterial } from '@babylonjs/core/Materials/standardMaterial';
import { Vector3 } from '@babylonjs/core/Maths/math.vector';
import '@babylonjs/core/Meshes/instancedMesh';
import { TransformNode } from '@babylonjs/core/Meshes/transformNode';
import type { Scene } from '@babylonjs/core/scene';

import { Character, loadCharacterTemplate } from './CharacterModel.ts';

/** Escala da carroça (o modelo tem ~1,9 m de comprimento) e distância dela até o NPC (m). */
const WAGON_SCALE = 1.9;
const WAGON_OFFSET = 2.6;

/** NPC fixo do mercador. Só decorativo: a interação acontece por proximidade (ver main.ts). */
export function createMerchantNpc(scene: Scene, x: number, z: number): void {
  // Mercador (modelo 3D) virado para quem chega perto, com animação de quem anuncia a loja.
  // Se o arquivo faltar, fica a figura simples de antes (cápsula com capuz).
  void loadCharacterTemplate(scene, '/assets/camada1/models/merchant.glb').then((template) => {
    if (template) {
      const merchant = new Character(scene, template, 'merchant', 1.9);
      merchant.root.position.set(x, 0, z);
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
    body.position.set(x, 0.95, z);
    body.material = robeMat;
    const hood = MeshBuilder.CreateSphere('merchant-hood', { diameter: 0.5, slice: 0.6 }, scene);
    hood.position.set(x, 1.75, z);
    hood.material = robeMat;
  });

  const lanternMat = new StandardMaterial('merchant-lantern-mat', scene);
  lanternMat.emissiveColor = new Color3(1, 0.7, 0.25);
  lanternMat.disableLighting = true;
  const lantern = MeshBuilder.CreateSphere('merchant-lantern', { diameter: 0.18 }, scene);
  lantern.position.set(x + 0.55, 1.3, z);
  lantern.material = lanternMat;

  const light = new PointLight('merchant-light', new Vector3(x + 0.55, 1.4, z), scene);
  light.diffuse = new Color3(1, 0.75, 0.35);
  light.intensity = 10;
  light.range = 9;

  // Carroça do mercador (modelo 3D) ao lado do NPC, com a frente virada para ele.
  // Se o arquivo faltar, fica a banca simples de antes.
  void loadCharacterTemplate(scene, '/assets/camada1/models/wagon.glb').then((template) => {
    if (template) {
      const holder = new TransformNode('merchant-wagon', scene);
      holder.position.set(x - WAGON_OFFSET, 0, z);
      holder.rotation.y = Math.PI / 2; // +Z do modelo vira +X do mundo, para o NPC
      holder.scaling.setAll(WAGON_SCALE);
      template.meshes.forEach((m, i) => {
        const inst = m.createInstance(`merchant-wagon-${i}`);
        inst.parent = holder;
        inst.position.y = -template.modelMinY;
      });
      return;
    }
    const stallMat = new PBRMaterial('merchant-stall', scene);
    stallMat.albedoColor = new Color3(0.3, 0.2, 0.12);
    stallMat.roughness = 0.95;
    stallMat.metallic = 0;
    const stall = MeshBuilder.CreateBox('merchant-stall-box', { width: 1.4, height: 0.9, depth: 0.7 }, scene);
    stall.position.set(x - 1.3, 0.45, z);
    stall.material = stallMat;
  });
}
