// Página de teste: a Subterra (Camada 2) sem servidor nem login, com câmera livre (WASD + mouse). Começa no Salão da
// Chegada; ?salao=Fornalha vai para um salão pelo nome (sem acento e sem maiúsculas também vale), ou ?x=..&z=..;
// ?alt=, ?yaw= e ?pitch= acertam a câmera. Em dev, window.cam e window.layout ficam no console.
import { Engine } from '@babylonjs/core/Engines/engine';
import { Scene } from '@babylonjs/core/scene';
import { UniversalCamera } from '@babylonjs/core/Cameras/universalCamera';
import { Vector3 } from '@babylonjs/core/Maths/math.vector';
import { SUBTERRA, groundHeight } from '@ambar/shared';
import { buildSubterraLevel } from './game/Subterra.ts';

const canvas = document.getElementById('c') as HTMLCanvasElement;
const engine = new Engine(canvas, true);
const scene = new Scene(engine);
const params = new URLSearchParams(location.search);
const plain = (s: string) =>
  s
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
const wanted = params.get('salao');
const hall = wanted ? SUBTERRA.saloes.find((s) => plain(s.nome).includes(plain(wanted))) : undefined;
const x = Number(params.get('x') ?? hall?.x ?? 0);
const z = Number(params.get('z') ?? hall?.z ?? 0);
const cam = new UniversalCamera('cam', new Vector3(x, 0, z), scene);
cam.minZ = 0.1;
cam.maxZ = 400;
cam.fov = 1.15;
cam.speed = 0.6;
cam.keysUp.push(87);
cam.keysDown.push(83);
cam.keysLeft.push(65);
cam.keysRight.push(68);
cam.attachControl(canvas, true);
const layout = buildSubterraLevel(scene);
cam.position.y = groundHeight(layout, x, z) + Number(params.get('alt') ?? 1.6);
cam.rotation.y = Number(params.get('yaw') ?? 0);
cam.rotation.x = Number(params.get('pitch') ?? -0.05);
(window as unknown as { cam: UniversalCamera }).cam = cam;
(window as unknown as { layout: unknown }).layout = layout;
engine.runRenderLoop(() => scene.render());
window.addEventListener('resize', () => engine.resize());
