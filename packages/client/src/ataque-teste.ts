// Página de teste sem servidor: a animação de ataque quadro a quadro, numa folha de fotos por personagem e vista.
// /ataque-teste.html?acao=attack|throw|zap|cast|buff&quem=matreus,arqueiro,mago&vista=frente,lado,costas
//   &t=0,0.09,0.15 (instantes em s) &vel=6 (correndo) &mira=-0.5 (rad, negativo para cima) &antes=1 (golpes já dados:
//   com 1, a folha mostra a volta do machado). O título vira "pronto" quando a folha está completa.
import { Engine } from '@babylonjs/core/Engines/engine';
import { Scene } from '@babylonjs/core/scene';
import { ArcRotateCamera } from '@babylonjs/core/Cameras/arcRotateCamera';
import { HemisphericLight } from '@babylonjs/core/Lights/hemisphericLight';
import { DirectionalLight } from '@babylonjs/core/Lights/directionalLight';
import { Vector3 } from '@babylonjs/core/Maths/math.vector';
import { Color3, Color4 } from '@babylonjs/core/Maths/math.color';
import { MeshBuilder } from '@babylonjs/core/Meshes/meshBuilder';
import { StandardMaterial } from '@babylonjs/core/Materials/standardMaterial';
import '@babylonjs/loaders/glTF/2.0/Extensions/EXT_texture_webp';
import { Character, loadCharacterTemplate, type OneShot } from './game/CharacterModel.ts';

const W = 230;
const H = 260;
const STEP = 1 / 60;
const MODELS: Record<string, string> = {
  matreus: '/assets/personagens/matreus.glb',
  arqueiro: '/assets/personagens/arqueiro.glb',
  mago: '/assets/camada1/models/mage.glb',
};
// O personagem olha para +Z: de frente, a câmera fica em +Z (um pouco de lado); de lado, à direita dele.
const VIEWS: Record<string, number> = { frente: Math.PI / 2 - 0.35, lado: 0, costas: -Math.PI / 2 };

const q = new URLSearchParams(location.search);
const list = (key: string, fallback: string) => (q.get(key) ?? fallback).split(',');
const action = (q.get('acao') ?? 'attack') as OneShot;
const times = list('t', '0,0.04,0.09,0.12,0.15,0.18,0.22,0.34,0.5').map(Number);
const speed = Number(q.get('vel') ?? 0);
const names = list('quem', 'matreus,arqueiro,mago');
const views = list('vista', 'frente,lado');

const canvas = document.getElementById('c') as HTMLCanvasElement;
canvas.width = W;
canvas.height = H;
canvas.style.display = 'none';
const engine = new Engine(canvas, true, { preserveDrawingBuffer: true });
const scene = new Scene(engine);
scene.useConstantAnimationDeltaTime = true;
scene.clearColor = new Color4(0.56, 0.72, 0.86, 1);
const cam = new ArcRotateCamera('cam', 0, 1.35, 5.2, new Vector3(0, 1, 0), scene);
cam.fov = 0.5;
new HemisphericLight('h', new Vector3(0.2, 1, 0.1), scene).intensity = 0.9;
new DirectionalLight('s', new Vector3(-0.5, -1, -0.6), scene).intensity = 1.6;
const ground = MeshBuilder.CreateGround('g', { width: 30, height: 30 }, scene);
const groundMat = new StandardMaterial('gm', scene);
groundMat.diffuseColor = new Color3(0.4, 0.6, 0.3);
groundMat.specularColor = Color3.Black();
ground.material = groundMat;

const sheet = document.createElement('canvas');
sheet.width = W * times.length;
sheet.height = H * names.length * views.length;
const ctx = sheet.getContext('2d')!;
ctx.fillStyle = '#fff';
ctx.font = 'bold 15px system-ui';
document.body.append(sheet);

let row = 0;
for (const name of names) {
  const template = await loadCharacterTemplate(scene, MODELS[name]);
  if (!template) continue;
  for (const view of views) {
    const c = new Character(scene, template, `${name}-${view}`, 1.8, true);
    if (action === 'attack') c.hold('axe');
    c.setAim(Number(q.get('mira') ?? 0));
    cam.alpha = VIEWS[view];
    const step = (frames: number) => {
      for (let i = 0; i < frames; i++) {
        c.update(STEP, speed);
        scene.render();
      }
    };
    step(1);
    await scene.whenReadyAsync();
    step(40);
    for (let i = 0; i < Number(q.get('antes') ?? 0); i++) {
      c.attack();
      step(15);
    }
    c.play(action);
    let frame = 0;
    times.forEach((t, col) => {
      const until = Math.round(t / STEP);
      step(until - frame);
      frame = until;
      ctx.drawImage(canvas, col * W, row * H);
      ctx.fillText(`${name} ${view} ${t.toFixed(2)}s`, col * W + 6, row * H + 18);
    });
    c.dispose();
    row++;
  }
}
document.title = 'pronto';
