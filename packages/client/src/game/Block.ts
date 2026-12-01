import '@babylonjs/loaders/glTF/2.0/glTFLoader';
import '@babylonjs/loaders/glTF/2.0/Extensions/EXT_texture_webp';
import '@babylonjs/core/Meshes/instancedMesh';
import { importarModelo as ImportMeshAsync } from './importarModelo.ts';
import { Mesh } from '@babylonjs/core/Meshes/mesh';
import type { PBRMaterial } from '@babylonjs/core/Materials/PBR/pbrMaterial';
import { TransformNode } from '@babylonjs/core/Meshes/transformNode';
import type { Scene } from '@babylonjs/core/scene';

/** Peça de bloco (visual de 1,4 m x 1,4 m e 0,7 m de altura; a colisão segue a grade de 2 m): modelo do Meshy, ajustado à peça. */
const BLOCK_W = 1.4;
const BLOCK_H = 0.7;
const ready = new WeakMap<Scene, Promise<Mesh[]>>();

function loadBlock(scene: Scene): Promise<Mesh[]> {
  let pending = ready.get(scene);
  if (!pending) {
    pending = ImportMeshAsync('/assets/meshy/bloco-pedra.glb', scene).then((result) => {
      const root = result.meshes[0];
      const { min, max } = root.getHierarchyBoundingVectors(true);
      const sx = BLOCK_W / Math.max(0.01, max.x - min.x);
      const sz = BLOCK_W / Math.max(0.01, max.z - min.z);
      root.scaling.set(sx, BLOCK_H / Math.max(0.01, max.y - min.y), sz);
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

/** Instancia o bloco de pedra em `parent` quando o modelo estiver pronto. */
export function addBlockInstance(scene: Scene, parent: TransformNode, alpha = 1) {
  const attach = (templates: Mesh[]) => {
    if (parent.isDisposed()) return;
    for (const t of templates) {
      const inst = t.createInstance(`block-${t.name}`);
      inst.parent = parent;
      inst.isPickable = false;
      inst.visibility = alpha;
    }
  };
  loadBlock(scene).then(attach, (err) => console.warn('Modelo do bloco indisponível', err));
}
