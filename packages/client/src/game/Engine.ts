import { Engine } from '@babylonjs/core/Engines/engine';
import type { AbstractEngine } from '@babylonjs/core/Engines/abstractEngine';
import { Scene } from '@babylonjs/core/scene';
import { UniversalCamera } from '@babylonjs/core/Cameras/universalCamera';
import { Vector3 } from '@babylonjs/core/Maths/math.vector';

export interface GameContext {
  engine: AbstractEngine;
  scene: Scene;
  camera: UniversalCamera;
  canvas: HTMLCanvasElement;
  /** Qual API gráfica está em uso. */
  backend: 'webgl' | 'webgpu';
}

/** WebGPU é opcional: abra o jogo com `?gpu=webgpu` (o padrão continua sendo WebGL). */
function wantsWebGpu(): boolean {
  return new URLSearchParams(location.search).get('gpu') === 'webgpu';
}

async function createEngine(
  canvas: HTMLCanvasElement,
): Promise<{ engine: AbstractEngine; backend: 'webgl' | 'webgpu' }> {
  if (wantsWebGpu()) {
    const { WebGPUEngine } = await import('@babylonjs/core/Engines/webgpuEngine');
    if (await WebGPUEngine.IsSupportedAsync) {
      const gpu = new WebGPUEngine(canvas, { stencil: true, antialias: true });
      await gpu.initAsync();
      return { engine: gpu, backend: 'webgpu' };
    }
    console.warn('WebGPU indisponível neste navegador; usando WebGL.');
  }
  return { engine: new Engine(canvas, true, { stencil: true, preserveDrawingBuffer: false }, true), backend: 'webgl' };
}

/** Cria o motor, a cena e a câmera em primeira pessoa. */
export async function createGame(canvas: HTMLCanvasElement): Promise<GameContext> {
  const { engine, backend } = await createEngine(canvas);
  const scene = new Scene(engine);
  scene.skipPointerMovePicking = true;

  const camera = new UniversalCamera('fps', new Vector3(0, 1.6, 0), scene);
  camera.inputs.clear(); // o controle é nosso (PlayerController)
  camera.minZ = 0.1;
  camera.maxZ = 1200; // visão de longe na ilha grande; minZ 0,1 mantém a precisão de profundidade
  camera.fov = 1.15;

  window.addEventListener('resize', () => engine.resize());
  return { engine, scene, camera, canvas, backend };
}
