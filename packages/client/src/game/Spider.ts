import '@babylonjs/core/Meshes/instancedMesh';
import { Color3 } from '@babylonjs/core/Maths/math.color';
import { Mesh } from '@babylonjs/core/Meshes/mesh';
import { MeshBuilder } from '@babylonjs/core/Meshes/meshBuilder';
import type { Scene } from '@babylonjs/core/scene';
import { StandardMaterial } from '@babylonjs/core/Materials/standardMaterial';
import { TransformNode } from '@babylonjs/core/Meshes/transformNode';
import { createRng } from '@ambar/shared';
import { paint } from './Trees.ts';

const CREAM = new Color3(1, 0.95, 0.84);
const GREY = new Color3(0.52, 0.52, 0.58);
const NAVY = new Color3(0.1, 0.13, 0.32);
const RING = new Color3(0.86, 0.56, 0.42);

/** Altura do corpo (m) em que as pernas se prendem, e as dimensões dos dois segmentos de perna. */
const HIP_Y = 0.6;
const UPPER = 0.58;
const UPPER_TILT = 1.0; // do vertical, para fora (rad)
const LOWER_TILT = 2.7;

interface SpiderTemplates {
  body: Mesh;
  upper: Mesh;
  lower: Mesh;
  lowerLength: number;
}

const cache = new WeakMap<Scene, SpiderTemplates>();

function vertexMaterial(scene: Scene, name: string): StandardMaterial {
  const mat = new StandardMaterial(name, scene);
  mat.diffuseColor = Color3.White();
  mat.specularColor = Color3.Black();
  mat.maxSimultaneousLights = 6;
  return mat;
}

function finish(mesh: Mesh, mat: StandardMaterial): Mesh {
  mesh.material = mat;
  mesh.useVertexColors = true;
  mesh.hasVertexAlpha = false;
  mesh.isVisible = false;
  mesh.isPickable = false;
  return mesh;
}

/** Segmento de perna: cilindro afunilado de 5 lados, de y=0 (junta) a y=length, com a ponta cinza no fim. */
function legSegment(
  scene: Scene,
  name: string,
  length: number,
  r0: number,
  r1: number,
  tip: number,
  rng: () => number,
) {
  const parts: Mesh[] = [];
  const main = MeshBuilder.CreateCylinder(
    `${name}-a`,
    { diameterBottom: r0 * 2, diameterTop: r1 * 2, height: length - tip, tessellation: 5 },
    scene,
  );
  main.position.y = (length - tip) / 2;
  paint(main, CREAM, 0.15, rng);
  parts.push(main);
  if (tip > 0) {
    const t = MeshBuilder.CreateCylinder(
      `${name}-b`,
      { diameterBottom: r1 * 0.7, diameterTop: r0 * 2 * (r1 / r0), height: tip, tessellation: 5 },
      scene,
    );
    t.position.y = length - tip / 2;
    paint(t, GREY, 0.15, rng);
    parts.push(t);
  }
  return Mesh.MergeMeshes(parts, true, true)!;
}

function templates(scene: Scene): SpiderTemplates {
  const found = cache.get(scene);
  if (found) return found;
  const rng = createRng(99);
  const mat = vertexMaterial(scene, 'spider-mat');

  const parts: Mesh[] = [];
  const sphere = (
    name: string,
    d: number,
    sx: number,
    sy: number,
    sz: number,
    x: number,
    y: number,
    z: number,
    c: Color3,
    seg = 8,
  ) => {
    const m = MeshBuilder.CreateSphere(name, { diameter: d, segments: seg }, scene);
    m.scaling.set(sx, sy, sz);
    m.position.set(x, y, z);
    paint(m, c, 0.12, rng);
    parts.push(m);
  };
  // Cefalotórax redondo e abdômen maior atrás, como na referência.
  sphere('spider-head', 1.08, 1, 0.82, 1, 0, 0.64, 0.28, CREAM, 9);
  sphere('spider-abdomen', 1.1, 0.95, 0.9, 1.2, 0, 0.8, -0.6, CREAM, 10);
  // Olhos grandes com aro alaranjado e dois pequenos nas laterais.
  for (const side of [-1, 1]) {
    const ring = MeshBuilder.CreateCylinder('spider-ring', { diameter: 0.54, height: 0.07, tessellation: 10 }, scene);
    ring.rotation.x = Math.PI / 2;
    ring.position.set(side * 0.22, 0.72, 0.7);
    paint(ring, RING, 0.1, rng);
    parts.push(ring);
    sphere('spider-eye', 0.4, 1, 1, 0.8, side * 0.22, 0.72, 0.72, NAVY, 7);
    sphere('spider-eye-small', 0.11, 1, 1, 1, side * 0.42, 0.66, 0.6, NAVY, 6);
    // Quelíceras cinza e palpos curtos na frente.
    const fang = MeshBuilder.CreateBox('spider-fang', { width: 0.1, height: 0.2, depth: 0.1 }, scene);
    fang.position.set(side * 0.12, 0.4, 0.78);
    paint(fang, GREY, 0.1, rng);
    parts.push(fang);
    const palp = MeshBuilder.CreateCylinder(
      'spider-palp',
      { diameterBottom: 0.15, diameterTop: 0.1, height: 0.36, tessellation: 5 },
      scene,
    );
    palp.rotation.x = 1.0;
    palp.position.set(side * 0.3, 0.35, 0.74);
    paint(palp, CREAM, 0.12, rng);
    parts.push(palp);
  }
  const body = finish(Mesh.MergeMeshes(parts, true, true)!, mat);
  body.name = 'spider-body';

  // O segundo segmento tem o comprimento que leva a ponta exatamente ao chão.
  const kneeY = HIP_Y + UPPER * Math.cos(UPPER_TILT);
  const lowerLength = kneeY / -Math.cos(LOWER_TILT);
  const upper = finish(legSegment(scene, 'spider-upper', UPPER, 0.15, 0.1, 0, rng), mat);
  const lower = finish(legSegment(scene, 'spider-lower', lowerLength, 0.1, 0.06, lowerLength * 0.3, rng), mat);
  upper.name = 'spider-upper';
  lower.name = 'spider-lower';

  const t = { body, upper, lower, lowerLength };
  cache.set(scene, t);
  return t;
}

interface Leg {
  hip: TransformNode;
  knee: TransformNode;
  side: number;
  baseYaw: number;
  phase: number;
}

/**
 * Aranha low poly (referência: aranha-saltadora creme com olhos grandes), feita por código: corpo, oito pernas
 * de dois segmentos com a ponta cinza, andando em passo alternado. `root` fica no chão, de frente para +Z.
 */
export class Spider {
  readonly root: TransformNode;
  private body: TransformNode;
  private legs: Leg[] = [];
  private walk = 0;
  private moving = 0;
  private attackT = 0;
  private time = Math.random() * 10;

  constructor(scene: Scene, name: string, scale = 1) {
    const t = templates(scene);
    this.root = new TransformNode(`${name}-root`, scene);
    this.root.scaling.setAll(scale);
    this.body = new TransformNode(`${name}-body`, scene);
    this.body.parent = this.root;
    const bodyMesh = t.body.createInstance(`${name}-mesh`);
    bodyMesh.parent = this.body;
    bodyMesh.isPickable = false;

    const fan = [0.75, 0.28, -0.28, -0.75]; // abertura de cada par, da frente para trás
    const hipZ = [0.32, 0.14, -0.04, -0.22];
    for (let i = 0; i < 4; i++) {
      for (const side of [1, -1]) {
        const hip = new TransformNode(`${name}-hip${i}${side}`, scene);
        hip.parent = this.body;
        hip.position.set(side * 0.3, HIP_Y, hipZ[i]);
        const upper = t.upper.createInstance(`${name}-up${i}${side}`);
        upper.parent = hip;
        upper.isPickable = false;
        const knee = new TransformNode(`${name}-knee${i}${side}`, scene);
        knee.parent = hip;
        knee.position.y = UPPER;
        const lower = t.lower.createInstance(`${name}-lo${i}${side}`);
        lower.parent = knee;
        lower.isPickable = false;
        const baseYaw = side * fan[i] * -1 + (side > 0 ? 0 : 0);
        this.legs.push({ hip, knee, side, baseYaw, phase: (i % 2) + (side > 0 ? 0 : 1) });
        hip.rotation.set(0, baseYaw, -side * UPPER_TILT);
        knee.rotation.z = -side * (LOWER_TILT - UPPER_TILT);
      }
    }
  }

  /** Toca o ataque: o corpo avança e as pernas da frente se erguem. */
  attack() {
    this.attackT = 0.45;
  }

  /** `speed` em m/s: parada respira, andando alterna as pernas. */
  update(dt: number, speed: number) {
    this.time += dt;
    this.moving += ((speed > 0.3 ? 1 : 0) - this.moving) * Math.min(1, dt * 8);
    this.walk += dt * Math.min(speed, 4) * 3.2;
    this.attackT = Math.max(0, this.attackT - dt);
    const atk = this.attackT > 0 ? Math.sin((this.attackT / 0.45) * Math.PI) : 0;

    this.body.position.y = Math.sin(this.time * 2) * 0.012 + Math.abs(Math.sin(this.walk)) * 0.03 * this.moving;
    this.body.position.z = atk * 0.35;
    this.body.rotation.x = -atk * 0.25;

    for (const leg of this.legs) {
      const ph = this.walk * 2 + leg.phase * Math.PI;
      const swing = Math.sin(ph) * 0.3 * this.moving;
      const lift = Math.max(0, Math.cos(ph)) * 0.35 * this.moving;
      const front = Math.abs(leg.baseYaw) > 0.5 && leg.baseYaw * leg.side < 0 ? 1 : 0;
      leg.hip.rotation.y = leg.baseYaw + swing;
      leg.hip.rotation.z = -leg.side * (UPPER_TILT - lift - atk * 0.7 * front);
      leg.knee.rotation.z = -leg.side * (LOWER_TILT - UPPER_TILT + lift * 0.8);
    }
  }

  dispose() {
    this.root.dispose(false, false);
  }
}
