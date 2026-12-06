// Subterra (Camada 2): a caverna desenhada com o mesmo terreno de voxels da Camada 1, lendo o teto de rocha
// (heightmap.ceilingData). Sem céu, sol, mar, grama nem malha de longe: névoa escura, ambiente fraco, uma lanterna
// que segue a câmera e o brilho próprio da rocha (fungos, veios de âmbar, lava; ver CaveMaterial.ts).
import { Color3, Color4 } from '@babylonjs/core/Maths/math.color';
import { Vector3 } from '@babylonjs/core/Maths/math.vector';
import { HemisphericLight } from '@babylonjs/core/Lights/hemisphericLight';
import { PointLight } from '@babylonjs/core/Lights/pointLight';
import { Scene } from '@babylonjs/core/scene';
import {
  LAYER_CEILING,
  SUBTERRA,
  SUBTERRA_LAYER,
  buildLayout,
  ceilingHeight,
  groundHeight,
  portalClearance,
  portalFloor,
  type LevelLayout,
} from '@ambar/shared';
import { rebuildLevel1Terrain, setVoxelFloorScene } from './Level1.ts';
import { createEditedProps } from './Props.ts';
import { createPortalVisual } from './Portal.ts';

/** Cor da névoa e do fundo: quase preto, um pouco azulado (o fundo da caverna some no escuro). */
const CAVE_FOG = new Color3(0.06, 0.065, 0.085);
/** Névoa: a ~40 m metade sumiu, a ~65 m quase tudo (o raio dos voxels na caverna é 90 m). */
const CAVE_FOG_DENSITY = 0.022;
/** Alcance (m) e cor da lanterna que acompanha a câmera. */
const LANTERN_RANGE = 26;
const LANTERN_COLOR = new Color3(1, 0.84, 0.62);
/** A lanterna fica um pouco acima e atrás dos olhos, para a sombra das paredes não sumir de frente. */
const LANTERN_OFFSET = new Vector3(0, 0.5, 0);

/** Monta a Subterra na cena e devolve o layout (o mesmo que o servidor usa para a física). */
export function buildSubterraLevel(scene: Scene): LevelLayout {
  const layout = buildLayout(SUBTERRA_LAYER);
  setVoxelFloorScene(scene);

  scene.clearColor = new Color4(CAVE_FOG.r, CAVE_FOG.g, CAVE_FOG.b, 1);
  scene.fogMode = Scene.FOGMODE_EXP2;
  scene.fogDensity = CAVE_FOG_DENSITY;
  scene.fogColor = CAVE_FOG;
  scene.ambientColor = new Color3(0.08, 0.08, 0.1);

  // Luz "de cima" fraca e fria, rebote de baixo morno: dá forma às paredes mesmo longe da lanterna.
  const hemi = new HemisphericLight('ambient-subterra', new Vector3(0, 1, 0), scene);
  hemi.intensity = 0.9;
  hemi.diffuse = new Color3(0.5, 0.56, 0.7);
  hemi.groundColor = new Color3(0.28, 0.22, 0.18);
  hemi.specular = Color3.Black();

  const lantern = new PointLight('lanterna', Vector3.Zero(), scene);
  lantern.diffuse = LANTERN_COLOR;
  lantern.specular = new Color3(0.2, 0.17, 0.12);
  lantern.intensity = 3;
  lantern.range = LANTERN_RANGE;
  scene.onBeforeRenderObservable.add(() => {
    const cam = scene.activeCamera;
    if (cam) lantern.position.copyFrom(cam.globalPosition).addInPlace(LANTERN_OFFSET);
  });

  // Brilho da lava iluminando a Fornalha (a rocha da poça já brilha sozinha, CaveMaterial).
  for (const [n, p] of SUBTERRA.lava.entries()) {
    const glow = new PointLight(`lava-luz-${n}`, new Vector3(p.x, groundHeight(layout, p.x, p.z) + 2, p.z), scene);
    glow.diffuse = new Color3(1, 0.42, 0.1);
    glow.specular = Color3.Black();
    glow.intensity = 3;
    glow.range = p.radius * 4 + 8;
  }

  rebuildLevel1Terrain(scene, layout);
  createEditedProps(scene, layout, (x, z) => Math.min(ceilingHeight(layout, x, z), LAYER_CEILING));
  for (const portal of layout.portals) {
    createPortalVisual(
      scene,
      portal.x,
      portal.z,
      portal.radius,
      portal.yaw,
      portalFloor(layout, portal.x, portal.z, portal.y),
      portalClearance(layout, portal.x, portal.z, portal.y),
    );
  }
  return layout;
}
