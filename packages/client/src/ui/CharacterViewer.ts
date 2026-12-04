// Personagem 3D da tela de inventário: cena própria num canvas pequeno, com a animação parada (idle)
// e giro arrastando o mouse. Só desenha enquanto o inventário está aberto.
import '@babylonjs/loaders/glTF/2.0/glTFLoader';
import '@babylonjs/loaders/glTF/2.0/Extensions/EXT_texture_webp';
import { ArcRotateCamera } from '@babylonjs/core/Cameras/arcRotateCamera';
import { Color3, Color4 } from '@babylonjs/core/Maths/math.color';
import { DirectionalLight } from '@babylonjs/core/Lights/directionalLight';
import { Engine } from '@babylonjs/core/Engines/engine';
import { HemisphericLight } from '@babylonjs/core/Lights/hemisphericLight';
import { Scene } from '@babylonjs/core/scene';
import { TransformNode } from '@babylonjs/core/Meshes/transformNode';
import { Vector3 } from '@babylonjs/core/Maths/math.vector';
import type { AbstractMesh } from '@babylonjs/core/Meshes/abstractMesh';
import type { AnimationGroup } from '@babylonjs/core/Animations/animationGroup';
import { importarModelo } from '../game/importarModelo.ts';

/** Modelo de cada classe (o mesmo do jogo: Vanguarda = matreus, Rastreador = arqueiro, as outras o mago). */
function modelFor(playerClass: string): string {
  if (playerClass === 'vanguard') return '/assets/personagens/matreus.glb';
  if (playerClass === 'tracker') return '/assets/personagens/arqueiro.glb';
  return '/assets/camada1/models/mage.glb';
}

const HEIGHT = 1.8;

export class CharacterViewer {
  readonly canvas = document.createElement('canvas');
  private engine: Engine | null = null;
  private scene: Scene | null = null;
  private pivot: TransformNode | null = null;
  private loaded: { url: string; meshes: AbstractMesh[]; groups: AnimationGroup[] } | null = null;
  private loading: string | null = null;
  private running = false;
  private drag: number | null = null;

  constructor() {
    this.canvas.className = 'inv-figure-3d';
    this.canvas.addEventListener('pointerdown', (e) => {
      this.drag = e.clientX;
      this.canvas.setPointerCapture(e.pointerId);
    });
    this.canvas.addEventListener('pointermove', (e) => {
      if (this.drag === null || !this.pivot) return;
      this.pivot.rotation.y -= (e.clientX - this.drag) * 0.012;
      this.drag = e.clientX;
    });
    const end = () => (this.drag = null);
    this.canvas.addEventListener('pointerup', end);
    this.canvas.addEventListener('pointercancel', end);
  }

  /** Mostra o personagem da classe e começa a desenhar. */
  show(playerClass: string) {
    this.ensureScene();
    this.running = true;
    void this.load(modelFor(playerClass));
  }

  /** Para de desenhar (o modelo fica carregado para a próxima vez). */
  hide() {
    this.running = false;
  }

  private ensureScene() {
    if (this.engine) return;
    const engine = new Engine(this.canvas, true, { alpha: true, stencil: false, preserveDrawingBuffer: false });
    const scene = new Scene(engine);
    scene.clearColor = new Color4(0, 0, 0, 0);
    const hemi = new HemisphericLight('h', new Vector3(0, 1, 0), scene);
    hemi.intensity = 0.75;
    hemi.groundColor = new Color3(0.14, 0.14, 0.18);
    const key = new DirectionalLight('k', new Vector3(-0.5, -0.8, 0.6), scene);
    key.intensity = 1.3;
    key.diffuse = new Color3(1, 0.88, 0.68);
    // Luz de contorno violeta por trás, no tom da interface.
    const rim = new DirectionalLight('r', new Vector3(0.4, -0.2, -1), scene);
    rim.intensity = 0.9;
    rim.diffuse = new Color3(0.75, 0.7, 1);
    const cam = new ArcRotateCamera('c', Math.PI / 2, 1.45, 4.6, new Vector3(0, HEIGHT * 0.5, 0), scene);
    cam.fov = 0.48;
    scene.activeCamera = cam;
    this.pivot = new TransformNode('pivot', scene);
    this.engine = engine;
    this.scene = scene;
    engine.runRenderLoop(() => {
      if (!this.running) return;
      const w = this.canvas.clientWidth;
      const h = this.canvas.clientHeight;
      if (w === 0 || h === 0) return;
      if (this.canvas.width !== w || this.canvas.height !== h) engine.setSize(w, h);
      scene.render();
    });
  }

  private async load(url: string) {
    const scene = this.scene;
    const pivot = this.pivot;
    if (!scene || !pivot || this.loaded?.url === url || this.loading === url) return;
    this.loading = url;
    const result = await importarModelo(url, scene);
    if (this.loading !== url) {
      // Outra classe foi pedida enquanto este carregava.
      result.meshes.forEach((m) => m.dispose());
      result.animationGroups.forEach((g) => g.dispose());
      return;
    }
    this.loading = null;
    if (this.loaded) {
      this.loaded.groups.forEach((g) => g.dispose());
      this.loaded.meshes.forEach((m) => m.dispose());
    }
    const root = result.meshes[0];
    if (!root) return;
    root.parent = pivot;
    pivot.rotation.y = 0;
    const { min, max } = root.getHierarchyBoundingVectors(true);
    root.scaling.scaleInPlace(HEIGHT / Math.max(0.01, max.y - min.y));
    root.computeWorldMatrix(true);
    const b = root.getHierarchyBoundingVectors(true);
    const center = b.min.add(b.max).scale(0.5);
    root.position.subtractInPlace(new Vector3(center.x, b.min.y, center.z));
    // Parado respirando: o clipe idle, se o modelo tiver; senão o primeiro, que o carregador já toca.
    const idle = result.animationGroups.find((g) => /idle|stand|breathe/i.test(g.name));
    if (idle) {
      result.animationGroups.forEach((g) => g.stop());
      idle.start(true);
    }
    this.loaded = { url, meshes: result.meshes, groups: result.animationGroups };
  }
}
