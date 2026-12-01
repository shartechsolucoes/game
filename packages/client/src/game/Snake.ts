import '@babylonjs/core/Meshes/instancedMesh';
import { Color3 } from '@babylonjs/core/Maths/math.color';
import { Mesh } from '@babylonjs/core/Meshes/mesh';
import { MeshBuilder } from '@babylonjs/core/Meshes/meshBuilder';
import type { Scene } from '@babylonjs/core/scene';
import { StandardMaterial } from '@babylonjs/core/Materials/standardMaterial';
import { TransformNode } from '@babylonjs/core/Meshes/transformNode';
import { createRng } from '@ambar/shared';
import { paint } from './Trees.ts';

/** Quantos anéis tem o corpo (cauda = 0, cabeça = N-1) e quantos formam a espiral enrolada no chão. */
const N = 30;
const COIL = 21;
const COIL_RADIUS = 0.55;
const STEP = 0.16;

/** Tons facetados azul, anil e verde-água, como na referência. */
const SCALE_TONES = [new Color3(0.27, 0.34, 0.85), new Color3(0.22, 0.58, 0.72), new Color3(0.36, 0.3, 0.72)];

interface SnakeTemplates {
  rings: Mesh[];
  head: Mesh;
  tongue: Mesh;
}

const cache = new WeakMap<Scene, SnakeTemplates>();

function finish(mesh: Mesh, mat: StandardMaterial): Mesh {
  mesh.material = mat;
  mesh.useVertexColors = true;
  mesh.hasVertexAlpha = false;
  mesh.isVisible = false;
  mesh.isPickable = false;
  return mesh;
}

function templates(scene: Scene): SnakeTemplates {
  const found = cache.get(scene);
  if (found) return found;
  const rng = createRng(5);
  const mat = new StandardMaterial('snake-mat', scene);
  mat.diffuseColor = Color3.White();
  mat.specularColor = Color3.Black();
  mat.maxSimultaneousLights = 6;

  // Anéis: icosferas de poucas faces, cada face com um tom (muito contraste = escamas).
  const rings = SCALE_TONES.map((tone, k) => {
    const m = MeshBuilder.CreateIcoSphere(`snake-ring${k}`, { radius: 0.5, subdivisions: 2, flat: true }, scene);
    paint(m, tone, 0.7, rng);
    return finish(m, mat);
  });

  const parts: Mesh[] = [];
  const head = MeshBuilder.CreateSphere('snake-head', { diameter: 0.34, segments: 7 }, scene);
  head.scaling.set(0.95, 0.7, 1.55);
  head.position.set(0, 0, 0.1);
  paint(head, new Color3(0.3, 0.38, 0.92), 0.4, rng);
  parts.push(head);
  const snout = MeshBuilder.CreateBox('snake-snout', { width: 0.12, height: 0.08, depth: 0.1 }, scene);
  snout.position.set(0, -0.03, 0.33);
  paint(snout, new Color3(0.8, 0.55, 0.5), 0.1, rng);
  parts.push(snout);
  for (const side of [-1, 1]) {
    const eye = MeshBuilder.CreateSphere('snake-eye', { diameter: 0.07, segments: 5 }, scene);
    eye.scaling.set(0.6, 1, 1.5);
    eye.position.set(side * 0.13, 0.05, 0.16);
    paint(eye, new Color3(0.45, 0.95, 0.8), 0.1, rng);
    parts.push(eye);
  }
  const headMesh = finish(Mesh.MergeMeshes(parts, true, true)!, mat);
  headMesh.name = 'snake-head';

  // Língua preta bifurcada, apontada para +Z a partir de z = 0.
  const tparts: Mesh[] = [];
  const stem = MeshBuilder.CreateBox('snake-tongue-stem', { width: 0.015, height: 0.015, depth: 0.2 }, scene);
  stem.position.z = 0.1;
  paint(stem, new Color3(0.05, 0.05, 0.07), 0, rng);
  tparts.push(stem);
  for (const side of [-1, 1]) {
    const fork = MeshBuilder.CreateBox('snake-tongue-fork', { width: 0.012, height: 0.012, depth: 0.12 }, scene);
    fork.rotation.y = side * 0.45;
    fork.position.set(side * 0.03, 0, 0.25);
    paint(fork, new Color3(0.05, 0.05, 0.07), 0, rng);
    tparts.push(fork);
  }
  const tongue = finish(Mesh.MergeMeshes(tparts, true, true)!, mat);
  tongue.name = 'snake-tongue';

  const t = { rings, head: headMesh, tongue };
  cache.set(scene, t);
  return t;
}

/** Posição de cada anel: espiral enrolada no chão com o pescoço erguido (parada) ou corpo ondulando em linha (andando). */
function coilPose(i: number, lift: number, out: { x: number; y: number; z: number }) {
  if (i < COIL) {
    const a = (i - COIL + 1) * (STEP / COIL_RADIUS); // o último anel da espiral fica em a = 0, na frente (+Z)
    out.x = Math.sin(a) * COIL_RADIUS;
    out.z = Math.cos(a) * COIL_RADIUS;
    out.y = 0.13 + i * 0.006;
    return;
  }
  // Pescoço em S: sobe, vindo da borda da espiral para perto do centro, e se inclina para a frente.
  const t = (i - COIL + 1) / (N - COIL);
  out.x = Math.sin(t * Math.PI * 1.2) * 0.12;
  out.z = COIL_RADIUS * (1 - 0.75 * t) + Math.sin(t * Math.PI) * 0.18 + lift * t * t;
  out.y = 0.13 + 0.13 + t * 1.0;
}

/**
 * Cobra low poly de escamas facetadas azuis e verde-água (referência: cobra enrolada de pescoço erguido), feita por
 * código com anéis instanciados. Parada fica enrolada com o pescoço erguido e a língua piscando; andando, estica e
 * ondula. `root` fica no chão, de frente para +Z.
 */
export class Snake {
  readonly root: TransformNode;
  private rings: { node: Mesh | ReturnType<Mesh['createInstance']>; r: number }[] = [];
  private head: TransformNode;
  private tongue: ReturnType<Mesh['createInstance']>;
  private moving = 0;
  private walk = 0;
  private attackT = 0;
  private time = Math.random() * 10;
  private tmp = { x: 0, y: 0, z: 0 };

  constructor(scene: Scene, name: string, scale = 1) {
    const t = templates(scene);
    this.root = new TransformNode(`${name}-root`, scene);
    this.root.scaling.setAll(scale);
    for (let i = 0; i < N - 1; i++) {
      // Cor por trecho (cauda verde-água, meio azul, pescoço anil), sem listras anel a anel.
      const zone = i < 9 ? 1 : i < 20 ? 0 : 2;
      const inst = t.rings[zone].createInstance(`${name}-ring${i}`);
      inst.parent = this.root;
      inst.isPickable = false;
      // Cauda fina, meio grosso e pescoço um pouco mais fino perto da cabeça.
      const f = Math.min(1, 0.55 + i / 16) * (i >= COIL ? Math.max(0.62, 0.95 - (i - COIL) * 0.04) : 1);
      this.rings.push({ node: inst, r: 0.2 * f });
    }
    this.head = new TransformNode(`${name}-head`, scene);
    this.head.parent = this.root;
    this.head.scaling.setAll(1.7); // cabeça bem maior que o pescoço, como na referência
    const headMesh = t.head.createInstance(`${name}-head-mesh`);
    headMesh.parent = this.head;
    headMesh.isPickable = false;
    this.tongue = t.tongue.createInstance(`${name}-tongue`);
    this.tongue.parent = this.head;
    this.tongue.position.z = 0.34;
    this.tongue.isPickable = false;
    this.update(0, 0);
  }

  /** Bote: o pescoço se estica para a frente. */
  attack() {
    this.attackT = 0.4;
  }

  /** `speed` em m/s. */
  update(dt: number, speed: number) {
    this.time += dt;
    this.moving += ((speed > 0.3 ? 1 : 0) - this.moving) * Math.min(1, dt * 6);
    this.walk += dt * Math.min(speed, 4) * 2.4;
    this.attackT = Math.max(0, this.attackT - dt);
    const atk = this.attackT > 0 ? Math.sin((this.attackT / 0.4) * Math.PI) : 0;
    const m = this.moving;
    const p = this.tmp;
    let hx = 0;
    let hy = 0;
    let hz = 0;
    let px = 0;
    let pz = 0;
    for (let i = 0; i < N; i++) {
      coilPose(i, atk * 1.2, p);
      // Pose esticada: linha para trás da cabeça (que fica em z = 0.3), ondulando para os lados.
      const back = (N - 1 - i) * STEP * 0.9;
      const sx = Math.sin(back * 3.2 - this.walk * 3) * 0.22 * (0.4 + (back / (N * STEP)) * 0.8);
      const sz = 0.3 - back;
      const sy = 0.12 + (i > N - 6 ? (i - (N - 6)) * 0.03 : 0);
      const x = p.x * (1 - m) + sx * m + Math.sin(this.time * 1.5 + i * 0.2) * 0.015 * (1 - m);
      const y = p.y * (1 - m) + sy * m;
      const z = p.z * (1 - m) + sz * m;
      if (i < N - 1) {
        const ring = this.rings[i];
        ring.node.position.set(x, y, z);
        const sc = ring.r * 2;
        ring.node.scaling.set(sc, sc * 0.9, sc * 1.15);
      } else {
        hx = x;
        hy = y;
        hz = z;
      }
      if (i === N - 2) {
        px = x;
        pz = z;
      }
    }
    this.head.position.set(hx, hy, hz);
    // Olha para a frente; andando, segue a direção do último trecho do corpo.
    const dirYaw = Math.atan2(hx - px, hz - pz);
    this.head.rotation.y = dirYaw * m + Math.sin(this.time * 0.8) * 0.25 * (1 - m);
    this.head.rotation.x = 0.55 + atk * 0.15 - m * 0.4;
    // Língua piscando.
    const flick = Math.max(0, Math.sin(this.time * 9));
    this.tongue.scaling.z = 0.2 + flick * 0.8;
  }

  dispose() {
    this.root.dispose(false, false);
  }
}
