import '@babylonjs/loaders/glTF/2.0/glTFLoader';
import '@babylonjs/loaders/glTF/2.0/Extensions/EXT_texture_webp';
import '@babylonjs/core/Meshes/instancedMesh';
import { importarModelo as ImportMeshAsync } from './importarModelo.ts';
import { Matrix } from '@babylonjs/core/Maths/math.vector';
import { Mesh } from '@babylonjs/core/Meshes/mesh';
import type { PBRMaterial } from '@babylonjs/core/Materials/PBR/pbrMaterial';
import type { Scene } from '@babylonjs/core/scene';
import type { TransformNode } from '@babylonjs/core/Meshes/transformNode';
import { BRIDGE_SCALE } from '@ambar/shared';

/**
 * Ponte de madeira em arco gerada no Meshy (public/assets/meshy/ponte-madeira.glb, 1 m de altura no arquivo, comprida
 * no eixo x). No jogo ela fica BRIDGE_SCALE vezes maior e deitada no eixo z da peça. A colisão é o perfil de
 * PIECE_SHAPES.bridge (shared/constants.ts), medido no tabuleiro do próprio modelo: sobe das pontas até o meio.
 */
const cache = new WeakMap<Scene, Promise<Mesh[]>>();
const ready = new WeakMap<Scene, Mesh[]>();

/** Malhas-molde da ponte (invisíveis, para instanciar), carregadas uma vez por cena. */
export function loadBridge(scene: Scene): Promise<Mesh[]> {
  let pending = cache.get(scene);
  if (!pending) {
    pending = ImportMeshAsync('/assets/meshy/ponte-madeira.glb', scene).then((result) => {
      const meshes = result.meshes.filter((m): m is Mesh => m instanceof Mesh && m.getTotalVertices() > 0);
      // Comprimento do modelo (x) vira o comprimento da peça (z), na escala do jogo.
      const place = Matrix.RotationY(-Math.PI / 2).multiply(Matrix.Scaling(BRIDGE_SCALE, BRIDGE_SCALE, BRIDGE_SCALE));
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
      ready.set(scene, meshes);
      return meshes;
    });
    cache.set(scene, pending);
  }
  return pending;
}

/** Instancia a ponte em `parent` assim que o modelo estiver pronto (na hora, se já carregou). */
export function addBridgeInstance(scene: Scene, parent: TransformNode, alpha = 1) {
  const attach = (templates: Mesh[]) => {
    if (parent.isDisposed()) return;
    for (const t of templates) {
      const inst = t.createInstance(`bridge-${t.name}`);
      inst.parent = parent;
      inst.isPickable = false;
      inst.visibility = alpha;
    }
  };
  const done = ready.get(scene);
  if (done) attach(done);
  else void loadBridge(scene).then(attach, (err) => console.warn('Modelo da ponte indisponível', err));
}
