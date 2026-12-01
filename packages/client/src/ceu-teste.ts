// Página temporária: Camada 1 sem servidor, para conferir o céu e a luz em várias horas (?hora=20).
import { Engine } from '@babylonjs/core/Engines/engine';
import { Scene } from '@babylonjs/core/scene';
import { UniversalCamera } from '@babylonjs/core/Cameras/universalCamera';
import { Vector3 } from '@babylonjs/core/Maths/math.vector';
import { groundHeight } from '@ambar/shared';
import { buildLevel1 } from './game/Level1.ts';

const canvas = document.getElementById('c') as HTMLCanvasElement;
const engine = new Engine(canvas, true);
const scene = new Scene(engine);
const params = new URLSearchParams(location.search);
const x = Number(params.get('x') ?? 0);
const z = Number(params.get('z') ?? 0);
const cam = new UniversalCamera('cam', new Vector3(x, 0, z), scene);
cam.minZ = 0.1;
cam.maxZ = 1200;
cam.fov = 1.15;
cam.attachControl(canvas, true);
const layout = buildLevel1(scene);
cam.position.y = groundHeight(layout, x, z) + Number(params.get('alt') ?? 1.6);
cam.rotation.y = Number(params.get('yaw') ?? 0);
cam.rotation.x = Number(params.get('pitch') ?? -0.1);
(window as unknown as { cam: UniversalCamera }).cam = cam;
(window as unknown as { layout: unknown }).layout = layout;
engine.runRenderLoop(() => scene.render());
window.addEventListener('resize', () => engine.resize());
