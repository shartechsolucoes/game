import { ImportMeshAsync } from '@babylonjs/core/Loading/sceneLoader';
import type { Scene } from '@babylonjs/core/scene';

type Resultado = Awaited<ReturnType<typeof ImportMeshAsync>>;

/**
 * Carrega um GLB. Se o arquivo não existe (modelos apagados do jogo), devolve um resultado vazio:
 * no lugar do objeto não aparece nada, e o jogo continua.
 */
export async function importarModelo(url: string, scene: Scene): Promise<Resultado> {
  try {
    return await ImportMeshAsync(url, scene);
  } catch (err) {
    console.warn(`Modelo ${url} indisponível`, err);
    return {
      meshes: [],
      particleSystems: [],
      skeletons: [],
      animationGroups: [],
      transformNodes: [],
      geometries: [],
      lights: [],
    } as unknown as Resultado;
  }
}
