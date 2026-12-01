import { Color3, Color4 } from '@babylonjs/core/Maths/math.color';
import { DirectionalLight } from '@babylonjs/core/Lights/directionalLight';
import { HemisphericLight } from '@babylonjs/core/Lights/hemisphericLight';
import { Vector3 } from '@babylonjs/core/Maths/math.vector';
import { Scene } from '@babylonjs/core/scene';

/**
 * Luz e névoa comuns a todas as camadas, no estilo pintado à mão: ambiente forte (sombra clara, nada fica preto),
 * sol quente e névoa da mesma força. Cada camada só escolhe o tom (céu, cor do sol e do rebote do chão), então elas
 * mudam de clima sem parecer jogos diferentes.
 */
export interface AtmosphereTint {
  /** Cor do céu e da névoa. */
  sky: Color3;
  /** Cor do sol (luz direcional). */
  sun: Color3;
  /** Rebote vindo do chão (lado de baixo das coisas). */
  bounce: Color3;
  /** Direção do sol (para baixo). */
  sunDirection: Vector3;
  /** Névoa: a padrão serve para mapas fechados; mar aberto usa menos. */
  fogDensity?: number;
  /** Nome base das luzes (o editor e outros sistemas procuram por nome). */
  name: string;
}

export const DEFAULT_FOG = 0.0042;

export function applyAtmosphere(scene: Scene, tint: AtmosphereTint) {
  scene.clearColor = new Color4(tint.sky.r, tint.sky.g, tint.sky.b, 1);
  scene.fogMode = Scene.FOGMODE_EXP2;
  scene.fogDensity = tint.fogDensity ?? DEFAULT_FOG;
  scene.fogColor = tint.sky;
  scene.ambientColor = Color3.Lerp(new Color3(0.34, 0.34, 0.3), tint.bounce, 0.25);

  const hemi = new HemisphericLight(`ambient-${tint.name}`, new Vector3(0, 1, 0), scene);
  hemi.intensity = 0.95;
  hemi.diffuse = Color3.Lerp(new Color3(1, 0.98, 0.92), tint.sky, 0.15);
  hemi.groundColor = tint.bounce;
  const sun = new DirectionalLight(`sun-${tint.name}`, tint.sunDirection, scene);
  sun.intensity = 1.5;
  sun.diffuse = tint.sun;
  return { hemi, sun };
}
