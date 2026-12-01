import '@babylonjs/core/Meshes/instancedMesh';
import { Color3 } from '@babylonjs/core/Maths/math.color';
import { Mesh } from '@babylonjs/core/Meshes/mesh';
import { MeshBuilder } from '@babylonjs/core/Meshes/meshBuilder';
import { Scene } from '@babylonjs/core/scene';
import { StandardMaterial } from '@babylonjs/core/Materials/standardMaterial';
import { TransformNode } from '@babylonjs/core/Meshes/transformNode';
import { VertexBuffer } from '@babylonjs/core/Buffers/buffer';
import { VertexData } from '@babylonjs/core/Meshes/mesh.vertexData';
import { FresnelParameters } from '@babylonjs/core/Materials/fresnelParameters';
import { Vector3 } from '@babylonjs/core/Maths/math.vector';
import { caveOffset, createRng, groundHeight, settleHeight, type LevelLayout } from '@ambar/shared';
import { cactusParts, type CactusKind } from './Cacti.ts';
import { itemTag } from './Props.ts';
import { paintedTexture, type PaintedKind } from './PaintedTextures.ts';
import { isNatureKind, loadNatureVariant, natureFootprint, natureSink, natureVariant } from './NatureModels.ts';

/** Tipos de árvore do editor. */
export const TREE_KINDS = [
  'broadleaf',
  'blossom',
  'bush_leafy',
  'sentinela',
  'arbusto_denso',
  'figo_da_india',
  'sempre_verde',
  'cactus',
  'saguaro',
  'agave',
  'prickly',
  'palm',
] as const;
export type TreeKind = (typeof TREE_KINDS)[number];
export const TREE_LABELS: Record<TreeKind, string> = {
  broadleaf: 'Árvore retorcida',
  blossom: 'Cerejeira',
  bush_leafy: 'Arbusto',
  arbusto_denso: 'Arbusto denso',
  figo_da_india: 'Figo-da-índia',
  sempre_verde: 'Sempre-verde',
  sentinela: 'Sentinela',
  cactus: 'Cacto florido',
  saguaro: 'Saguaro',
  agave: 'Agave',
  prickly: 'Cacto de gomos',
  palm: 'Palmeira',
};

/**
 * Tipos antigos (dos pacotes baixados, que saíram do jogo) viram o modelo do Meshy mais parecido: árvores viram a
 * árvore retorcida, plantas baixas viram o arbusto. Mapas já salvos continuam valendo sem editar nada.
 */
const LEGACY_KINDS: Record<string, TreeKind> = {
  pine: 'broadleaf',
  puffy: 'broadleaf',
  leafy: 'broadleaf',
  snow: 'broadleaf',
  dead: 'broadleaf',
  bush_grass: 'bush_leafy',
  bush_fern: 'bush_leafy',
  flowers: 'bush_leafy',
};

/** Tipo válido a partir do texto salvo (sem valor = antigo pinheiro = árvore retorcida). */
export function treeKindOf(kind: string | undefined): TreeKind {
  if ((TREE_KINDS as readonly string[]).includes(kind ?? '')) return kind as TreeKind;
  return LEGACY_KINDS[kind ?? 'pine'] ?? 'broadleaf';
}

const LIGHT = new Vector3(-0.4, 0.8, -0.45).normalize();

/** Faceta cada face (sem suavizar) e pinta uma cor por face conforme a luz: o visual low poly de faces chapadas. */
export function paint(mesh: Mesh, base: Color3, jitter: number, rng: () => number) {
  mesh.bakeCurrentTransformIntoVertices();
  mesh.convertToFlatShadedMesh();
  const pos = mesh.getVerticesData(VertexBuffer.PositionKind)!;
  const nor = mesh.getVerticesData(VertexBuffer.NormalKind)!;
  const colors: number[] = [];
  for (let v = 0; v + 2 < pos.length / 3; v += 3) {
    const n = new Vector3(nor[v * 3], nor[v * 3 + 1], nor[v * 3 + 2]);
    const f = 0.62 + 0.5 * Math.max(0, Vector3.Dot(n, LIGHT)) + (rng() - 0.5) * jitter;
    for (let k = 0; k < 3; k++) colors.push(base.r * f, base.g * f, base.b * f, 1);
  }
  mesh.setVerticesData(VertexBuffer.ColorKind, colors);
}

/** Número pseudoaleatório estável (0 a 1) a partir de uma posição: vértices no mesmo ponto recebem o mesmo desvio. */
function hash3(x: number, y: number, z: number): number {
  const h = Math.sin(x * 127.1 + y * 311.7 + z * 74.7) * 43758.5453;
  return h - Math.floor(h);
}

/** Deforma o cone: a borda de baixo vira uma saia recortada (pontas para fora e para baixo) e o corpo ganha facetas irregulares. */
function roughen(mesh: Mesh, height: number, radius: number) {
  mesh.bakeCurrentTransformIntoVertices();
  const pos = mesh.getVerticesData(VertexBuffer.PositionKind)!;
  let minY = Infinity;
  for (let i = 1; i < pos.length; i += 3) minY = Math.min(minY, pos[i]);
  for (let i = 0; i < pos.length; i += 3) {
    const x = pos[i];
    const y = pos[i + 1];
    const z = pos[i + 2];
    const r = Math.hypot(x, z);
    if (r < 0.001) continue; // a ponta fica no lugar
    const rimWeight = Math.max(0, 1 - (y - minY) / (height * 0.5)); // 1 na borda, 0 do meio para cima
    const n = hash3(Math.round(x * 100), Math.round(y * 100), Math.round(z * 100));
    const spike = rimWeight > 0.9 ? (n > 0.5 ? 1.12 : 0.82) : 1 + (n - 0.5) * 0.22;
    pos[i] = x * spike;
    pos[i + 2] = z * spike;
    pos[i + 1] = y - (rimWeight > 0.9 && n > 0.5 ? 0.22 * radius * 0.2 : 0) + (n - 0.5) * 0.18;
  }
  mesh.setVerticesData(VertexBuffer.PositionKind, pos);
}

/** Desloca cada vértice ao longo do raio por um desvio estável (vértices no mesmo ponto andam juntos): bolas irregulares. */
export function jitterRadial(mesh: Mesh, amount: number) {
  mesh.bakeCurrentTransformIntoVertices();
  const pos = mesh.getVerticesData(VertexBuffer.PositionKind)!;
  let cx = 0;
  let cy = 0;
  let cz = 0;
  for (let i = 0; i < pos.length; i += 3) {
    cx += pos[i];
    cy += pos[i + 1];
    cz += pos[i + 2];
  }
  const n = pos.length / 3;
  cx /= n;
  cy /= n;
  cz /= n;
  for (let i = 0; i < pos.length; i += 3) {
    const h = hash3(Math.round(pos[i] * 100), Math.round(pos[i + 1] * 100), Math.round(pos[i + 2] * 100));
    const f = 1 + (h - 0.5) * amount;
    pos[i] = cx + (pos[i] - cx) * f;
    pos[i + 1] = cy + (pos[i + 1] - cy) * f;
    pos[i + 2] = cz + (pos[i + 2] - cz) * f;
  }
  mesh.setVerticesData(VertexBuffer.PositionKind, pos);
}

/** Pinheiro: tronco curto e largo e quatro camadas de copa, cada uma um cone facetado de saia recortada. */
function pineParts(scene: Scene, rng: () => number): Mesh[] {
  const parts: Mesh[] = [];
  const materials = paintedTreeMaterials(scene);

  const trunk = MeshBuilder.CreateCylinder(
    'tree-trunk',
    { diameterTop: 0.85, diameterBottom: 1.5, height: 2.4, tessellation: 8 },
    scene,
  );
  trunk.position.y = 1.2;
  paint(trunk, new Color3(0.74, 0.46, 0.26), 0.2, rng);
  trunk.material = materials.bark;
  parts.push(trunk);

  // [altura da base, altura do cone, diâmetro da base, verde]
  const tiers: [number, number, number, [number, number, number]][] = [
    [1.5, 2.9, 6.2, [0.2, 0.52, 0.24]],
    [3.2, 2.6, 4.9, [0.28, 0.6, 0.27]],
    [4.8, 2.3, 3.6, [0.38, 0.68, 0.3]],
    [6.2, 2.2, 2.4, [0.52, 0.78, 0.36]],
  ];
  tiers.forEach(([y, h, d, [r, g, b]], i) => {
    const cone = MeshBuilder.CreateCylinder(
      `tree-tier${i}`,
      { diameterTop: 0, diameterBottom: d, height: h, tessellation: 18, subdivisions: 3 },
      scene,
    );
    cone.rotation.y = i * 0.6;
    cone.position.y = y + h / 2;
    roughen(cone, h, d / 2);
    // Saia lisa com agulhas pintadas (sem facetas), como as outras árvores pintadas.
    softPaint(cone, new Color3(r, g, b));
    cone.material = materials.needles;
    parts.push(cone);
  });
  return parts;
}

/** Sombreamento suave por vértice: mais claro onde a luz bate e no alto da copa, mais escuro embaixo (sem facetas). */
export function softPaint(mesh: Mesh, base: Color3) {
  mesh.bakeCurrentTransformIntoVertices();
  const pos = mesh.getVerticesData(VertexBuffer.PositionKind)!;
  const idx = mesh.getIndices()!;
  const normals: number[] = [];
  VertexData.ComputeNormals(pos, idx, normals);
  mesh.setVerticesData(VertexBuffer.NormalKind, normals);
  let minY = Infinity;
  let maxY = -Infinity;
  for (let i = 1; i < pos.length; i += 3) {
    minY = Math.min(minY, pos[i]);
    maxY = Math.max(maxY, pos[i]);
  }
  const colors: number[] = [];
  for (let v = 0; v < pos.length / 3; v++) {
    const n = new Vector3(normals[v * 3], normals[v * 3 + 1], normals[v * 3 + 2]);
    const up = (pos[v * 3 + 1] - minY) / (maxY - minY || 1);
    const f = 0.6 + 0.35 * Math.max(0, Vector3.Dot(n, LIGHT)) + 0.25 * up;
    colors.push(base.r * f, base.g * f, base.b * f, 1);
  }
  mesh.setVerticesData(VertexBuffer.ColorKind, colors);
}

/**
 * Materiais das árvores pintadas (carvalho, pinheiro, cerejeira), criados uma vez por cena: folhas e agulhas com
 * textura pintada e um brilho verde no contorno; casca com pinceladas verticais. A cor vem dos vértices.
 */
export function paintedTreeMaterials(scene: Scene) {
  const make = (name: string, kind: PaintedKind, u: number, v: number, rim?: Color3) => {
    const existing = scene.getMaterialByName(name);
    if (existing) return existing as StandardMaterial;
    const mat = new StandardMaterial(name, scene);
    const tex = paintedTexture(scene, kind); // só as árvores usam estas texturas: a repetição pode ficar nelas
    tex.uScale = u;
    tex.vScale = v;
    mat.diffuseTexture = tex;
    mat.specularColor = Color3.Black();
    mat.maxSimultaneousLights = 9;
    if (rim) {
      mat.emissiveFresnelParameters = new FresnelParameters({
        leftColor: rim,
        rightColor: Color3.Black(),
        power: 2.2,
        bias: 0.05,
      });
    }
    return mat;
  };
  return {
    leaves: make('tree-painted-leaves', 'leaves', 3, 2, new Color3(0.32, 0.42, 0.1)),
    petals: make('tree-painted-petals', 'petals', 3, 2, new Color3(0.3, 0.2, 0.25)),
    needles: make('tree-painted-needles', 'needles', 4, 1, new Color3(0.18, 0.32, 0.12)),
    bark: make('tree-painted-bark', 'bark', 2, 1),
  };
}

/** Árvore low poly de um tipo (base em y=0, cerca de 8 m). Uma malha só, invisível, para instanciar. */
export function createTreeMesh(scene: Scene, kind: TreeKind = 'broadleaf'): Mesh {
  const rng = createRng(7 + TREE_KINDS.indexOf(kind) * 13);
  // Tipos com modelo do pacote de natureza (NatureModels.ts) usam o pinheiro gerado só enquanto o modelo não chega.
  const parts = isNatureKind(kind) ? pineParts(scene, rng) : cactusParts(scene, rng, kind as CactusKind);
  if (kind === 'palm' || isNatureKind(kind)) {
    // Estilo pintado: copa e casca com materiais próprios, então a malha unida guarda um material por pedaço.
    const tree = Mesh.MergeMeshes(parts, true, true, undefined, false, true)!;
    tree.name = `tree-${kind}`;
    tree.useVertexColors = true;
    tree.hasVertexAlpha = false;
    tree.isVisible = false;
    tree.isPickable = false;
    return tree;
  }
  const tree = Mesh.MergeMeshes(parts, true, true)!;
  tree.name = `tree-${kind}`;
  const mat = new StandardMaterial(`tree-${kind}-mat`, scene);
  mat.diffuseColor = Color3.White();
  mat.specularColor = Color3.Black();
  mat.maxSimultaneousLights = 9;
  tree.material = mat;
  tree.useVertexColors = true;
  tree.hasVertexAlpha = false;
  tree.isVisible = false;
  tree.isPickable = false;
  return tree;
}

/**
 * Instancia uma árvore por árvore do layout. Árvores e arbustos vêm dos modelos do pacote de natureza (variação pela
 * posição); palmeira e cactos continuam gerados por código. Se um modelo falhar, fica a versão gerada.
 */
export async function createLowPolyTrees(scene: Scene, layout: LevelLayout, rng: () => number): Promise<void> {
  const sources = new Map<TreeKind, Mesh>();
  const trees = layout.trees ?? [];
  const models = await Promise.all(
    trees.map((t) => {
      const kind = treeKindOf(t.kind);
      if (!isNatureKind(kind)) return null;
      return loadNatureVariant(scene, kind, natureVariant(kind, t.x, t.z)).catch((err) => {
        console.warn(`Modelo de árvore ${kind} indisponível, usando a gerada`, err);
        return null;
      });
    }),
  );
  trees.forEach((t, i) => {
    const kind = treeKindOf(t.kind);
    const model = models[i];
    if (model) {
      const holder = new TransformNode(`tree${i}`, scene);
      holder.scaling.setAll(t.radius / 0.8);
      holder.rotation.y = t.yaw ?? rng() * Math.PI * 2;
      // Assenta a base no relevo (ponto mais baixo sob ela); `y` do editor ainda soma ("enfiar no chão").
      const scale = t.radius / 0.8;
      const base = settleHeight(layout, t.x, t.z, natureFootprint(kind, scale)) - natureSink(kind, scale);
      holder.position.set(t.x, base + caveOffset(layout, t.x, t.z, t.y), t.z);
      holder.metadata = itemTag('tree', t.x, t.z);
      for (const m of model) m.createInstance(`tree${i}_${m.name}`).parent = holder;
      return;
    }
    if (!sources.has(kind)) sources.set(kind, createTreeMesh(scene, kind));
    const holder = new TransformNode(`tree${i}`, scene);
    holder.scaling.setAll(t.radius / 0.8);
    holder.rotation.y = t.yaw ?? rng() * Math.PI * 2;
    holder.position.set(t.x, groundHeight(layout, t.x, t.z) + caveOffset(layout, t.x, t.z, t.y), t.z);
    holder.metadata = itemTag('tree', t.x, t.z);
    const inst = sources.get(kind)!.createInstance(`tree${i}_inst`);
    inst.parent = holder;
  });
}
