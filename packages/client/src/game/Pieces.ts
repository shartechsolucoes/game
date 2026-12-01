import { addBridgeInstance } from './Bridge.ts';
import { addBlockInstance } from './Block.ts';
import { addStairsInstance } from './Stairs.ts';
import '@babylonjs/core/Meshes/instancedMesh';
import { Color3 } from '@babylonjs/core/Maths/math.color';
import { Mesh } from '@babylonjs/core/Meshes/mesh';
import { MeshBuilder } from '@babylonjs/core/Meshes/meshBuilder';
import { PBRMaterial } from '@babylonjs/core/Materials/PBR/pbrMaterial';
import { TransformNode } from '@babylonjs/core/Meshes/transformNode';
import type { Scene } from '@babylonjs/core/scene';
import { VertexData } from '@babylonjs/core/Meshes/mesh.vertexData';
import { jitterRadial, paint } from './Trees.ts';
import { StandardMaterial } from '@babylonjs/core/Materials/standardMaterial';
import {
  PIECE_SHAPES,
  TUNNEL_HEIGHT,
  TUNNEL_LENGTH,
  TUNNEL_VISUAL_HALF_WIDTH,
  createRng,
  isHousePiece,
  type LevelLayout,
} from '@ambar/shared';
import { houseTemplate } from './HousePieces.ts';

const COLORS: Record<string, Color3> = {
  block: new Color3(0.5, 0.48, 0.47),
  slab: new Color3(0.6, 0.5, 0.36),
  stairs: new Color3(0.56, 0.53, 0.5),
  wall: new Color3(0.44, 0.42, 0.43),
};
/** Quantos degraus a escada desenha (a física é uma rampa com a mesma altura). */
const STAIR_COUNT = 4;

/** Caixa low poly: faces planas e leve irregularidade na cor vinda do material. */
function box(scene: Scene, name: string, w: number, h: number, d: number, y: number, z: number): Mesh {
  const m = MeshBuilder.CreateBox(name, { width: w, height: h, depth: d }, scene);
  m.position.set(0, y + h / 2, z);
  return m;
}

/**
 * Muro de pedras low poly: fiadas de pedras arredondadas e facetadas, desencontradas de uma fiada para a outra,
 * dentro da mesma caixa que colide (2 m de largura, 3 m de altura, ~0,4 m de espessura).
 */
function stoneWallTemplate(scene: Scene, name: string): Mesh {
  const shape = PIECE_SHAPES.wall;
  const rng = createRng(31);
  const rows = 5;
  const rowH = (shape.top - shape.bottom) / rows;
  // Pedras em tons de terra (areia, terracota, ocre, cinza-rosado) e, de vez em quando, musgo.
  const tones = [
    new Color3(0.84, 0.72, 0.54),
    new Color3(0.76, 0.54, 0.4),
    new Color3(0.9, 0.78, 0.6),
    new Color3(0.68, 0.58, 0.52),
    new Color3(0.56, 0.68, 0.38),
  ];
  const parts: Mesh[] = [];
  for (let r = 0; r < rows; r++) {
    // Larguras sorteadas que preenchem os 2 m; as fiadas ímpares começam com meia pedra.
    let x = -shape.halfW - (r % 2 === 1 ? 0.35 : 0);
    let i = 0;
    while (x < shape.halfW) {
      const w = 0.55 + rng() * 0.45;
      const cx = Math.max(-shape.halfW + w / 2, Math.min(shape.halfW - w / 2, x + w / 2));
      const h = rowH * (1.05 + rng() * 0.25);
      const stone = MeshBuilder.CreateIcoSphere(
        `${name}-s${r}-${i}`,
        { radius: 1, subdivisions: 1, flat: true },
        scene,
      );
      stone.scaling.set((w / 2) * 1.12, h / 2, 0.22 + rng() * 0.05);
      stone.rotation.set((rng() - 0.5) * 0.15, (rng() - 0.5) * 0.3, (rng() - 0.5) * 0.15);
      stone.position.set(cx, shape.bottom + rowH * (r + 0.5), shape.offsetZ + (rng() - 0.5) * 0.08);
      jitterRadial(stone, 0.28);
      paint(stone, tones[rng() < 0.12 ? 4 : Math.floor(rng() * 4)], 0.3, rng);
      parts.push(stone);
      x += w * 0.92;
      i++;
    }
  }
  const mesh = Mesh.MergeMeshes(parts, true, true)!;
  mesh.name = name;
  const mat = new StandardMaterial(`${name}-mat`, scene);
  mat.diffuseColor = Color3.White();
  mat.specularColor = Color3.Black();
  mat.maxSimultaneousLights = 4;
  mesh.material = mat;
  mesh.useVertexColors = true;
  mesh.hasVertexAlpha = false;
  mesh.isVisible = false;
  mesh.isPickable = false;
  return mesh;
}

/** Modelo de cada peça, criado uma vez por cena. As medidas seguem PIECE_SHAPES, que é o que colide. */
function pieceTemplate(scene: Scene, kind: string): Mesh {
  const name = `piece-template-${kind}`;
  const found = scene.getMeshByName(name) as Mesh | null;
  if (found) return found;
  if (kind === 'wall') return stoneWallTemplate(scene, name);
  if (isHousePiece(kind)) return houseTemplate(scene, kind, name);
  const shape = PIECE_SHAPES[kind];
  let mesh: Mesh;
  if (shape.ramp) {
    const parts: Mesh[] = [];
    const depth = (shape.halfD * 2) / STAIR_COUNT;
    for (let i = 0; i < STAIR_COUNT; i++) {
      // Do degrau de entrada (+Z) ao mais alto (-Z), cada um maciço até a base.
      const z = shape.halfD - depth * (i + 0.5);
      parts.push(box(scene, `${name}-${i}`, shape.halfW * 2, ((i + 1) / STAIR_COUNT) * shape.top, depth, 0, z));
    }
    mesh = Mesh.MergeMeshes(parts, true, true)!;
  } else {
    mesh = box(
      scene,
      `${name}-box`,
      shape.halfW * 2,
      shape.top - shape.bottom,
      shape.halfD * 2,
      shape.bottom,
      shape.offsetZ,
    );
    mesh.bakeCurrentTransformIntoVertices();
  }
  mesh.name = name;
  mesh.convertToFlatShadedMesh();
  const mat = new PBRMaterial(`${name}-mat`, scene);
  mat.albedoColor = COLORS[kind];
  mat.metallic = 0;
  mat.roughness = 1;
  mat.maxSimultaneousLights = 4;
  mesh.material = mat;
  mesh.isVisible = false;
  mesh.isPickable = false;
  return mesh;
}

/** Instância da peça, pendurada em `parent` (que dá a posição e o giro). */
export function addPieceInstance(scene: Scene, kind: string, parent: TransformNode, alpha = 1) {
  if (kind === 'bridge') return addBridgeInstance(scene, parent, alpha); // modelo GLB, chega depois de carregar
  if (kind === 'stairs') {
    addStairsInstance(scene, parent, alpha); // escada de pedra do Meshy
    return null;
  }
  if (kind === 'block') {
    addBlockInstance(scene, parent, alpha); // bloco de pedra do Meshy
    return null;
  }
  const inst = pieceTemplate(scene, kind).createInstance(`piece-${kind}`);
  inst.parent = parent;
  inst.isPickable = false;
  inst.visibility = alpha;
  return inst;
}

/** Desenha as peças de construção salvas no mapa. */
export function createPieces(
  scene: Scene,
  layout: LevelLayout,
  tag: (kind: string, x: number, z: number, y: number) => unknown,
) {
  for (const p of layout.pieces ?? []) {
    if (!PIECE_SHAPES[p.kind]) continue;
    const holder = new TransformNode(`piece-holder-${p.kind}`, scene);
    holder.position.set(p.x, p.y, p.z);
    holder.rotation.y = p.yaw;
    holder.scaling.setAll(p.scale ?? 1);
    holder.metadata = tag(p.kind, p.x, p.z, p.y);
    addPieceInstance(scene, p.kind, holder);
  }
}

function flatPbr(scene: Scene, name: string, color: Color3): PBRMaterial {
  const mat = new PBRMaterial(name, scene);
  mat.albedoColor = color;
  mat.metallic = 0;
  mat.roughness = 1;
  mat.maxSimultaneousLights = 4;
  mat.backFaceCulling = false; // a rocha é vista por dentro
  mat.twoSidedLighting = true;
  return mat;
}

/** Malha facetada a partir de anéis de pontos ligados em sequência. */
function ribbon(scene: Scene, name: string, rings: number[][][], material: PBRMaterial): Mesh {
  const positions: number[] = [];
  const indices: number[] = [];
  const quad = (p: number[], q: number[], r: number[], t: number[]) => {
    const first = positions.length / 3;
    for (const v of [p, q, r, p, r, t]) positions.push(v[0], v[1], v[2]);
    for (let k = 0; k < 6; k++) indices.push(first + k);
  };
  for (let r = 0; r < rings.length - 1; r++) {
    for (let k = 0; k < rings[r].length - 1; k++)
      quad(rings[r][k], rings[r][k + 1], rings[r + 1][k + 1], rings[r + 1][k]);
  }
  const mesh = new Mesh(name, scene);
  const data = new VertexData();
  data.positions = positions;
  data.indices = indices;
  const normals: number[] = [];
  VertexData.ComputeNormals(positions, indices, normals);
  data.normals = normals;
  data.applyToMesh(mesh);
  mesh.material = material;
  mesh.isVisible = false;
  mesh.isPickable = false;
  return mesh;
}

/**
 * Modelos do trecho de caverna: rocha irregular por dentro, chão de terra e pedras soltas em volta, que só aparecem
 * na boca (no resto ficam escondidas atrás da rocha). As pontas têm o mesmo perfil, para os trechos emendarem.
 */
function tunnelTemplates(scene: Scene): Mesh[] {
  const names = ['tunnel-rock', 'tunnel-floor', 'tunnel-lip'];
  const found = names.map((n) => scene.getMeshByName(n) as Mesh | null);
  if (found.every(Boolean)) return found as Mesh[];
  const rng = createRng(71);
  const half = TUNNEL_VISUAL_HALF_WIDTH;
  const POINTS = 10;
  const SLICES = 3;

  // Perfil da caverna: arredondado e torto, sem nenhuma forma regular.
  const profile = Array.from({ length: POINTS + 1 }, (_, k) => {
    const a = (k / POINTS) * Math.PI;
    const dent = 1 - (k === 0 || k === POINTS ? 0 : rng() * 0.14);
    return [Math.cos(a) * (half + 0.15) * dent, Math.pow(Math.sin(a), 0.7) * (TUNNEL_HEIGHT + 0.05) * dent + 0.02];
  });
  const rockRings: number[][][] = [];
  const floorRings: number[][][] = [];
  for (let z = 0; z <= SLICES; z++) {
    const lz = -TUNNEL_LENGTH / 2 + (z / SLICES) * TUNNEL_LENGTH;
    const end = z === 0 || z === SLICES;
    rockRings.push(
      profile.map(([x, y], k) => {
        const border = k === 0 || k === POINTS;
        const dx = end ? 0 : (rng() - 0.5) * 0.28;
        // O teto só desce em relação ao perfil: a altura livre nunca passa a faltar.
        const dy = end || border ? 0 : -rng() * 0.2;
        return [x + dx, y + dy, lz];
      }),
    );
    floorRings.push(
      Array.from({ length: 5 }, (_, k) => {
        const x = -half - 0.15 + (k / 4) * (half + 0.15) * 2;
        return [x, end ? 0.02 : 0.02 + rng() * 0.05, lz];
      }),
    );
  }

  // Pedras em volta da abertura, nas duas pontas, cobrindo a emenda com o relevo.
  const lip: Mesh[] = [];
  for (const lz of [-TUNNEL_LENGTH / 2, TUNNEL_LENGTH / 2]) {
    for (let k = 0; k <= 7; k++) {
      const a = (k / 7) * Math.PI;
      const rock = MeshBuilder.CreateIcoSphere(
        'tunnel-lip-rock',
        { radius: 0.72 + rng() * 0.23, subdivisions: 1, flat: true },
        scene,
      );
      rock.position.set(Math.cos(a) * (half + 1.05), Math.sin(a) * (TUNNEL_HEIGHT + 1) + 0.1, lz);
      rock.rotation.set(rng() * 3, rng() * 3, rng() * 3);
      rock.scaling.set(1, 1.1 + rng() * 0.4, 0.8);
      rock.bakeCurrentTransformIntoVertices();
      lip.push(rock);
    }
    // Pontas de rocha pendendo do teto, acima da cabeça do jogador.
    for (const x of [-0.65, 0.15, 0.7]) {
      const tip = MeshBuilder.CreateCylinder(
        'tunnel-tip',
        { diameterTop: 0.35, diameterBottom: 0, height: 0.45, tessellation: 5 },
        scene,
      );
      tip.position.set(x, TUNNEL_HEIGHT - 0.12 - Math.abs(x) * 0.35, lz);
      tip.bakeCurrentTransformIntoVertices();
      lip.push(tip);
    }
  }
  const lipMesh = Mesh.MergeMeshes(lip, true, true)!;
  lipMesh.name = 'tunnel-lip';
  lipMesh.material = flatPbr(scene, 'tunnel-lip-mat', new Color3(0.66, 0.62, 0.55));
  lipMesh.isVisible = false;
  lipMesh.isPickable = false;

  return [
    ribbon(scene, 'tunnel-rock', rockRings, flatPbr(scene, 'tunnel-rock-mat', new Color3(0.13, 0.13, 0.17))),
    ribbon(scene, 'tunnel-floor', floorRings, flatPbr(scene, 'tunnel-floor-mat', new Color3(0.42, 0.35, 0.26))),
    lipMesh,
  ];
}

/** Monta um módulo de túnel dentro de `parent` (que dá a posição do piso e o giro). */
export function addTunnelModule(scene: Scene, parent: TransformNode, alpha = 1) {
  for (const t of tunnelTemplates(scene)) {
    const inst = t.createInstance(`${t.name}-inst`);
    inst.parent = parent;
    inst.isPickable = false;
    inst.visibility = alpha;
  }
}

/** Desenha os módulos de túnel salvos no mapa. */
export function createTunnelModules(scene: Scene, layout: LevelLayout, tag: (x: number, z: number) => unknown) {
  for (const m of layout.tunnels ?? []) {
    const holder = new TransformNode('tunnel-holder', scene);
    holder.position.set(m.x, m.y, m.z);
    holder.rotation.y = m.yaw;
    holder.metadata = tag(m.x, m.z);
    addTunnelModule(scene, holder);
  }
}
