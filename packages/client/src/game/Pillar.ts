import '@babylonjs/loaders/glTF/2.0/glTFLoader';
import '@babylonjs/loaders/glTF/2.0/Extensions/EXT_texture_webp';
import '@babylonjs/core/Meshes/instancedMesh';
import { importarModelo as ImportMeshAsync } from './importarModelo.ts';
import { Mesh } from '@babylonjs/core/Meshes/mesh';
import { TransformNode } from '@babylonjs/core/Meshes/transformNode';
import { Vector3 } from '@babylonjs/core/Maths/math.vector';
import type { Scene } from '@babylonjs/core/scene';

/** Modelo da pilastra (Meshy), com a base em y = 0. Cada coluna ganha o diâmetro e a altura dela. */
interface PillarTemplate {
  meshes: Mesh[];
  min: Vector3;
  max: Vector3;
}

const templates = new WeakMap<Scene, Promise<PillarTemplate>>();

function loadPillar(scene: Scene): Promise<PillarTemplate> {
  let pending = templates.get(scene);
  if (!pending) {
    pending = ImportMeshAsync('/assets/meshy/pilastra.glb', scene).then((result) => {
      const root = result.meshes[0];
      root.computeWorldMatrix(true);
      const meshes = result.meshes.filter((m): m is Mesh => m instanceof Mesh && m.getTotalVertices() > 0);
      const min = new Vector3(Infinity, Infinity, Infinity);
      const max = new Vector3(-Infinity, -Infinity, -Infinity);
      for (const m of meshes) {
        m.computeWorldMatrix(true);
        m.setParent(null);
        m.bakeCurrentTransformIntoVertices();
        m.isVisible = false;
        m.isPickable = false;
        const b = m.getBoundingInfo().boundingBox;
        min.minimizeInPlace(b.minimumWorld);
        max.maximizeInPlace(b.maximumWorld);
      }
      root.dispose(false, false);
      return { meshes, min, max };
    });
    templates.set(scene, pending);
  }
  return pending;
}

/** Põe a pilastra em `parent` com `radius` (raio da base) e `height` (altura), na base em y = 0. */
export function addPillarInstance(
  scene: Scene,
  parent: TransformNode,
  radius: number,
  height: number,
  alpha = 1,
  metadata?: unknown,
) {
  loadPillar(scene).then(
    (t) => {
      if (parent.isDisposed()) return;
      const w = Math.max(0.01, t.max.x - t.min.x);
      const d = Math.max(0.01, t.max.z - t.min.z);
      const h = Math.max(0.01, t.max.y - t.min.y);
      const sx = (2 * radius) / w;
      const sz = (2 * radius) / d;
      const sy = height / h;
      const cx = (t.max.x + t.min.x) / 2;
      const cz = (t.max.z + t.min.z) / 2;
      for (const m of t.meshes) {
        const inst = m.createInstance(`pillar-${m.name}`);
        inst.parent = parent;
        inst.scaling.set(sx, sy, sz);
        inst.position.set(-cx * sx, -t.min.y * sy, -cz * sz);
        inst.isPickable = false;
        inst.visibility = alpha;
        if (metadata !== undefined) inst.metadata = metadata;
      }
    },
    (err) => console.warn('Modelo da pilastra indisponível', err),
  );
}
