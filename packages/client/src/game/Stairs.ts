import '@babylonjs/loaders/glTF/2.0/glTFLoader';
import '@babylonjs/loaders/glTF/2.0/Extensions/EXT_texture_webp';
import '@babylonjs/core/Meshes/instancedMesh';
import { importarModelo as ImportMeshAsync } from './importarModelo.ts';
import { Mesh } from '@babylonjs/core/Meshes/mesh';
import type { PBRMaterial } from '@babylonjs/core/Materials/PBR/pbrMaterial';
import { TransformNode } from '@babylonjs/core/Meshes/transformNode';
import type { Scene } from '@babylonjs/core/scene';

/** Escada de pedra (Meshy) no tamanho da peça: 2 m x 2 m, 1 m de altura. */
const STAIRS_W = 2;
const STAIRS_H = 1;
const ready = new WeakMap<Scene, Promise<Mesh[]>>();

function loadStairs(scene: Scene): Promise<Mesh[]> {
  let pending = ready.get(scene);
  if (!pending) {
    pending = ImportMeshAsync('/assets/meshy/escada-pedra.glb', scene).then((result) => {
      const root = result.meshes[0];
      const { min, max } = root.getHierarchyBoundingVectors(true);
      const sx = STAIRS_W / Math.max(0.01, max.x - min.x);
      const sz = STAIRS_W / Math.max(0.01, max.z - min.z);
      root.scaling.set(sx, STAIRS_H / Math.max(0.01, max.y - min.y), sz);
      root.computeWorldMatrix(true);
      const meshes = result.meshes.filter((m): m is Mesh => m instanceof Mesh && m.getTotalVertices() > 0);
      for (const m of meshes) {
        m.computeWorldMatrix(true);
        m.setParent(null);
        m.bakeCurrentTransformIntoVertices();
        m.isVisible = false;
        m.isPickable = false;
        const mat = m.material as PBRMaterial | null;
        if (mat) mat.maxSimultaneousLights = 9;
      }
      root.dispose(false, false);
      return meshes;
    });
    ready.set(scene, pending);
  }
  return pending;
}

/** Instancia a escada de pedra em `parent` quando o modelo estiver pronto. */
export function addStairsInstance(scene: Scene, parent: TransformNode, alpha = 1) {
  loadStairs(scene).then(
    (templates) => {
      if (parent.isDisposed()) return;
      for (const t of templates) {
        const inst = t.createInstance(`stairs-${t.name}`);
        inst.parent = parent;
        inst.isPickable = false;
        inst.visibility = alpha;
      }
    },
    (err) => console.warn('Modelo da escada indisponível', err),
  );
}
