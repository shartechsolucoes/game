import { Color3 } from '@babylonjs/core/Maths/math.color';
import type { Mesh } from '@babylonjs/core/Meshes/mesh';
import { MeshBuilder } from '@babylonjs/core/Meshes/meshBuilder';
import { Quaternion, Vector3 } from '@babylonjs/core/Maths/math.vector';
import type { Scene } from '@babylonjs/core/scene';
import { jitterRadial, paint, paintedTreeMaterials, softPaint } from './Trees.ts';

export type CactusKind = 'cactus' | 'saguaro' | 'agave' | 'prickly' | 'palm';

const GREEN = new Color3(0.28, 0.62, 0.3);
const GREEN_DARK = new Color3(0.2, 0.5, 0.26);
const LIME = new Color3(0.5, 0.76, 0.3);
const PINK = new Color3(0.82, 0.2, 0.6);
const GOLD = new Color3(0.92, 0.66, 0.2);

/** Coluna arredondada de cacto: tronco facetado de 8 lados e uma cúpula no topo. `y` é a base. */
function column(
  scene: Scene,
  rng: () => number,
  x: number,
  y: number,
  z: number,
  h: number,
  d: number,
  color: Color3,
): Mesh[] {
  const body = MeshBuilder.CreateCylinder(
    'cactus-col',
    { diameterBottom: d, diameterTop: d * 0.92, height: h, tessellation: 8 },
    scene,
  );
  body.position.set(x, y + h / 2, z);
  paint(body, color, 0.2, rng);
  const cap = MeshBuilder.CreateSphere('cactus-cap', { diameter: d * 0.92, segments: 6 }, scene);
  cap.scaling.y = 0.7;
  cap.position.set(x, y + h, z);
  paint(cap, color, 0.2, rng);
  return [body, cap];
}

/** Flor em estrela: pétalas finas saindo do ponto, abertas para fora e para cima. */
function flower(scene: Scene, rng: () => number, at: Vector3, color: Color3, petals = 6, len = 0.55): Mesh[] {
  const parts: Mesh[] = [];
  for (let i = 0; i < petals; i++) {
    const a = (i / petals) * Math.PI * 2;
    const dir = new Vector3(Math.sin(a) * 0.8, 0.9, Math.cos(a) * 0.8).normalize();
    const petal = MeshBuilder.CreateCylinder(
      'cactus-petal',
      { diameterBottom: 0.2, diameterTop: 0, height: len, tessellation: 4 },
      scene,
    );
    petal.rotationQuaternion = Quaternion.FromUnitVectorsToRef(Vector3.Up(), dir, new Quaternion());
    petal.position = at.add(dir.scale(len / 2));
    paint(petal, color, 0.2, rng);
    parts.push(petal);
  }
  return parts;
}

/** Braço do saguaro: segmento que sai para o lado e depois sobe, com a ponta em cúpula. */
function arm(scene: Scene, rng: () => number, side: number, y: number, reach: number, rise: number): Mesh[] {
  const parts: Mesh[] = [];
  const out = MeshBuilder.CreateCylinder('saguaro-arm-out', { diameter: 0.55, height: reach, tessellation: 8 }, scene);
  out.rotation.z = Math.PI / 2;
  out.position.set(side * (reach / 2), y, 0);
  paint(out, GREEN, 0.2, rng);
  parts.push(out, ...column(scene, rng, side * reach, y - 0.27, 0, rise, 0.55, GREEN));
  return parts;
}

/** Segmento reto entre dois pontos: cilindro afunilado de poucos lados, deitado na direção do trecho. */
function segment(scene: Scene, from: Vector3, to: Vector3, d0: number, d1: number, flat: number, sides: number) {
  const dir = to.subtract(from);
  const len = dir.length();
  const m = MeshBuilder.CreateCylinder(
    'palm-seg',
    { diameterBottom: d0, diameterTop: d1, height: len, tessellation: sides },
    scene,
  );
  m.scaling.z = flat;
  m.rotationQuaternion = Quaternion.FromUnitVectorsToRef(Vector3.Up(), dir.normalize(), new Quaternion());
  m.position = from.add(to).scale(0.5);
  return m;
}

/** Palmeira: tronco levemente curvo em gomos, copa de folhas arqueadas e cocos. Base em y=0, cerca de 8 m. */
function palmParts(scene: Scene, rng: () => number): Mesh[] {
  const parts: Mesh[] = [];
  const materials = paintedTreeMaterials(scene); // estilo pintado: casca e folhas com textura, luz suave
  const TRUNK = new Color3(0.58, 0.43, 0.29);
  const TRUNK_DARK = new Color3(0.47, 0.34, 0.23);
  const segs = 6;
  const step = 7.4 / segs;
  let p = new Vector3(0, 0, 0);
  for (let s = 0; s < segs; s++) {
    const tilt = 0.03 + s * 0.035;
    const next = p.add(new Vector3(Math.sin(tilt) * step, Math.cos(tilt) * step, 0));
    const seg = segment(scene, p, next, 0.62 - s * 0.05, 0.56 - s * 0.05, 1, 12);
    softPaint(seg, s % 2 ? TRUNK_DARK : TRUNK);
    seg.material = materials.bark;
    parts.push(seg);
    p = next;
  }
  const crown = p;
  for (let k = 0; k < 12; k++) {
    const a = k * 0.55 + rng() * 0.2;
    const lift = 0.55 + (k % 3) * 0.28;
    const out = (t: number) => new Vector3(Math.sin(a) * Math.sin(t), Math.cos(t), Math.cos(a) * Math.sin(t));
    const mid = crown.add(out(lift).scale(2.3));
    const tip = mid.add(out(lift + 1.0).scale(2.0));
    const tone = rng();
    const green = new Color3(0.16 + tone * 0.1, 0.5 + tone * 0.14, 0.2 + tone * 0.05);
    const f1 = segment(scene, crown, mid, 1.5, 1.4, 0.16, 10);
    const f2 = segment(scene, mid, tip, 1.4, 0.06, 0.16, 10);
    // Folha lisa com fios pintados ao longo dela (a textura das agulhas lembra as tiras da folha da palmeira).
    for (const f of [f1, f2]) {
      softPaint(f, green.scale(1.25));
      f.material = materials.needles;
    }
    parts.push(f1, f2);
  }
  for (let k = 0; k < 3; k++) {
    const nut = MeshBuilder.CreateSphere('palm-nut', { diameter: 0.45, segments: 4 }, scene);
    nut.position.set(crown.x + Math.sin(k * 2.1) * 0.35, crown.y - 0.3, Math.cos(k * 2.1) * 0.35);
    paint(nut, new Color3(0.42, 0.28, 0.14), 0.1, rng);
    nut.material = materials.bark;
    parts.push(nut);
  }
  return parts;
}

/** Cactos e agave do conjunto de referência. Base em y=0, de 2 a 6 m de altura. */
export function cactusParts(scene: Scene, rng: () => number, kind: CactusKind): Mesh[] {
  if (kind === 'palm') return palmParts(scene, rng);
  const parts: Mesh[] = [];
  if (kind === 'cactus') {
    // Três colunas de alturas diferentes, cada uma com uma flor magenta no topo.
    const cols: [number, number, number, number][] = [
      [0, 0, 4.4, 1.5],
      [1.0, 0.35, 2.8, 1.1],
      [-0.9, -0.3, 2.1, 0.95],
    ];
    for (const [x, z, h, d] of cols) {
      parts.push(...column(scene, rng, x, 0, z, h, d, GREEN));
      parts.push(...flower(scene, rng, new Vector3(x, h + d * 0.3, z), PINK));
    }
  } else if (kind === 'saguaro') {
    parts.push(...column(scene, rng, 0, 0, 0, 6.2, 0.95, GREEN_DARK));
    parts.push(...arm(scene, rng, 1, 2.6, 1.2, 1.9));
    parts.push(...arm(scene, rng, -1, 3.6, 1.0, 1.4));
    parts.push(...flower(scene, rng, new Vector3(0, 6.6, 0), GOLD, 7, 0.45));
    parts.push(...flower(scene, rng, new Vector3(1.2, 4.75, 0), GOLD, 5, 0.3));
    parts.push(...flower(scene, rng, new Vector3(-1.0, 5.0, 0), GOLD, 5, 0.3));
  } else if (kind === 'agave') {
    // Rosa de folhas longas e pontudas, azul-esverdeadas, abertas em leque.
    const leaves = 16;
    for (let i = 0; i < leaves; i++) {
      const a = i * 2.4 + rng() * 0.3;
      const tilt = 0.45 + (i % 4) * 0.28 + rng() * 0.15; // do vertical
      const len = 1.5 + rng() * 1.0 + (i % 4 === 0 ? 0.8 : 0);
      const dir = new Vector3(Math.sin(a) * Math.sin(tilt), Math.cos(tilt), Math.cos(a) * Math.sin(tilt)).normalize();
      const leaf = MeshBuilder.CreateCylinder(
        'agave-leaf',
        { diameterBottom: 0.5, diameterTop: 0, height: len, tessellation: 4 },
        scene,
      );
      leaf.scaling.z = 0.35;
      leaf.rotationQuaternion = Quaternion.FromUnitVectorsToRef(Vector3.Up(), dir, new Quaternion());
      leaf.position = dir.scale(len / 2).add(new Vector3(0, 0.1, 0));
      const t = rng();
      paint(leaf, new Color3(0.16 + t * 0.12, 0.5 + t * 0.12, 0.5 + t * 0.08), 0.3, rng);
      parts.push(leaf);
    }
  } else {
    // Cacto de gomos: pilha de blocos arredondados, laterais mais baixas e botões redondos no alto.
    const lump = (x: number, y: number, z: number, r: number, sy: number) => {
      const m = MeshBuilder.CreateIcoSphere('prickly-lump', { radius: r, subdivisions: 1, flat: true }, scene);
      m.scaling.y = sy;
      m.position.set(x, y, z);
      jitterRadial(m, 0.22);
      paint(m, LIME, 0.3, rng);
      parts.push(m);
    };
    lump(0, 0.9, 0, 0.9, 1.15);
    lump(0, 2.3, 0, 0.75, 1.2);
    lump(0, 3.5, 0, 0.6, 1.1);
    lump(0, 4.35, 0, 0.32, 1);
    lump(1.0, 0.7, 0.3, 0.6, 1.2);
    lump(1.1, 1.7, 0.3, 0.45, 1.1);
    lump(1.1, 2.4, 0.3, 0.24, 1);
    lump(-0.95, 0.6, -0.3, 0.55, 1.1);
    lump(-1.0, 1.5, -0.3, 0.4, 1.1);
    lump(-1.0, 2.1, -0.3, 0.22, 1);
  }
  return parts;
}
