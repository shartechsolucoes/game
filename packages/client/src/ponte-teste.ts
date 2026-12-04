// Página de teste: pontes de pedra de exemplo (sem servidor), para conferir o modelo de StoneBridge.ts.
// Abra /ponte-teste.html; arraste para girar, roda para aproximar.
import { Engine } from '@babylonjs/core/Engines/engine';
import { Scene } from '@babylonjs/core/scene';
import { ArcRotateCamera } from '@babylonjs/core/Cameras/arcRotateCamera';
import { HemisphericLight } from '@babylonjs/core/Lights/hemisphericLight';
import { DirectionalLight } from '@babylonjs/core/Lights/directionalLight';
import { Vector3 } from '@babylonjs/core/Maths/math.vector';
import { Color3, Color4 } from '@babylonjs/core/Maths/math.color';
import { MeshBuilder } from '@babylonjs/core/Meshes/meshBuilder';
import { StandardMaterial } from '@babylonjs/core/Materials/standardMaterial';
import { STONE_RISE, STONE_SAMPLE, woodBridgeDug, type DugEdit, type LevelLayout } from '@ambar/shared';
import { updateStoneBridges } from './game/StoneBridge.ts';

const canvas = document.getElementById('c') as HTMLCanvasElement;
const engine = new Engine(canvas, true);
const scene = new Scene(engine);
scene.clearColor = new Color4(0.56, 0.77, 0.91, 1);
const cam = new ArcRotateCamera('cam', -1.1, 1.2, 26, new Vector3(7, 1, 0), scene);
cam.attachControl(canvas, true);
cam.wheelPrecision = 20;
new HemisphericLight('hemi', new Vector3(0.2, 1, 0.1), scene).intensity = 0.7;
const sun = new DirectionalLight('sun', new Vector3(-0.5, -1, 0.6), scene);
sun.intensity = 0.95;

const mat = (r: number, g: number, b: number) => {
  const m = new StandardMaterial(`m${r}${g}${b}`, scene);
  m.diffuseColor = new Color3(r, g, b);
  m.specularColor = Color3.Black();
  return m;
};
const water = MeshBuilder.CreateGround('agua', { width: 80, height: 80 }, scene);
water.position.y = -2.2;
water.material = mat(0.35, 0.6, 0.75);
for (const [x, w] of [
  [-10, 20],
  [24, 20],
]) {
  const bank = MeshBuilder.CreateBox('margem', { width: w, height: 3, depth: 80 }, scene);
  bank.position.set(x, -1.5, -10);
  bank.material = mat(0.42, 0.66, 0.3);
}

/** Mesmas pinceladas que planStoneBridge grava (pisos `level` e mureta), num chão plano em y = 0. */
function bridge(group: string, ax: number, az: number, len: number, hump: number, R = 1.7): DugEdit[] {
  const n = Math.ceil(len / STONE_SAMPLE);
  const dug: DugEdit[] = [];
  let prev: number | undefined;
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    let q = Math.round((hump * Math.sin(Math.PI * t)) / STONE_RISE) * STONE_RISE;
    if (prev !== undefined) q = Math.max(prev - STONE_RISE, Math.min(prev + STONE_RISE, q));
    prev = q;
    const x = ax + (len * i) / n;
    dug.push({ x, z: az, y: q, radius: R, kind: 'level', group });
    for (const side of [-1, 1]) dug.push({ x, z: az + side * R * 0.85, y: q + 0.82, radius: 0.6, kind: 'add', group });
  }
  return dug;
}

/** Pontes de madeira e suspensa: as mesmas caixas que o editor grava (woodBridgeDug), com o fundo em y = -2,2. */
const wood = (group: string, z: number, len: number, o: Parameters<typeof woodBridgeDug>[4]) =>
  woodBridgeDug({ x: 0, z }, { x: len, z }, 0, 0, o, () => -2.2).dug.map((d) => ({ ...d, group }));

const dug = [
  ...bridge('ponte-a', 0, 0, 10, 2.5),
  ...bridge('ponte-b', 0, 14, 6, 2.5, 1.3),
  ...wood('ponte-madeira-a', -10, 14, { material: 'wood', halfWidth: 1.2, hump: 0, pillars: true, parapet: true }),
  ...wood('ponte-madeira-b', -20, 14, { material: 'wood', halfWidth: 1, hump: 1, pillars: false, parapet: true }),
  ...wood('ponte-corda-a', -30, 14, { material: 'rope', halfWidth: 1 }),
];
updateStoneBridges(scene, { dug } as unknown as LevelLayout);
engine.runRenderLoop(() => scene.render());
window.addEventListener('resize', () => engine.resize());
(window as unknown as { __cam: ArcRotateCamera }).__cam = cam;
