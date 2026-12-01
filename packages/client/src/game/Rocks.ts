import '@babylonjs/core/Meshes/instancedMesh';
import { Color3 } from '@babylonjs/core/Maths/math.color';
import { Mesh } from '@babylonjs/core/Meshes/mesh';
import { MeshBuilder } from '@babylonjs/core/Meshes/meshBuilder';
import type { Scene } from '@babylonjs/core/scene';
import { StandardMaterial } from '@babylonjs/core/Materials/standardMaterial';
import { TransformNode } from '@babylonjs/core/Meshes/transformNode';
import { caveOffset, createRng, groundHeight, type LevelLayout } from '@ambar/shared';
import { itemTag } from './Props.ts';
import { jitterRadial, paint } from './Trees.ts';

/** Tipos de pedra do editor: a pilha original (modelo GLB) e as formações do deserto geradas por código. */
export const ROCK_KINDS = ['pile', 'arch', 'balance', 'wedge', 'pebbles', 'crystal', 'ruin', 'tower', 'hut'] as const;
export type RockKind = (typeof ROCK_KINDS)[number];
export const ROCK_LABELS: Record<RockKind, string> = {
  pile: 'Pilha de pedras',
  arch: 'Arco de pedra',
  balance: 'Pedra em equilíbrio',
  wedge: 'Pedra furada',
  pebbles: 'Pedras pequenas',
  crystal: 'Cristal de âmbar',
  ruin: 'Ruína antiga',
  tower: 'Torre de vigia',
  hut: 'Cabana',
};

export function rockKindOf(kind: string | undefined): RockKind {
  return (ROCK_KINDS as readonly string[]).includes(kind ?? '') ? (kind as RockKind) : 'pile';
}

/** Camadas do arenito: roxo-terra embaixo, rosa no meio, laranja no alto. */
const BASE = new Color3(0.58, 0.4, 0.4);
const MID = new Color3(0.74, 0.48, 0.42);
const TOP = new Color3(0.9, 0.6, 0.38);

const STONE = new Color3(0.8, 0.74, 0.62);
const STONE_DARK = new Color3(0.62, 0.6, 0.55);
const MOSS = new Color3(0.36, 0.52, 0.26);
const WOOD = new Color3(0.52, 0.36, 0.22);
const WOOD_DARK = new Color3(0.38, 0.26, 0.17);
const THATCH = new Color3(0.74, 0.58, 0.28);
const CRYSTAL = new Color3(0.35, 0.72, 1);
const CRYSTAL_LIGHT = new Color3(0.6, 0.9, 1);

const cache = new WeakMap<Scene, Map<RockKind, Mesh>>();

/**
 * Formações de arenito de 1 m de diâmetro e ~0,93 m de altura (a mesma escala da pilha: o editor estica
 * por raio e altura). Feitas de lajes facetadas empilhadas, cada camada num tom (roxo, rosa, laranja).
 */
function rockParts(scene: Scene, rng: () => number, kind: Exclude<RockKind, 'pile'>): Mesh[] {
  const parts: Mesh[] = [];
  /** Laje: prisma de 7 lados achatado, irregular, centrada em (x, y, z). */
  const slab = (x: number, y: number, z: number, w: number, h: number, d: number, c: Color3, rotZ = 0, rotY = 0) => {
    const m = MeshBuilder.CreateCylinder(
      'rock-slab',
      { diameter: 1, height: h, tessellation: 7, subdivisions: 1 },
      scene,
    );
    m.scaling.set(w, 1, d);
    m.rotation.set(0, rotY + rng() * 0.6, rotZ);
    m.position.set(x, y, z);
    jitterRadial(m, 0.22);
    paint(m, c, 0.3, rng);
    parts.push(m);
  };

  /** Bloco reto de pedra ou madeira, girado em Y. */
  const block = (x: number, y: number, z: number, w: number, h: number, d: number, c: Color3, rotY = 0) => {
    const m = MeshBuilder.CreateBox('rock-block', { width: w, height: h, depth: d }, scene);
    m.position.set(x, y, z);
    m.rotation.y = rotY;
    paint(m, c, 0.18, rng);
    parts.push(m);
  };
  /** Ponta de cristal: prisma de 5 lados que termina em ponta, inclinado. */
  const shard = (x: number, z: number, h: number, d: number, tilt: number, c: Color3) => {
    const m = MeshBuilder.CreateCylinder(
      'rock-shard',
      { diameterBottom: d, diameterTop: 0, height: h, tessellation: 5 },
      scene,
    );
    m.rotation.z = tilt;
    m.position.set(x + Math.sin(-tilt) * h * 0.1, 0.1 + h / 2, z);
    paint(m, c, 0.22, rng);
    parts.push(m);
  };

  if (kind === 'crystal') {
    slab(0, 0.05, 0, 0.95, 0.1, 0.8, BASE);
    shard(0, 0, 0.85, 0.42, 0, CRYSTAL);
    shard(0.28, 0.1, 0.55, 0.3, -0.28, CRYSTAL_LIGHT);
    shard(-0.26, -0.1, 0.48, 0.28, 0.3, CRYSTAL);
    shard(0.05, -0.28, 0.35, 0.22, 0.12, CRYSTAL_LIGHT);
    return parts;
  }
  if (kind === 'ruin') {
    // Muro quebrado, dois pilares de alturas diferentes e um bloco caído, com musgo em cima.
    block(0, 0.08, 0, 1, 0.16, 0.7, STONE_DARK);
    block(-0.28, 0.32, 0, 0.36, 0.5, 0.26, STONE);
    block(-0.28, 0.6, 0, 0.3, 0.1, 0.22, MOSS);
    block(0.3, 0.45, 0, 0.3, 0.76, 0.3, STONE, 0.1);
    block(0.3, 0.86, 0, 0.34, 0.1, 0.34, STONE_DARK, 0.1);
    block(0.02, 0.28, 0.02, 0.28, 0.3, 0.22, STONE_DARK, 0.4);
    block(-0.05, 0.2, 0.34, 0.32, 0.12, 0.2, STONE, -0.3);
    block(-0.28, 0.67, 0, 0.18, 0.06, 0.16, MOSS);
    return parts;
  }
  if (kind === 'tower') {
    // Torre de vigia de madeira: quatro pernas abertas, plataforma com guarda-corpo e telhado pontudo.
    for (const sx of [-1, 1])
      for (const sz of [-1, 1]) {
        const leg = MeshBuilder.CreateBox('rock-leg', { width: 0.08, height: 0.7, depth: 0.08 }, scene);
        leg.rotation.set(sz * -0.08, 0, sx * 0.08);
        leg.position.set(sx * 0.34, 0.35, sz * 0.34);
        paint(leg, WOOD_DARK, 0.15, rng);
        parts.push(leg);
      }
    block(0, 0.4, 0.38, 0.8, 0.04, 0.04, WOOD);
    block(0, 0.4, -0.38, 0.8, 0.04, 0.04, WOOD);
    block(0, 0.7, 0, 0.85, 0.05, 0.85, WOOD);
    for (const sx of [-1, 1]) block(sx * 0.4, 0.78, 0, 0.04, 0.1, 0.8, WOOD_DARK);
    block(0, 0.78, 0.4, 0.8, 0.1, 0.04, WOOD_DARK);
    block(0, 0.78, -0.4, 0.8, 0.1, 0.04, WOOD_DARK);
    const roof = MeshBuilder.CreateCylinder(
      'rock-roof',
      { diameterBottom: 1.25, diameterTop: 0, height: 0.3, tessellation: 4 },
      scene,
    );
    roof.rotation.y = Math.PI / 4;
    roof.position.set(0, 0.97, 0);
    paint(roof, new Color3(0.62, 0.3, 0.2), 0.15, rng);
    parts.push(roof);
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) block(sx * 0.36, 0.86, sz * 0.36, 0.05, 0.28, 0.05, WOOD_DARK);
    return parts;
  }
  if (kind === 'hut') {
    // Cabana: paredes de madeira, porta escura e telhado de palha de duas águas.
    block(0, 0.22, 0, 0.8, 0.44, 0.62, WOOD);
    block(0, 0.18, 0.32, 0.18, 0.32, 0.02, new Color3(0.2, 0.14, 0.1));
    const roof = MeshBuilder.CreateCylinder(
      'rock-thatch',
      { diameterBottom: 1.25, diameterTop: 0.1, height: 0.42, tessellation: 4 },
      scene,
    );
    roof.rotation.y = Math.PI / 4;
    roof.position.set(0, 0.65, 0);
    paint(roof, THATCH, 0.15, rng);
    parts.push(roof);
    return parts;
  }

  if (kind === 'arch') {
    // Dois pilares de lajes e uma verga por cima, com o vão no meio.
    slab(0, 0.08, 0, 1.0, 0.16, 0.8, BASE);
    for (const side of [-1, 1]) {
      slab(side * 0.34, 0.26, 0, 0.34, 0.22, 0.66, BASE);
      slab(side * 0.34, 0.44, 0, 0.32, 0.18, 0.62, MID);
      slab(side * 0.34, 0.6, 0, 0.34, 0.16, 0.64, MID);
    }
    slab(0, 0.75, 0, 1.0, 0.2, 0.68, MID, 0.05);
    slab(0.02, 0.88, 0, 0.74, 0.12, 0.5, TOP, -0.04);
  } else if (kind === 'balance') {
    // Torre de lajes que afina e termina numa laje larga que se projeta para o lado.
    slab(0, 0.1, 0, 0.95, 0.2, 0.85, BASE);
    slab(0.02, 0.27, 0, 0.62, 0.16, 0.56, BASE);
    slab(-0.02, 0.42, 0.02, 0.44, 0.18, 0.42, MID);
    slab(0.02, 0.58, 0, 0.4, 0.16, 0.38, MID);
    slab(0.12, 0.78, 0, 1.05, 0.26, 0.8, TOP, -0.12);
  } else if (kind === 'wedge') {
    // Arco baixo e largo, como a pedra furada da direita na referência.
    slab(0, 0.1, 0, 1.0, 0.2, 0.85, BASE);
    slab(-0.3, 0.3, 0, 0.3, 0.24, 0.62, MID);
    slab(0.3, 0.3, 0, 0.36, 0.24, 0.62, MID);
    slab(0, 0.52, 0, 0.96, 0.22, 0.7, MID, 0.07);
    slab(0.06, 0.7, 0, 0.7, 0.16, 0.52, TOP, -0.1);
  } else {
    // Pedras soltas de vários tamanhos, cada uma uma lajinha grossa.
    const spots: [number, number, number][] = [
      [-0.28, -0.12, 0.38],
      [0.22, -0.18, 0.3],
      [0.05, 0.25, 0.34],
      [-0.3, 0.28, 0.2],
      [0.34, 0.2, 0.22],
      [-0.02, -0.34, 0.18],
    ];
    spots.forEach(([x, z, d], i) => slab(x, d * 0.3, z, d, d * 0.6, d * 0.9, [BASE, MID, TOP][i % 3]));
  }
  return parts;
}

/** Malha invisível do tipo (uma por cena), para instanciar. */
export function rockMesh(scene: Scene, kind: Exclude<RockKind, 'pile'>): Mesh {
  let byKind = cache.get(scene);
  if (!byKind) {
    byKind = new Map();
    cache.set(scene, byKind);
  }
  const found = byKind.get(kind);
  if (found) return found;
  const rng = createRng(3 + ROCK_KINDS.indexOf(kind) * 11);
  const mesh = Mesh.MergeMeshes(rockParts(scene, rng, kind), true, true)!;
  mesh.name = `rock-${kind}`;
  const mat = new StandardMaterial(`rock-${kind}-mat`, scene);
  mat.diffuseColor = Color3.White();
  mat.specularColor = Color3.Black();
  mat.maxSimultaneousLights = 6;
  if (kind === 'crystal') mat.emissiveColor = new Color3(0.18, 0.34, 0.5); // brilha como âmbar
  mesh.material = mat;
  mesh.useVertexColors = true;
  mesh.hasVertexAlpha = false;
  mesh.isVisible = false;
  mesh.isPickable = false;
  byKind.set(kind, mesh);
  return mesh;
}

/** Desenha as pedras do mapa dos tipos gerados (a pilha original continua vindo do modelo GLB). */
export function createGeneratedRocks(scene: Scene, layout: LevelLayout, rng: () => number): void {
  layout.rocks.forEach((c, i) => {
    const kind = rockKindOf(c.kind);
    if (kind === 'pile') return;
    const w = c.radius * 2;
    const h = (c.height / 0.84) * 0.9;
    const holder = new TransformNode(`rockGen${i}`, scene);
    holder.scaling.set(w, h, w * (0.9 + rng() * 0.2));
    holder.rotation.y = c.yaw ?? rng() * Math.PI * 2;
    holder.position.set(c.x, groundHeight(layout, c.x, c.z) + caveOffset(layout, c.x, c.z, c.y), c.z);
    holder.metadata = itemTag('rock', c.x, c.z);
    const inst = rockMesh(scene, kind).createInstance(`rockGen${i}_inst`);
    inst.parent = holder;
  });
}
