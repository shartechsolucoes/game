import '@babylonjs/loaders/glTF/2.0/glTFLoader';
import '@babylonjs/loaders/glTF/2.0/Extensions/EXT_texture_webp';
import '@babylonjs/core/Meshes/instancedMesh';
import { Color3 } from '@babylonjs/core/Maths/math.color';
import { importarModelo as ImportMeshAsync } from './importarModelo.ts';
import { Matrix, Vector3 } from '@babylonjs/core/Maths/math.vector';
import { Mesh } from '@babylonjs/core/Meshes/mesh';
import type { PBRMaterial } from '@babylonjs/core/Materials/PBR/pbrMaterial';
import { PointLight } from '@babylonjs/core/Lights/pointLight';
import { TransformNode } from '@babylonjs/core/Meshes/transformNode';
import type { Scene } from '@babylonjs/core/scene';

/** Altura (m) do portal rúnico do Meshy (public/assets/meshy/portal-runico.glb, 1 m no arquivo). */
const PORTAL_MODEL_HEIGHT = 4.5;

const templates = new WeakMap<Scene, Promise<Mesh[]>>();

/** Modelo do portal (gerado no Meshy), carregado uma vez por cena, já na escala e virado para +Z (o vão). */
function loadPortalModel(scene: Scene): Promise<Mesh[]> {
  let pending = templates.get(scene);
  if (!pending) {
    pending = ImportMeshAsync('/assets/meshy/portal-runico.glb', scene).then((result) => {
      const meshes = result.meshes.filter((m): m is Mesh => m instanceof Mesh && m.getTotalVertices() > 0);
      // A frente do modelo (escada e passagem) olha para -Z no arquivo: meia volta para olhar para +Z.
      const place = Matrix.RotationY(Math.PI).multiply(
        Matrix.Scaling(PORTAL_MODEL_HEIGHT, PORTAL_MODEL_HEIGHT, PORTAL_MODEL_HEIGHT),
      );
      for (const m of meshes) {
        m.computeWorldMatrix(true);
        m.setParent(null);
        m.bakeCurrentTransformIntoVertices();
        m.bakeTransformIntoVertices(place);
        m.isVisible = false;
        m.isPickable = false;
        const mat = m.material as PBRMaterial | null;
        if (mat) mat.maxSimultaneousLights = 9;
      }
      result.meshes[0].dispose(false, false);
      return meshes;
    });
    templates.set(scene, pending);
  }
  return pending;
}

/**
 * Portal entre camadas: o portal rúnico do Meshy, virado para `yaw` (o +Z local aponta para o espaço aberto), com
 * uma luz verde do redemoinho. Atravessar troca de camada; (x, z) é o mesmo ponto que o gatilho do servidor usa.
 * `room` é o vão livre acima do chão (sala de túnel, teto de caverna): o portal encolhe para caber nele.
 */
export function createPortalVisual(
  scene: Scene,
  x: number,
  z: number,
  _radius: number,
  yaw = 0,
  y = 0,
  room = Infinity,
): TransformNode {
  const holder = new TransformNode(`portal-${x}-${z}`, scene);
  holder.scaling.setAll(Math.min(1, (room - 0.15) / PORTAL_MODEL_HEIGHT));
  // O editor acha este portal por aqui para movê-lo ou removê-lo ao vivo (descartar o holder leva junto o que está nele).
  holder.metadata = { item: 'portal', x, z };
  holder.position.set(x, y, z);
  holder.rotation.y = yaw;

  void loadPortalModel(scene).then(
    (meshes) => {
      if (holder.isDisposed()) return;
      for (const m of meshes) {
        const inst = m.createInstance(`portal-model-${x}-${z}`);
        inst.parent = holder;
        inst.isPickable = false;
      }
    },
    (err) => console.warn('Modelo do portal indisponível', err),
  );

  const light = new PointLight(`portal-light-${x}-${z}`, new Vector3(0, 1.6, 0.4), scene);
  light.parent = holder;
  light.diffuse = new Color3(0.45, 1, 0.45);
  light.intensity = 8;
  light.range = 10;
  return holder;
}
