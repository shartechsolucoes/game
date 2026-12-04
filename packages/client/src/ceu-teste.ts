// Página temporária: Camada 1 sem entrar no jogo, para conferir o céu e a luz em várias horas (?hora=20). Com ?editado=1
// carrega as edições salvas (pinceladas, modelos, trilhas) do servidor, sem precisar de login. ?estrada=x0,z0,x1,z1
// esculpe uma trilha reta como estrada (trailRoad.ts) só nesta página, sem gravar nada.
import { Engine } from '@babylonjs/core/Engines/engine';
import { Scene } from '@babylonjs/core/scene';
import { UniversalCamera } from '@babylonjs/core/Cameras/universalCamera';
import { Vector3 } from '@babylonjs/core/Maths/math.vector';
import {
  TRAIL_ROAD_SLOPE,
  buildLayout,
  getLayerCustom,
  groundHeight,
  setLayerCustom,
  trailRoadStrokes,
} from '@ambar/shared';
import { buildLevel1 } from './game/Level1.ts';
import { createEditedProps } from './game/Props.ts';
import { refreshTrails } from './game/Trails.ts';
import { serverUrl } from './net/Network.ts';

const canvas = document.getElementById('c') as HTMLCanvasElement;
const engine = new Engine(canvas, true);
const scene = new Scene(engine);
const params = new URLSearchParams(location.search);
const road = params.get('estrada')?.split(',').map(Number);
const edited = params.get('editado') === '1' || !!road;
if (params.get('editado') === '1')
  setLayerCustom(1, await fetch(`${serverUrl()}/api/layer-custom/1`).then((r) => r.json()));
if (road && road.length === 4 && road.every(Number.isFinite)) {
  const [x0, z0, x1, z1] = road;
  const n = Math.max(2, Math.round(Math.hypot(x1 - x0, z1 - z0) / 1.5) + 1);
  const line = Array.from({ length: n }, (_, i) => ({
    x: x0 + ((x1 - x0) * i) / (n - 1),
    z: z0 + ((z1 - z0) * i) / (n - 1),
  }));
  const cur = getLayerCustom(1);
  const dug = trailRoadStrokes(buildLayout(1, { deferRelief: true }), line, {
    halfWidth: 1.1,
    maxSlope: Number(params.get('subida') ?? TRAIL_ROAD_SLOPE),
  });
  setLayerCustom(1, {
    ...cur,
    trails: [...(cur.trails ?? []), ...line.map((p) => ({ ...p, radius: 1.1, kind: 'tteste' }))],
    dug: [...(cur.dug ?? []), ...dug],
  });
}
const x = Number(params.get('x') ?? 0);
const z = Number(params.get('z') ?? 0);
const cam = new UniversalCamera('cam', new Vector3(x, 0, z), scene);
cam.minZ = 0.1;
cam.maxZ = 1200;
cam.fov = 1.15;
cam.attachControl(canvas, true);
const layout = buildLevel1(scene);
if (edited) {
  createEditedProps(scene, layout, () => 1e4);
  refreshTrails(scene, layout);
}
cam.position.y = groundHeight(layout, x, z) + Number(params.get('alt') ?? 1.6);
cam.rotation.y = Number(params.get('yaw') ?? 0);
cam.rotation.x = Number(params.get('pitch') ?? -0.1);
(window as unknown as { cam: UniversalCamera }).cam = cam;
(window as unknown as { layout: unknown }).layout = layout;
engine.runRenderLoop(() => scene.render());
window.addEventListener('resize', () => engine.resize());
