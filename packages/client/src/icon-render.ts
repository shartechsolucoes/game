// Só desenvolvimento: renderiza as miniaturas do editor (public/assets/icons) a partir dos modelos e salva pelo
// endpoint /__icon do Vite (plugin em vite.config.ts). Abra /icons.html com o servidor de dev rodando.
import '@babylonjs/loaders/glTF/2.0/glTFLoader';
import '@babylonjs/loaders/glTF/2.0/Extensions/EXT_texture_webp';
import '@babylonjs/core/Meshes/instancedMesh';
import { ArcRotateCamera } from '@babylonjs/core/Cameras/arcRotateCamera';
import { Color3, Color4 } from '@babylonjs/core/Maths/math.color';
import { DirectionalLight } from '@babylonjs/core/Lights/directionalLight';
import { Engine } from '@babylonjs/core/Engines/engine';
import { HemisphericLight } from '@babylonjs/core/Lights/hemisphericLight';
import { importarModelo as ImportMeshAsync } from './game/importarModelo.ts';
import { Scene } from '@babylonjs/core/scene';
import { Vector3 } from '@babylonjs/core/Maths/math.vector';
import { Mesh } from '@babylonjs/core/Meshes/mesh';
import { CreateScreenshotAsync } from '@babylonjs/core/Misc/screenshotTools';
import { PROPS } from '@ambar/shared';
import { iconUrl } from './ui/TreePicker.ts';

interface Job {
  name: string;
  url: string;
  /** Altura (m) em que o modelo aparece na miniatura, só para enquadrar. */
  height: number;
}

const JOBS: Job[] = [
  // Prévia do jogador na tela de entrada (só esta, com ?only=jogador).
  { name: 'jogador-vanguarda.png', url: '/assets/camada1/models/mage.glb', height: 1.8 },
  { name: 'tree-arbusto-denso.png', url: '/assets/meshy/arbusto-denso.glb', height: 2 },
  { name: 'tree-sentinela.png', url: '/assets/meshy/sentinela.glb', height: 6 },
  { name: 'creature-lagarto-brasa.png', url: '/assets/meshy/lagarto-brasa.glb', height: 1 },
  ...[
    'rochaExtra',
    'cristalEsmeralda',
    'muroParede',
    'muroSegmento',
    'muroPedra',
    'cactoDourado',
    'circuloMusgo',
    'ambarCristais',
  ]
    .filter((key) => PROPS[key])
    .map((key) => {
      const p = PROPS[key];
      return {
        name: iconUrl('prop', key).split('/').pop() ?? '',
        url: `/assets/${p.dir ?? 'props'}/${p.file}.glb`,
        height: p.baseScale,
      };
    }),
];

const out = document.getElementById('out') as HTMLDivElement;
const canvas = document.getElementById('c') as HTMLCanvasElement;
const engine = new Engine(canvas, true, { preserveDrawingBuffer: true, stencil: true, alpha: true });

async function render(job: Job): Promise<Blob> {
  const scene = new Scene(engine);
  scene.clearColor = new Color4(0, 0, 0, 0);
  const hemi = new HemisphericLight('h', new Vector3(0, 1, 0), scene);
  hemi.intensity = 0.9;
  const sun = new DirectionalLight('s', new Vector3(-0.6, -1, -0.4), scene);
  sun.intensity = 1.1;
  sun.diffuse = new Color3(1, 0.97, 0.9);

  const result = await ImportMeshAsync(job.url, scene);
  const root = result.meshes[0];
  const meshes = result.meshes.filter((m): m is Mesh => m instanceof Mesh && m.getTotalVertices() > 0);
  const holder = root;
  holder.position.setAll(0);
  const { min, max } = holder.getHierarchyBoundingVectors(true);
  const h = Math.max(0.01, max.y - min.y);
  holder.scaling.scaleInPlace(job.height / h);
  holder.computeWorldMatrix(true);
  const b = holder.getHierarchyBoundingVectors(true);
  const center = b.min.add(b.max).scale(0.5);
  holder.position.subtractInPlace(new Vector3(center.x, b.min.y, center.z));
  holder.computeWorldMatrix(true);
  void meshes;

  const radius = Math.max(b.max.x - b.min.x, b.max.y - b.min.y, b.max.z - b.min.z) * 1.1;
  const cam = new ArcRotateCamera('cam', -Math.PI / 4, 1.12, radius * 1.4, new Vector3(0, job.height * 0.45, 0), scene);
  cam.fov = 0.6;
  scene.activeCamera = cam;
  const data = await CreateScreenshotAsync(engine, cam, { width: 256, height: 256 });
  scene.dispose();
  const bin = atob(data.split(',')[1]);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new Blob([bytes], { type: 'image/png' });
}

async function run() {
  canvas.width = 256;
  canvas.height = 256;
  engine.setSize(256, 256);
  const only = new URLSearchParams(location.search).get('only');
  const list = only ? JOBS.filter((j) => j.name.includes(only)) : JOBS;
  for (const job of list) {
    const line = document.createElement('p');
    line.textContent = `${job.name} …`;
    out.append(line);
    try {
      const blob = await render(job);
      const res = await fetch(`/__icon?name=${encodeURIComponent(job.name)}`, { method: 'POST', body: blob });
      line.textContent = `${job.name}: ${res.ok ? 'salvo' : 'falhou ' + res.status}`;
    } catch (err) {
      line.textContent = `${job.name}: erro ${(err as Error).message}`;
      console.error(job.name, err);
    }
  }
  const done = document.createElement('p');
  done.textContent = 'Pronto.';
  out.append(done);
  (window as unknown as { __done: boolean }).__done = true;
}

void run();
