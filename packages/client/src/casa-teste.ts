// Página temporária: monta uma casa de exemplo com o kit, para conferir o visual.
import { Engine } from '@babylonjs/core/Engines/engine';
import { Scene } from '@babylonjs/core/scene';
import { ArcRotateCamera } from '@babylonjs/core/Cameras/arcRotateCamera';
import { HemisphericLight } from '@babylonjs/core/Lights/hemisphericLight';
import { DirectionalLight } from '@babylonjs/core/Lights/directionalLight';
import { Vector3 } from '@babylonjs/core/Maths/math.vector';
import { Color3, Color4 } from '@babylonjs/core/Maths/math.color';
import { MeshBuilder } from '@babylonjs/core/Meshes/meshBuilder';
import { StandardMaterial } from '@babylonjs/core/Materials/standardMaterial';
import type { LevelLayout, PlacedPiece } from '@ambar/shared';
import { createPieces } from './game/Pieces.ts';

const canvas = document.getElementById('c') as HTMLCanvasElement;
const engine = new Engine(canvas, true);
const scene = new Scene(engine);
scene.clearColor = new Color4(0.56, 0.77, 0.91, 1);
const cam = new ArcRotateCamera('cam', -2.2, 1.15, 22, new Vector3(4, 2, 3), scene);
cam.attachControl(canvas, true);
new HemisphericLight('hemi', new Vector3(0.2, 1, 0.1), scene).intensity = 0.75;
const sun = new DirectionalLight('sun', new Vector3(-0.5, -1, 0.6), scene);
sun.intensity = 0.9;
const ground = MeshBuilder.CreateGround('g', { width: 60, height: 60 }, scene);
const gm = new StandardMaterial('gm', scene);
gm.diffuseColor = new Color3(0.42, 0.66, 0.3);
gm.specularColor = Color3.Black();
ground.material = gm;

const Q = Math.PI / 2;
const p = (kind: string, x: number, z: number, y: number, yaw = 0): PlacedPiece => ({ kind, x, z, y, yaw });
const pieces: PlacedPiece[] = [];
const F = 0.3; // topo do alicerce
const W = F + 0.2; // topo do piso = base das paredes
const R = W + 2.8; // topo das paredes
for (const x of [1, 3]) {
  for (const z of [1, 3, 5]) pieces.push(p('houseFoundation', x, z, 0), p('houseFloor', x, z, F));
}
pieces.push(
  p('houseWall', 1, 0, W),
  p('houseDoor', 3, 0, W),
  p('houseWindow', 1, 6, W),
  p('houseWall', 3, 6, W),
  p('houseWindow', 0, 1, W, Q),
  p('houseWall', 0, 3, W, Q),
  p('houseWall', 0, 5, W, Q),
  p('houseWall', 4, 1, W, Q),
  p('houseWindow', 4, 3, W, 3 * Q),
  p('houseWall', 4, 5, W, Q),
);
for (const [x, z] of [
  [0, 0],
  [4, 0],
  [0, 6],
  [4, 6],
])
  pieces.push(p('houseColumn', x, z, W));
for (const z of [1, 3, 5]) pieces.push(p('houseRoof', 1, z, R, 3 * Q), p('houseRoof', 3, z, R, Q));
pieces.push(
  p('houseGable', 1, 0, R, 0),
  p('houseGable', 3, 0, R, 2 * Q),
  p('houseGable', 1, 6, R, 0),
  p('houseGable', 3, 6, R, 2 * Q),
);

// Mirante ao lado: escada até um deck no alto, com cerca e colunas.
pieces.push(p('houseFloor', 9, 5, 0), p('houseFloor', 9, 3, 0), p('houseStairs', 9, 5, 0.2, 0));
for (const x of [9, 11]) pieces.push(p('houseFloor', x, 1, 3));
pieces.push(p('houseFloor', 11, 3, 3));
for (const [x, z] of [
  [8, 0],
  [10, 0],
  [12, 0],
  [12, 4],
  [10, 4],
])
  pieces.push(p('houseColumn', x, z, 0.2), p('houseBeam', x === 12 ? 12 : x + 1, z, 0.2, x === 12 ? Q : 0));
pieces.push(
  p('houseRailing', 9, 0, 3.2),
  p('houseRailing', 11, 0, 3.2),
  p('houseRailing', 12, 1, 3.2, Q),
  p('houseRailing', 12, 3, 3.2, Q),
  p('houseRailing', 11, 4, 3.2),
  p('houseRailing', 8, 1, 3.2, Q),
);

const layout = { pieces } as unknown as LevelLayout;
createPieces(scene, layout, () => null);
engine.runRenderLoop(() => scene.render());
window.addEventListener('resize', () => engine.resize());
(window as unknown as { __cam: ArcRotateCamera }).__cam = cam;
