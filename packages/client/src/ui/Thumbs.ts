// Miniaturas do editor geradas no próprio jogo: quando o PNG de um item (public/assets/icons) não carrega, renderiza o
// modelo 3D numa cena fora da tela e usa a imagem no lugar. Cada miniatura é gerada uma vez e fica em cache.
import '@babylonjs/loaders/glTF/2.0/glTFLoader';
import '@babylonjs/loaders/glTF/2.0/Extensions/EXT_texture_webp';
import '@babylonjs/core/Meshes/instancedMesh';
import { ArcRotateCamera } from '@babylonjs/core/Cameras/arcRotateCamera';
import { Color3, Color4 } from '@babylonjs/core/Maths/math.color';
import { DirectionalLight } from '@babylonjs/core/Lights/directionalLight';
import { Engine } from '@babylonjs/core/Engines/engine';
import { HemisphericLight } from '@babylonjs/core/Lights/hemisphericLight';
import { importarModelo as ImportMeshAsync } from '../game/importarModelo.ts';
import { Scene } from '@babylonjs/core/scene';
import { Vector3 } from '@babylonjs/core/Maths/math.vector';
import { PROPS } from '@ambar/shared';
import { NATURE_MODELS } from '../game/NatureModels.ts';
import { MESHY_CREATURES } from '../game/MeshyCreature.ts';
import { iconUrl } from './TreePicker.ts';

interface Source {
  url: string;
  /** Altura (m) do modelo na miniatura. */
  height: number;
  /** Ângulo horizontal da câmera (radianos). Padrão: diagonal. */
  alpha?: number;
}

/** Imagem do menu (nome do arquivo, ex.: prop-muro-parede.png) -> modelo que ela mostra. */
const SOURCES = new Map<string, Source>();
const fileOf = (path: string) => path.split(/[/?#]/).filter(Boolean).pop() ?? '';
for (const key of Object.keys(PROPS)) {
  const p = PROPS[key];
  SOURCES.set(fileOf(iconUrl('prop', key)), { url: `/assets/${p.dir ?? 'props'}/${p.file}.glb`, height: p.baseScale });
}
for (const [kind, spec] of Object.entries(NATURE_MODELS)) {
  SOURCES.set(fileOf(iconUrl('tree', kind)), { url: `/assets/${spec.files[0]}.glb`, height: spec.height });
}
for (const c of MESHY_CREATURES) {
  SOURCES.set(`creature-${c.file}.png`, { url: `/assets/meshy/${c.file}.glb`, height: c.height });
}

SOURCES.set('piece-coluna.png', { url: '/assets/meshy/pilastra.glb', height: 3 });
SOURCES.set('piece-bloco.png', { url: '/assets/meshy/bloco-pedra.glb', height: 1 });

const SIZE = 256;
let engine: Engine | null = null;
let thumbCanvas: HTMLCanvasElement | null = null;
const cache = new Map<string, Promise<string>>();
/** Uma renderização por vez: a cena de miniatura é única. */
let queue: Promise<unknown> = Promise.resolve();

function getEngine(): Engine {
  if (!engine) {
    const canvas = document.createElement('canvas');
    canvas.width = SIZE;
    canvas.height = SIZE;
    thumbCanvas = canvas;
    engine = new Engine(canvas, true, { preserveDrawingBuffer: true, stencil: true, alpha: true });
  }
  return engine;
}

async function renderThumb(src: Source): Promise<string> {
  console.info('[miniatura] gerando', src.url);
  const eng = getEngine();
  eng.setSize(SIZE, SIZE);
  const scene = new Scene(eng);
  scene.clearColor = new Color4(0, 0, 0, 0);
  const hemi = new HemisphericLight('h', new Vector3(0, 1, 0), scene);
  hemi.intensity = 0.9;
  const sun = new DirectionalLight('s', new Vector3(-0.6, -1, -0.4), scene);
  sun.intensity = 1.1;
  sun.diffuse = new Color3(1, 0.97, 0.9);
  try {
    const result = await ImportMeshAsync(src.url, scene);
    const root = result.meshes[0];
    const { min, max } = root.getHierarchyBoundingVectors(true);
    root.scaling.scaleInPlace(src.height / Math.max(0.01, max.y - min.y));
    root.computeWorldMatrix(true);
    const b = root.getHierarchyBoundingVectors(true);
    const center = b.min.add(b.max).scale(0.5);
    root.position.subtractInPlace(new Vector3(center.x, b.min.y, center.z));
    root.computeWorldMatrix(true);
    const radius = Math.max(b.max.x - b.min.x, b.max.y - b.min.y, b.max.z - b.min.z) * 1.1;
    const cam = new ArcRotateCamera(
      'cam',
      src.alpha ?? -Math.PI / 4,
      1.12,
      radius * 1.7,
      new Vector3(0, src.height * 0.5, 0),
      scene,
    );
    cam.fov = 0.6;
    cam.radius = radius * 1.7;
    scene.activeCamera = cam;
    // Renderiza um quadro direto e lê o canvas (sem esperar quadro de animação, que trava em aba escondida).
    await scene.whenReadyAsync();
    scene.render();
    const shot = thumbCanvas!.toDataURL('image/png');
    console.info('[miniatura] pronta', src.url, shot.length);
    return shot;
  } catch (err) {
    console.error('[miniatura] falhou', src.url, err);
    throw err;
  } finally {
    scene.dispose();
  }
}

/** Miniatura (data URL) do modelo de um caminho de ícone; gera na primeira vez. */
export function thumbFor(path: string): Promise<string> | null {
  const src = SOURCES.get(fileOf(path));
  if (!src) {
    console.warn('[miniatura] sem modelo para', path);
    return null;
  }
  let pending = cache.get(path);
  if (!pending) {
    const job = queue.then(() => renderThumb(src));
    queue = job.catch(() => undefined); // uma falha não trava as próximas
    pending = job;
    cache.set(path, pending);
  }
  return pending;
}

/** Renderiza um modelo .glb qualquer (ex.: o personagem da tela inicial) e devolve a imagem como data URL. */
export function previewModel(url: string, height: number, alpha?: number): Promise<string> {
  const job = queue.then(() => renderThumb({ url, height, alpha }));
  queue = job.catch(() => undefined);
  return job;
}

/** Quando uma miniatura não carrega, gera pelo modelo e troca a imagem. Chame uma vez ao iniciar o editor. */
export function installThumbFallback(): void {
  document.addEventListener(
    'error',
    (e) => {
      const img = e.target;
      if (!(img instanceof HTMLImageElement)) return;
      if (img.dataset.thumb || !SOURCES.has(fileOf(img.getAttribute('src') ?? ''))) return;
      img.dataset.thumb = '1';
      // Só gera quando o item aparece na tela (menu do editor aberto). Antes gerava tudo ao entrar no jogo, com o
      // painel escondido: dezenas de modelos pesados de uma vez, e o jogo travava.
      thumbObserver ??= new IntersectionObserver((entries) => {
        for (const entry of entries) {
          if (!entry.isIntersecting) continue;
          const el = entry.target as HTMLImageElement;
          thumbObserver!.unobserve(el);
          const src = el.getAttribute('src') ?? '';
          const pending = thumbFor(src);
          pending?.then((url) => (el.src = url)).catch((err) => console.warn('Miniatura não gerada', src, err));
        }
      });
      thumbObserver.observe(img);
    },
    true,
  );
}

let thumbObserver: IntersectionObserver | null = null;
