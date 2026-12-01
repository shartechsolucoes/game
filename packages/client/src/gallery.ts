// Galeria de desenvolvimento: mostra os modelos gerados por código lado a lado (abra /models.html?group=trees|rocks|misc).
import '@babylonjs/core/Meshes/instancedMesh';
import { ArcRotateCamera } from '@babylonjs/core/Cameras/arcRotateCamera';
import { Color3, Color4 } from '@babylonjs/core/Maths/math.color';
import { DirectionalLight } from '@babylonjs/core/Lights/directionalLight';
import { Engine } from '@babylonjs/core/Engines/engine';
import { HemisphericLight } from '@babylonjs/core/Lights/hemisphericLight';
import { MeshBuilder } from '@babylonjs/core/Meshes/meshBuilder';
import { Scene } from '@babylonjs/core/scene';
import { StandardMaterial } from '@babylonjs/core/Materials/standardMaterial';
import { TransformNode } from '@babylonjs/core/Meshes/transformNode';
import { Vector3 } from '@babylonjs/core/Maths/math.vector';
import { TREE_KINDS, createTreeMesh } from './game/Trees.ts';
import { ROCK_KINDS, rockMesh } from './game/Rocks.ts';
import { createPortalVisual } from './game/Portal.ts';
import { addPieceInstance } from './game/Pieces.ts';
import { Spider } from './game/Spider.ts';
import { Snake } from './game/Snake.ts';
import { buildLevel2 } from './game/Level2.ts';

const canvas = document.getElementById('c') as HTMLCanvasElement;
const engine = new Engine(canvas, true, { preserveDrawingBuffer: true, stencil: true });
const scene = new Scene(engine);
scene.clearColor = new Color4(0.62, 0.78, 0.9, 1);

const hemi = new HemisphericLight('h', new Vector3(0, 1, 0), scene);
hemi.intensity = 0.8;
hemi.groundColor = new Color3(0.5, 0.42, 0.36);
const sun = new DirectionalLight('s', new Vector3(-0.5, -1, -0.45), scene);
sun.intensity = 1.2;

const ground = MeshBuilder.CreateGround('g', { width: 120, height: 60 }, scene);
const gm = new StandardMaterial('gm', scene);
gm.diffuseColor = new Color3(0.86, 0.72, 0.5);
gm.specularColor = Color3.Black();
ground.material = gm;
if (new URLSearchParams(location.search).get('group') === 'island') ground.setEnabled(false);

const group = new URLSearchParams(location.search).get('group') ?? 'trees';
let center: Vector3;
let radius: number;
const spiders: Spider[] = [];
const snakes: Snake[] = [];

if (group === 'trees') {
  TREE_KINDS.forEach((kind, i) => {
    const m = createTreeMesh(scene, kind);
    const holder = new TransformNode(`t${i}`, scene);
    holder.position.set((i - (TREE_KINDS.length - 1) / 2) * 7.5, 0, 0);
    m.createInstance(`ti${i}`).parent = holder;
  });
  center = new Vector3(0, 4, 0);
  radius = 34;
} else if (group === 'rocks') {
  ROCK_KINDS.filter((k) => k !== 'pile').forEach((kind, i, arr) => {
    const m = rockMesh(scene, kind as Exclude<(typeof ROCK_KINDS)[number], 'pile'>);
    const holder = new TransformNode(`r${i}`, scene);
    holder.position.set((i - (arr.length - 1) / 2) * 5, 0, 0);
    holder.scaling.set(3.6, 3.4, 3.6);
    m.createInstance(`ri${i}`).parent = holder;
  });
  center = new Vector3(0, 1.5, 0);
  radius = 16;
} else if (group === 'island') {
  buildLevel2(scene, 1);
  center = new Vector3(0, 0, -10);
  radius = 190;
} else {
  createPortalVisual(scene, -9, 0, 2.2, 0, 0);
  const w = new TransformNode('wall', scene);
  w.position.set(-3, 0, 0);
  addPieceInstance(scene, 'wall', w);
  const sp = new Spider(scene, 'sp', 1.4);
  sp.root.position.set(2.5, 0, 0);
  spiders.push(sp);
  const sn = new Snake(scene, 'sn', 1.4);
  sn.root.position.set(7, 0, 0);
  snakes.push(sn);
  center = new Vector3(-1, 1.5, 0);
  radius = 17;
}
(window as unknown as { __cam: unknown }).__cam = null;

const cam = new ArcRotateCamera('cam', -Math.PI / 2 + 0.25, 1.2, radius, center, scene);
cam.attachControl(canvas, true);
(window as unknown as { __cam: unknown }).__cam = cam;
cam.wheelPrecision = 20;
const q = new URLSearchParams(location.search);
if (q.get('alpha')) cam.alpha = Number(q.get('alpha'));
if (q.get('beta')) cam.beta = Number(q.get('beta'));
if (q.get('r')) cam.radius = Number(q.get('r'));
if (q.get('tx')) cam.target = new Vector3(Number(q.get('tx')), Number(q.get('ty') ?? 1.5), 0);

engine.runRenderLoop(() => {
  const dt = engine.getDeltaTime() / 1000;
  for (const s of spiders) s.update(dt, q.get('walk') ? 2.5 : 0);
  for (const s of snakes) s.update(dt, q.get('walk') ? 2.5 : 0);
  scene.render();
});
window.addEventListener('resize', () => engine.resize());
