import '@babylonjs/core/Meshes/instancedMesh';
import { Color3 } from '@babylonjs/core/Maths/math.color';
import { Mesh } from '@babylonjs/core/Meshes/mesh';
import { PBRMaterial } from '@babylonjs/core/Materials/PBR/pbrMaterial';
import { Scene } from '@babylonjs/core/scene';
import { MeshBuilder } from '@babylonjs/core/Meshes/meshBuilder';
import { StandardMaterial } from '@babylonjs/core/Materials/standardMaterial';
import { FresnelParameters } from '@babylonjs/core/Materials/fresnelParameters';
import { VertexData } from '@babylonjs/core/Meshes/mesh.vertexData';
import { RawTexture } from '@babylonjs/core/Materials/Textures/rawTexture';
import { paintedTexture, waveNormalTexture } from './PaintedTextures.ts';
import { createGrassField } from './GrassField.ts';
import { createUnderAtmosphere } from './UnderAtmosphere.ts';
import {
  setFarTerrainCut,
  setTerrainBiomes,
  setTerrainPaint,
  setTerrainWater,
  terrainFarMaterial,
  terrainMaterial,
} from './TerrainMaterial.ts';
import { Vector3 } from '@babylonjs/core/Maths/math.vector';
import { Ray } from '@babylonjs/core/Culling/ray';
import { TransformNode } from '@babylonjs/core/Meshes/transformNode';
import { importarModelo as ImportMeshAsync } from './importarModelo.ts';
import '@babylonjs/loaders/glTF/2.0/glTFLoader';
import { applyAtmosphere } from './Atmosphere.ts';
import { createSky, dimAtNight } from './Sky.ts';
import { createSunLighting } from './Shadows.ts';
import { createLowPolyTrees } from './Trees.ts';
import { createVault } from './Vault.ts';
import { createMerchantNpc } from './Merchant.ts';
import { createPortalVisual } from './Portal.ts';
import { createEditedProps, itemTag } from './Props.ts';
import { createTunnelModules } from './Pieces.ts';
import { updateStoneBridges } from './StoneBridge.ts';
import { cliffColumn, cliffReach, cliffRockAt, cliffSpan, setCliffRocksOff } from '@ambar/shared';

// Em dev, `?rochas=0` desliga as lajes dos paredões (desenho e física do cliente), para comparar.
if (import.meta.env?.DEV && new URLSearchParams(location.search).get('rochas') === '0') setCliffRocksOff(true);
import { caveMaterial, caveVertexColor } from './CaveMaterial.ts';
import {
  caveOffset,
  ceilingHeight,
  DESCENT_GROUP,
  SUBTERRA_ORIGIN,
  SUBTERRA_TOP,
  isUnderground,
  portalClearance,
  WORLD_VAULT,
  portalFloor,
  LAYER_CEILING,
  buildLayout,
  isWorldLayer,
  setUniformBiome,
  createRng,
  blockSolid,
  digFloor,
  walkFloor,
  editShapes,
  isBridgeGroup,
  editField,
  editSpans,
  levelFills,
  digRadiusAt,
  shapeBounds,
  solidSpans,
  type EditShape,
  VOXEL_CHUNK,
  DIG_EXTENT,
  groundHeight,
  isDugBlock,
  seaWaterOf,
  inlandWaterOf,
  waterFlow,
  waterGrid,
  type LevelLayout,
} from '@ambar/shared';

/** UV de rocha por projeção no eixo dominante da normal (textura de montanha sem costura visível), 1 repetição a cada 3 m. */
function rockUv(x: number, y: number, z: number, nx: number, ny: number, nz: number): [number, number] {
  const ax = Math.abs(nx);
  const ay = Math.abs(ny);
  const az = Math.abs(nz);
  const k = 1 / 3;
  if (ay >= ax && ay >= az) return [x * k, z * k];
  if (ax >= az) return [z * k, y * k];
  return [x * k, y * k];
}

/** Material de rocha de montanha das escavações (cor por vértice, opaco). */
function digRockMaterial(scene: Scene, name: string): PBRMaterial {
  const mat = new PBRMaterial(name, scene);
  // Sem textura: a textura pintada (DynamicTexture) podia demorar a ficar pronta, e enquanto isso o Babylon não
  // desenhava a malha (o morro sumia e virava céu). A cor vem dos vértices.
  mat.albedoColor = Color3.White();
  mat.metallic = 0;
  mat.roughness = 1;
  mat.backFaceCulling = false;
  mat.maxSimultaneousLights = 4;
  return mat;
}

/** Colunas de 1 m em que o bloco do topo do relevo foi cavado (a superfície abriu). */
function openDugColumns(layout: LevelLayout): { bx: number; bz: number }[] {
  const out: { bx: number; bz: number }[] = [];
  const seen = new Set<string>();
  for (const d of layout.dug ?? []) {
    if (d.radius) continue;
    const bx = Math.floor(d.x);
    const bz = Math.floor(d.z);
    const key = `${bx},${bz}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const base = groundHeight(layout, bx + 0.5, bz + 0.5);
    if (digFloor(layout, bx + 0.5, bz + 0.5, base + 2) < base - 0.05) out.push({ bx, bz });
  }
  return out;
}

/**
 * Rocha da escavação: cada face de bloco cavado que encosta em bloco sólido vira parede, chão ou teto. Em volta das
 * colunas abertas, o relevo é redesenhado em quadrados de 1 m (o GLB saiu ali), pulando as colunas abertas.
 */
function createDigMesh(scene: Scene, layout: LevelLayout, openCols: { bx: number; bz: number }[]): void {
  scene.getMeshByName('dig-rock')?.dispose(false, true);
  scene.getMeshByName('dig-surface')?.dispose(false, true);
  const dug = layout.dug ?? [];
  if (!dug.length) return;
  const solid = (x: number, y: number, z: number) => blockSolid(layout, x, y, z);
  const ground = (x: number, z: number) => groundHeight(layout, x, z);
  const rock = { positions: [] as number[], indices: [] as number[], colors: [] as number[], uvs: [] as number[] };
  // Quadrado com a face da frente para `n` (Babylon: sentido horário visto de frente).
  const quad = (pts: number[][], shade: number) => {
    const base = rock.positions.length / 3;
    // Normal da face (para escolher o eixo da textura).
    const e1 = [pts[1][0] - pts[0][0], pts[1][1] - pts[0][1], pts[1][2] - pts[0][2]];
    const e2 = [pts[3][0] - pts[0][0], pts[3][1] - pts[0][1], pts[3][2] - pts[0][2]];
    const fn = [e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0]];
    for (const p of pts) {
      rock.positions.push(p[0], p[1], p[2]);
      rock.uvs.push(...rockUv(p[0], p[1], p[2], fn[0], fn[1], fn[2]));
      // Variação leve por vértice para não ficar chapado.
      const v = shade * (0.9 + 0.1 * Math.sin(p[0] * 12.9 + p[1] * 7.3 + p[2] * 3.1)) * 1.3;
      rock.colors.push(0.85 * v, 0.75 * v, 0.62 * v, 1);
    }
    rock.indices.push(base, base + 2, base + 1, base, base + 3, base + 2);
  };
  const seen = new Set<string>();
  for (const d of dug) {
    if (d.radius) continue;
    const bx = Math.floor(d.x);
    const by = Math.floor(d.y ?? 0);
    const bz = Math.floor(d.z);
    const key = `${bx},${by},${bz}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const x0 = bx;
    const x1 = bx + 1;
    const y0 = by;
    const y1 = by + 1;
    const z0 = bz;
    const z1 = bz + 1;
    // Sem bloco sólido em cima: a parede sobe até o relevo, para fechar a fresta até a superfície.
    // A parede do bloco sobe no máximo meio metro além dele (num paredão o relevo fica muito acima e virava coluna).
    const openAbove = !solid(bx, by + 1, bz) && !isDugBlock(layout, bx, by + 1, bz);
    const top = (x: number, z: number) => (openAbove ? Math.min(y1 + 0.5, Math.max(y1, ground(x, z))) : y1);
    if (solid(bx, by - 1, bz))
      quad(
        [
          [x0, y0, z0],
          [x1, y0, z0],
          [x1, y0, z1],
          [x0, y0, z1],
        ],
        0.85,
      );
    if (solid(bx, by + 1, bz))
      quad(
        [
          [x0, y1, z0],
          [x0, y1, z1],
          [x1, y1, z1],
          [x1, y1, z0],
        ],
        0.55,
      );
    if (solid(bx - 1, by, bz))
      quad(
        [
          [x0, y0, z0],
          [x0, y0, z1],
          [x0, top(x0, z1), z1],
          [x0, top(x0, z0), z0],
        ],
        0.7,
      );
    if (solid(bx + 1, by, bz))
      quad(
        [
          [x1, y0, z0],
          [x1, top(x1, z0), z0],
          [x1, top(x1, z1), z1],
          [x1, y0, z1],
        ],
        0.7,
      );
    if (solid(bx, by, bz - 1))
      quad(
        [
          [x0, y0, z0],
          [x0, top(x0, z0), z0],
          [x1, top(x1, z0), z0],
          [x1, y0, z0],
        ],
        0.62,
      );
    if (solid(bx, by, bz + 1))
      quad(
        [
          [x0, y0, z1],
          [x1, y0, z1],
          [x1, top(x1, z1), z1],
          [x0, top(x0, z1), z1],
        ],
        0.62,
      );
  }
  if (rock.positions.length) {
    const mesh = new Mesh('dig-rock', scene);
    const data = new VertexData();
    data.positions = rock.positions;
    data.indices = rock.indices;
    data.colors = rock.colors;
    data.uvs = rock.uvs;
    const normals: number[] = [];
    VertexData.ComputeNormals(rock.positions, rock.indices, normals);
    data.normals = normals;
    data.applyToMesh(mesh);
    const mat = digRockMaterial(scene, 'dig-rock-mat');
    mesh.material = mat;
    mesh.isPickable = false;
  }
  if (!openCols.length) return;
  // Relevo em volta da boca: quadrados de 1 m na altura da física, cobrindo o círculo de onde o GLB saiu.
  const open = new Set(openCols.map((c) => `${c.bx},${c.bz}`));
  const tiles = new Set<string>();
  for (const c of openCols) {
    for (let dz = -2; dz <= 2; dz++) for (let dx = -2; dx <= 2; dx++) tiles.add(`${c.bx + dx},${c.bz + dz}`);
  }
  const positions: number[] = [];
  const indices: number[] = [];
  for (const t of tiles) {
    if (open.has(t)) continue;
    const [bx, bz] = t.split(',').map(Number);
    const p = (x: number, z: number) => [x, ground(x, z) + 0.02, z];
    const a = p(bx, bz);
    const b = p(bx + 1, bz);
    const c = p(bx + 1, bz + 1);
    const e = p(bx, bz + 1);
    const base = positions.length / 3;
    positions.push(...a, ...b, ...c, ...e);
    indices.push(base, base + 3, base + 1, base + 2, base + 1, base + 3);
  }
  if (!positions.length) return;
  const normals: number[] = [];
  VertexData.ComputeNormals(positions, indices, normals);
  const mesh = new Mesh('dig-surface', scene);
  const data = new VertexData();
  data.positions = positions;
  data.indices = indices;
  data.normals = normals;
  data.applyToMesh(mesh);
  const mat = new PBRMaterial('dig-surface-mat', scene);
  mat.albedoColor = new Color3(0.55, 0.62, 0.3);
  mat.metallic = 0;
  mat.roughness = 1;
  mat.backFaceCulling = false;
  mat.maxSimultaneousLights = 4;
  mesh.material = mat;
  mesh.isPickable = false;
}

/** Tamanho do voxel (m). */
const VOXEL = 0.5;

const CORNERS = [
  [0, 0, 0],
  [1, 0, 0],
  [0, 1, 0],
  [1, 1, 0],
  [0, 0, 1],
  [1, 0, 1],
  [0, 1, 1],
  [1, 1, 1],
];
const EDGES = [
  [0, 1],
  [2, 3],
  [4, 5],
  [6, 7],
  [0, 2],
  [1, 3],
  [4, 6],
  [5, 7],
  [0, 4],
  [1, 5],
  [2, 6],
  [3, 7],
];

/** Pedaços de voxels já montados: assinatura (bolas que tocam o pedaço) e malha, por chave "cx,cz". */
const voxelChunks = new Map<string, { sig: string; mesh: Mesh | null }>();

/** Raio (m) em volta da câmera desenhado em voxels; além dele fica a malha simples (createFarTerrain). */
const VOXEL_VIEW = 160;
/** Raio dos voxels na Subterra: a névoa da caverna esconde tudo além disso, e não há malha de longe. */
const CAVE_VOXEL_VIEW = 90;
let voxelView = VOXEL_VIEW;
/** Distância (m) da caverna em que a descida e as galerias embaixo dela já são montadas. */
const UNDER_NEAR_CAVE = 70;
/** Pedaço já montado só sai além deste raio: folga para não montar e desmontar quem anda na beira. */
const voxelKeep = () => voxelView + 2 * VOXEL_CHUNK;
/** A câmera precisa andar isto (m) para a lista de pedaços em volta dela ser refeita. */
const VOXEL_STREAM_STEP = 4;
/** Layout e pinceladas atuais (de rebuildLevel1Terrain): os pedaços que entram no raio ao andar usam estes. */
let voxelLayout: LevelLayout | undefined;
let voxelShapes: EditShape[] = [];
/**
 * Subterra embaixo da ilha: os mesmos voxels num segundo conjunto de pedaços (chave "cx,cz,u"), com um layout próprio
 * em que a rocha é maciça fora das galerias. Separado da superfície para cada pedaço não ter 100 m de altura.
 */
let underLayout: LevelLayout | undefined;
let underShapes: EditShape[] = [];
/** Emenda entre a sala da caverna (malha da superfície) e a descida (malha da Subterra): um corte reto no túnel. */
interface SeamCut {
  x: number;
  y: number;
  z: number;
  dx: number;
  dz: number;
}
let seam: SeamCut | undefined;
/** Pincelada da descida em que fica a emenda, e quantas cada malha passa dela (as tampas são cortadas no plano). */
const SEAM_AT = 6;
const SEAM_OVERLAP = 5;
const SEAM_REACH = 12;
const isUnderKey = (key: string) => key.endsWith(',u');

/** Monta o layout das galerias no sistema da ilha (a grade da Subterra deslocada) e reparte as pinceladas. */
function setUnderTerrain(layout: LevelLayout): void {
  const u = layout.under;
  if (!u) {
    underLayout = undefined;
    seam = undefined;
    return;
  }
  if (!underHeights || underHeights.source !== u.map) {
    const lift = (v: ArrayLike<number>) => Float32Array.from(v, (h) => h + u.y * 100);
    underHeights = { source: u.map, floor: lift(u.map.data), ceiling: lift(u.map.ceilingData!) };
  }
  underLayout = {
    radius: layout.radius,
    openCells: layout.openCells,
    rocks: [],
    pillars: [],
    mushrooms: [],
    lavaPools: [],
    rooms: [],
    portals: [],
    heightmap: {
      ...u.map,
      minX: u.map.minX + u.x,
      minZ: u.map.minZ + u.z,
      data: underHeights.floor as unknown as number[],
      ceilingData: underHeights.ceiling,
    },
  };
  const descent = (layout.fixedDug ?? []).filter((d) => d.group === DESCENT_GROUP);
  underShapes = editShapes({
    fixedDug: descent.slice(SEAM_AT - SEAM_OVERLAP),
    dug: layout.dug?.filter((d) => (d.y ?? 0) < SUBTERRA_TOP),
  });
  const p = descent[SEAM_AT];
  seam = p && { x: p.x, y: p.y ?? 0, z: p.z, dx: -Math.sin(p.yaw ?? 0), dz: -Math.cos(p.yaw ?? 0) };
}
let underHeights: { source: object; floor: Float32Array; ceiling: Float32Array } | undefined;
let streamAt: { x: number; y: number; z: number } | undefined;

/**
 * Terreno de voxels (como o do Roblox) no mapa inteiro: o volume "rocha = abaixo do relevo e fora das pinceladas"
 * (a mesma regra da física em shared/terrain.ts) vira uma malha lisa e contínua por surface nets, em pedaços de
 * VOXEL_CHUNK m. Só os pedaços em volta da câmera (VOXEL_VIEW) existem; ao andar, os novos entram na fila e os
 * distantes saem. Uma pincelada só refaz os pedaços que ela toca. A grade é alinhada no mundo, então pedaços
 * vizinhos geram os mesmos vértices na emenda.
 */
function createVoxelTerrain(scene: Scene, layout: LevelLayout): void {
  voxelLayout = layout;
  voxelView = layout.heightmap?.ceilingData ? CAVE_VOXEL_VIEW : VOXEL_VIEW;
  // O corpo das pontes de pedra é desenhado como modelo (StoneBridge.ts); os pisos (Aplainar) continuam nos voxels,
  // porque nas pontas eles cortam e enchem o chão de verdade. As pontes de madeira (caixas) são só o modelo.
  setUnderTerrain(layout);
  const descent = (layout.fixedDug ?? []).filter((d) => d.group === DESCENT_GROUP);
  voxelShapes = editShapes({
    fixedDug: [
      ...(layout.fixedDug ?? []).filter((d) => d.group !== DESCENT_GROUP),
      ...descent.slice(0, SEAM_AT + SEAM_OVERLAP),
    ],
    dug: layout.dug?.filter(
      (d) =>
        !(layout.under && (d.y ?? 0) < SUBTERRA_TOP) &&
        d.kind !== 'box' &&
        !(isBridgeGroup(d.group) && d.kind === 'add'),
    ),
  });
  if (!voxelObserved.has(scene)) {
    voxelObserved.add(scene);
    scene.onBeforeRenderObservable.add(() => {
      streamVoxels(scene, false);
      buildQueuedVoxels(scene);
    });
  }
  streamVoxels(scene, true);
}

/** Pedido de montagem de um pedaço: as pinceladas que o tocam e a assinatura (muda quando o pedaço precisa sair de novo). */
function chunkJob(surface: LevelLayout, cx: number, cz: number, under = false) {
  const layout = under ? underLayout! : surface;
  const x0 = cx * VOXEL_CHUNK;
  const z0 = cz * VOXEL_CHUNK;
  const pad = 2 * VOXEL;
  const touch = (under ? underShapes : voxelShapes).filter(
    (s) =>
      s.x + s.radius * DIG_EXTENT >= x0 - pad &&
      s.x - s.radius * DIG_EXTENT <= x0 + VOXEL_CHUNK + pad &&
      s.z + s.radius * DIG_EXTENT >= z0 - pad &&
      s.z - s.radius * DIG_EXTENT <= z0 + VOXEL_CHUNK + pad,
  );
  const sig = JSON.stringify(touch) + chunkGroundSig(layout, x0, z0, pad);
  return { sig, layout, x0, z0, touch };
}

/**
 * Acerta a lista de pedaços em volta da câmera: entram na fila os que faltam (e, com `force`, os que a edição
 * mudou), saem os que ficaram longe. Sem `force`, só refaz quando a câmera anda VOXEL_STREAM_STEP.
 */
function streamVoxels(scene: Scene, force: boolean): void {
  const layout = voxelLayout;
  const hm = layout?.heightmap;
  const cam = scene.activeCamera?.globalPosition;
  if (!layout || !hm || !cam) return;
  if (!force && streamAt && Math.hypot(cam.x - streamAt.x, cam.y - streamAt.y, cam.z - streamAt.z) < VOXEL_STREAM_STEP)
    return;
  streamAt = { x: cam.x, y: cam.y, z: cam.z };
  const maxX = hm.minX + (hm.cols - 1) * hm.cell;
  const maxZ = hm.minZ + (hm.rows - 1) * hm.cell;
  const centerDist = (cx: number, cz: number) =>
    Math.hypot((cx + 0.5) * VOXEL_CHUNK - cam.x, (cz + 0.5) * VOXEL_CHUNK - cam.z);
  const want = new Set<string>();
  const cx0 = Math.max(Math.floor(hm.minX / VOXEL_CHUNK), Math.floor((cam.x - voxelView) / VOXEL_CHUNK));
  const cx1 = Math.min(Math.ceil(maxX / VOXEL_CHUNK) - 1, Math.floor((cam.x + voxelView) / VOXEL_CHUNK));
  const cz0 = Math.max(Math.floor(hm.minZ / VOXEL_CHUNK), Math.floor((cam.z - voxelView) / VOXEL_CHUNK));
  const cz1 = Math.min(Math.ceil(maxZ / VOXEL_CHUNK) - 1, Math.floor((cam.z + voxelView) / VOXEL_CHUNK));
  // Lá embaixo não entram pedaços novos da superfície (os de perto ficam); as galerias só saem perto da caverna ou
  // com a câmera nelas.
  const deep = !!underLayout && isUnderground(layout, cam.x, cam.z, cam.y);
  for (let cx = cx0; cx <= cx1; cx++) {
    for (let cz = cz0; cz <= cz1; cz++) {
      const d = centerDist(cx, cz);
      if (!deep && d <= voxelView) want.add(`${cx},${cz}`);
      if (!underLayout || d > CAVE_VOXEL_VIEW) continue;
      if (deep || (seam && Math.hypot(cam.x - seam.x, cam.z - seam.z) < UNDER_NEAR_CAVE)) want.add(`${cx},${cz},u`);
    }
  }
  // Pedaços longe (ou, depois de uma edição, fora do raio: estariam velhos) saem.
  for (const [key, chunk] of voxelChunks) {
    const [cx, cz] = key.split(',').map(Number);
    const gone =
      chunk.mesh?.isDisposed() ||
      centerDist(cx, cz) > voxelKeep() ||
      (isUnderKey(key) && !want.has(key)) ||
      (force && !want.has(key));
    if (!gone) continue;
    chunk.mesh?.dispose(false, false);
    voxelChunks.delete(key);
  }
  for (const key of voxelQueue.keys()) if (!want.has(key)) voxelQueue.delete(key);
  for (const key of want) {
    if (!force && (voxelChunks.has(key) || voxelQueue.has(key))) continue;
    const [cx, cz] = key.split(',').map(Number);
    const job = chunkJob(layout, cx, cz, isUnderKey(key));
    if (voxelChunks.get(key)?.sig === job.sig) {
      voxelQueue.delete(key);
      continue;
    }
    voxelQueue.set(key, job);
  }
  updateFarTiles(cam);
}

/** Pedaços de voxels esperando para serem montados (o mais novo pedido de cada um). */
const voxelQueue = new Map<string, { sig: string; layout: LevelLayout; x0: number; z0: number; touch: EditShape[] }>();
const voxelObserved = new WeakSet<Scene>();
/**
 * Tempo (ms) por quadro para montar pedaços de voxels: o resto fica para o próximo quadro. Com 12 ms, cada fileira
 * nova que entra no raio ao andar (a cada VOXEL_STREAM_STEP) somava ao desenho e passava de um quadro: a câmera
 * dava saltos. Os pedaços novos ficam longe (a malha de longe cobre), então podem esperar alguns quadros.
 */
const VOXEL_FRAME_BUDGET_MS = 3;
/** Pedaços com o centro até esta distância (m) da câmera saem no mesmo quadro, sem esperar o limite de tempo. */
const VOXEL_URGENT_DISTANCE = 14;
/** Tempo máximo (ms) por quadro mesmo para os pedaços urgentes. */
const VOXEL_URGENT_BUDGET_MS = 60;

/**
 * Monta os pedaços da fila, alguns por quadro, os mais perto da câmera primeiro: a tela não congela e o buraco
 * aparece aos poucos. A física não depende da malha. Até sair, o pedaço antigo continua na tela.
 */
function buildQueuedVoxels(scene: Scene): void {
  if (!voxelQueue.size) return;
  const start = performance.now();
  const cam = scene.activeCamera?.globalPosition;
  const dist = (job: { x0: number; z0: number }) =>
    cam ? Math.hypot(job.x0 + VOXEL_CHUNK / 2 - cam.x, job.z0 + VOXEL_CHUNK / 2 - cam.z) : Infinity;
  const order = cam ? [...voxelQueue].sort((a, b) => dist(a[1]) - dist(b[1])) : [...voxelQueue];
  for (const [key, job] of order) {
    const spent = performance.now() - start;
    // Urgente só o pedaço colado na câmera que ainda não está na tela, e mesmo assim com teto de tempo.
    const missing = !voxelChunks.get(key)?.mesh;
    const urgent = missing && dist(job) < VOXEL_URGENT_DISTANCE && spent < VOXEL_URGENT_BUDGET_MS;
    if (!urgent && spent >= VOXEL_FRAME_BUDGET_MS) break;
    voxelQueue.delete(key);
    voxelChunks.get(key)?.mesh?.dispose(false, false);
    voxelChunks.set(key, { sig: job.sig, mesh: buildVoxelChunk(scene, job.layout, job.x0, job.z0, job.touch) });
  }
  if (cam) updateFarTiles(cam);
}

/**
 * Soma das alturas do modelo (as que valem no terreno de voxels) em volta do pedaço: muda quando o fundo de um vale
 * cheio sobe ali (ver layer1Water), e o pedaço é refeito mesmo sem bola nova.
 */
function chunkGroundSig(layout: LevelLayout, x0: number, z0: number, pad: number): string {
  const hm = layout.heightmap;
  const data = hm?.data;
  const base = hm?.baseData;
  if (!hm || !data) return '';
  const i0 = Math.max(0, Math.floor((x0 - pad - hm.minX) / hm.cell));
  const i1 = Math.min(hm.cols - 1, Math.ceil((x0 + VOXEL_CHUNK + pad - hm.minX) / hm.cell));
  const j0 = Math.max(0, Math.floor((z0 - pad - hm.minZ) / hm.cell));
  const j1 = Math.min(hm.rows - 1, Math.ceil((z0 + VOXEL_CHUNK + pad - hm.minZ) / hm.cell));
  let sum = 0;
  for (let j = j0; j <= j1; j++)
    for (let i = i0; i <= i1; i++) sum += data[j * hm.cols + i] + (base ? base[j * hm.cols + i] * 1e-3 : 0);
  return `|${sum}`;
}

const NO_OFFSET = { x: 0, y: 0, z: 0 };

/**
 * Tira os triângulos que passam do plano da emenda: a superfície termina nele e a Subterra começa nele. Perto do plano
 * as duas malhas têm as mesmas pinceladas e a mesma grade, então as beiras coincidem; o que sai são as tampas.
 */
function cutAtSeam(indices: number[], positions: number[], s: SeamCut, under: boolean): void {
  let n = 0;
  for (let q = 0; q < indices.length; q += 3) {
    const mid = (c: number) =>
      (positions[indices[q] * 3 + c] + positions[indices[q + 1] * 3 + c] + positions[indices[q + 2] * 3 + c]) / 3;
    const dx = mid(0) - s.x;
    const dz = mid(2) - s.z;
    const near = Math.abs(mid(1) - s.y) < SEAM_REACH && Math.hypot(dx, dz) < SEAM_REACH;
    if (near && dx * s.dx + dz * s.dz > 0 !== under) continue;
    indices[n] = indices[q];
    indices[n + 1] = indices[q + 1];
    indices[n + 2] = indices[q + 2];
    n += 3;
  }
  indices.length = n;
}

/** Monta um pedaço de voxels com origem (x0, z0). Devolve null se não houver superfície nele. */
function buildVoxelChunk(scene: Scene, layout: LevelLayout, x0: number, z0: number, near: EditShape[]): Mesh | null {
  const N = Math.round(VOXEL_CHUNK / VOXEL);
  // Grade com um ponto a mais de cada lado (índice 0 = x0 - VOXEL): as células da borda existem dos dois lados.
  const nx = N + 3;
  const nz = N + 3;
  const ox = x0 - VOXEL;
  const oz = z0 - VOXEL;
  const ground = new Float32Array(nx * nz);
  // Subterra: base do teto de rocha em cada ponto (Infinity = céu aberto). Rocha = abaixo do chão ou acima do teto,
  // a mesma regra de editSpans na física.
  const cave = !!layout.heightmap?.ceilingData;
  const ceil = cave ? new Float32Array(nx * nz) : undefined;
  let lo = Infinity;
  let hi = -Infinity;
  for (let k = 0; k < nz; k++) {
    for (let i = 0; i < nx; i++) {
      const g = groundHeight(layout, ox + i * VOXEL, oz + k * VOXEL);
      ground[k * nx + i] = g;
      lo = Math.min(lo, g);
      hi = Math.max(hi, g);
      if (!ceil) continue;
      const c = ceilingHeight(layout, ox + i * VOXEL, oz + k * VOXEL);
      ceil[k * nx + i] = c;
      if (c < Infinity) hi = Math.max(hi, c);
    }
  }
  // Blocos de rocha nos paredões (CliffRocks.ts): mesmo valor na grade e no campo exato das bordas.
  const cliffCols = new Map<string, ReturnType<typeof cliffColumn>>();
  const cliffAt = (x: number, z: number) => {
    if (cave) return null; // caverna: as paredes são o teto descendo até o chão, não paredão do relevo
    const key = `${x},${z}`;
    let col = cliffCols.get(key);
    if (col === undefined) {
      col = cliffColumn(layout, x, z);
      cliffCols.set(key, col);
    }
    return col;
  };
  // Os blocos saem do chão da coluna (perto do paredão, alguns metros na vertical): a faixa de altura do pedaço
  // precisa cobri-los, senão a emenda com o pedaço vizinho fica aberta.
  for (let k = 0; k < nz; k++) {
    for (let i = 0; i < nx; i++) {
      const col = cliffAt(ox + i * VOXEL, oz + k * VOXEL);
      if (!col) continue;
      const g = ground[k * nx + i];
      const span = cliffSpan(col);
      lo = Math.min(lo, g - span.down);
      hi = Math.max(hi, g + span.up);
    }
  }
  for (const s of near) {
    const b = shapeBounds(s);
    lo = Math.min(lo, b.minY);
    // Rocha criada (Criar, Elevar) e o plano de Aplainar/Alisar podem subir acima do relevo.
    if (s.op !== 'cut') hi = Math.max(hi, b.maxY);
  }
  // Altura alinhada à grade do mundo (múltiplo de VOXEL), igual em todos os pedaços.
  const minY = Math.floor((lo - 2) / VOXEL) * VOXEL;
  const ny = Math.ceil((hi + 2 - minY) / VOXEL) + 1;
  const topAt = (x: number, z: number) => {
    const fx = Math.min(nx - 1.001, Math.max(0, (x - ox) / VOXEL));
    const fz = Math.min(nz - 1.001, Math.max(0, (z - oz) / VOXEL));
    const i = Math.floor(fx);
    const k = Math.floor(fz);
    const tx = fx - i;
    const tz = fz - k;
    const g = (ii: number, kk: number) => ground[kk * nx + ii];
    return (g(i, k) * (1 - tx) + g(i + 1, k) * tx) * (1 - tz) + (g(i, k + 1) * (1 - tx) + g(i + 1, k + 1) * tx) * tz;
  };
  // Mesmo alcance da grade abaixo (caixa da edição mais uma célula): fora dele a edição não entra no ponto. Assim a
  // normal da borda bate com a grade e não passa pelo contorno (dois ruídos) de cada edição longe dali.
  const reach = near.map((s) => {
    const R = s.radius * DIG_EXTENT + VOXEL;
    const b = shapeBounds(s);
    return { s, R, lo: b.minY - VOXEL, hi: b.maxY + VOXEL };
  });
  const field = (x: number, y: number, z: number, g: number, c = Infinity) => {
    let f = Math.max(g - y, y - c);
    const col = cliffAt(x, z);
    if (col && Math.abs(f) < cliffReach(col)) f = cliffRockAt(layout, col, x, y, z, f);
    for (let n = 0; n < reach.length; n++) {
      const { s, R, lo, hi } = reach[n];
      if (Math.abs(x - s.x) > R || Math.abs(z - s.z) > R || y < lo || y > hi) continue;
      f = editField(s, f, x, y, z, undefined, levelFills(near, n, x, z, g));
    }
    return f;
  };
  const F = new Float32Array(nx * ny * nz);
  const at = (i: number, j: number, k: number) => (k * ny + j) * nx + i;
  for (let k = 0; k < nz; k++) {
    for (let j = 0; j < ny; j++) {
      const y = minY + j * VOXEL;
      const row = (k * ny + j) * nx;
      if (ceil) for (let i = 0; i < nx; i++) F[row + i] = Math.max(ground[k * nx + i] - y, y - ceil[k * nx + i]);
      else for (let i = 0; i < nx; i++) F[row + i] = ground[k * nx + i] - y;
    }
  }
  for (let k = 0; k < nz; k++) {
    for (let i = 0; i < nx; i++) {
      const x = ox + i * VOXEL;
      const z = oz + k * VOXEL;
      const col = cliffAt(x, z);
      if (!col) continue;
      const reachF = cliffReach(col);
      for (let j = 0; j < ny; j++) {
        const q = at(i, j, k);
        if (Math.abs(F[q]) < reachF) F[q] = cliffRockAt(layout, col, x, minY + j * VOXEL, z, F[q]);
      }
    }
  }
  // Na ordem das edições: cada uma age sobre o resultado das anteriores (igual a editSpans na física).
  for (const sp of near) {
    const R = sp.radius * DIG_EXTENT;
    const b = shapeBounds(sp);
    const i0 = Math.max(0, Math.floor((sp.x - R - ox) / VOXEL) - 1);
    const i1 = Math.min(nx - 1, Math.ceil((sp.x + R - ox) / VOXEL) + 1);
    const j0 = Math.max(0, Math.floor((b.minY - minY) / VOXEL) - 1);
    const j1 = Math.min(ny - 1, Math.ceil((b.maxY - minY) / VOXEL) + 1);
    const k0 = Math.max(0, Math.floor((sp.z - R - oz) / VOXEL) - 1);
    const k1 = Math.min(nz - 1, Math.ceil((sp.z + R - oz) / VOXEL) + 1);
    // O contorno irregular (dois ruídos) só depende de (x,z): calculado uma vez por coluna, não a cada altura.
    for (let k = k0; k <= k1; k++) {
      const z = oz + k * VOXEL;
      for (let i = i0; i <= i1; i++) {
        const x = ox + i * VOXEL;
        const rr = digRadiusAt(sp, x, z);
        // Aplainar novo: a metade de baixo só enche se a coluna já tem rocha na faixa (mesma regra de editSpans).
        let fill = true;
        if (sp.support) {
          const h = Math.sqrt(Math.max(0, rr * rr - (x - sp.x) ** 2 - (z - sp.z) ** 2)) * sp.v;
          const p = sp.y + sp.sx * (x - sp.x) + sp.sz * (z - sp.z);
          fill = false;
          for (let j = j0; j <= j1 && !fill; j++) {
            const y = minY + j * VOXEL;
            if (y > p - h && y < p && F[at(i, j, k)] > 0) fill = true;
          }
        }
        for (let j = j0; j <= j1; j++) {
          const q = at(i, j, k);
          F[q] = editField(sp, F[q], x, minY + j * VOXEL, z, rr, fill);
        }
      }
    }
  }
  // F num ponto da grade, também fora dela (uma volta a mais): pelo campo exato, com a altura do chão naquele ponto,
  // que é o mesmo valor que o pedaço vizinho tem na grade dele.
  const outside = new Map<number, number>();
  const FA = (i: number, j: number, k: number) => {
    if (i >= 0 && j >= 0 && k >= 0 && i < nx && j < ny && k < nz) return F[at(i, j, k)];
    const key = ((k + 2) * (ny + 4) + (j + 2)) * (nx + 4) + (i + 2);
    let f = outside.get(key);
    if (f === undefined) {
      const x = ox + i * VOXEL;
      const z = oz + k * VOXEL;
      f = field(x, minY + j * VOXEL, z, groundHeight(layout, x, z), cave ? ceilingHeight(layout, x, z) : Infinity);
      outside.set(key, f);
    }
    return f;
  };
  /**
   * Normal no ponto (i+fx, j+fy, k+fz) da grade: gradiente de F nos 8 cantos da célula, misturado pela posição. Na
   * borda do pedaço lê a volta de fora (FA): o vizinho calcula o mesmo vértice com os mesmos números, e as normais
   * batem na emenda (antes a borda usava o campo exato, que não bate com a grade nas quinas dos blocos de rocha).
   */
  const gridNormal = (i: number, j: number, k: number, fx: number, fy: number, fz: number) => {
    let gx = 0;
    let gy = 0;
    let gz = 0;
    for (let q = 0; q < 8; q++) {
      const c = CORNERS[q];
      const w = (c[0] ? fx : 1 - fx) * (c[1] ? fy : 1 - fy) * (c[2] ? fz : 1 - fz);
      if (!w) continue;
      const ci = i + c[0];
      const cj = j + c[1];
      const ck = k + c[2];
      gx += (w * (FA(ci + 1, cj, ck) - FA(ci - 1, cj, ck))) / 2;
      gy += (w * (FA(ci, cj + 1, ck) - FA(ci, cj - 1, ck))) / 2;
      gz += (w * (FA(ci, cj, ck + 1) - FA(ci, cj, ck - 1))) / 2;
    }
    const l = Math.hypot(gx, gy, gz) || 1;
    return [-gx / l, -gy / l, -gz / l];
  };
  // A textura vem do material triplanar (posição no mundo): não precisa mais copiar a UV do modelo.
  const glbUv = null as ((x: number, y: number, z: number, open: boolean) => [number, number]) | null;
  const positions: number[] = [];
  const normals: number[] = [];
  const colors: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  const cellVert = new Int32Array((nx - 1) * (ny - 1) * (nz - 1)).fill(-1);
  const cidx = (i: number, j: number, k: number) => (k * (ny - 1) + j) * (nx - 1) + i;
  const v = new Array<number>(8);
  for (let k = 0; k < nz - 1; k++) {
    for (let j = 0; j < ny - 1; j++) {
      for (let i = 0; i < nx - 1; i++) {
        let mask = 0;
        for (let q = 0; q < 8; q++) {
          const c = CORNERS[q];
          v[q] = F[at(i + c[0], j + c[1], k + c[2])];
          if (v[q] > 0) mask |= 1 << q;
        }
        if (mask === 0 || mask === 255) continue;
        let sx = 0;
        let sy = 0;
        let sz = 0;
        let n = 0;
        for (const [p, q] of EDGES) {
          if (v[p] > 0 === v[q] > 0) continue;
          const t = v[p] / (v[p] - v[q]);
          const A = CORNERS[p];
          const B = CORNERS[q];
          sx += A[0] + (B[0] - A[0]) * t;
          sy += A[1] + (B[1] - A[1]) * t;
          sz += A[2] + (B[2] - A[2]) * t;
          n++;
        }
        const x = ox + (i + sx / n) * VOXEL;
        const y = minY + (j + sy / n) * VOXEL;
        const z = oz + (k + sz / n) * VOXEL;
        // Normal pela grade já calculada (barato; na borda lê a volta de fora, igual ao pedaço vizinho).
        const nrm = gridNormal(i, j, k, sx / n, sy / n, sz / n);
        cellVert[cidx(i, j, k)] = positions.length / 3;
        positions.push(x, y, z);
        normals.push(nrm[0], nrm[1], nrm[2]);
        if (cave) {
          const o = layout === underLayout ? SUBTERRA_ORIGIN : NO_OFFSET;
          uvs.push(...rockUv(x, y, z, nrm[0], nrm[1], nrm[2]));
          colors.push(...caveVertexColor(x - o.x, y - o.y, z - o.z, nrm[0], nrm[1], nrm[2]));
          continue;
        }
        const open = nrm[1] > 0.75 && y > topAt(x, z) - 0.6;
        uvs.push(...(glbUv ? glbUv(x, y, z, open) : rockUv(x, y, z, nrm[0], nrm[1], nrm[2])));
        const shade =
          0.86 +
          0.1 * Math.sin(y * 1.9 + Math.sin(x * 0.45) * 1.6 + Math.sin(z * 0.38) * 1.3) +
          0.06 * Math.sin(x * 2.7 + z * 3.3 + y * 1.1);
        if (open) colors.push(0.42 * shade, 0.56 * shade, 0.24 * shade, 1);
        else colors.push(0.6 * shade, 0.48 * shade, 0.38 * shade, 1);
      }
    }
  }
  const quad = (a: number, b: number, c: number, d: number, flip: boolean) => {
    const va = cellVert[a];
    const vb = cellVert[b];
    const vc = cellVert[c];
    const vd = cellVert[d];
    if (va < 0 || vb < 0 || vc < 0 || vd < 0) return;
    if (flip) indices.push(va, vc, vb, va, vd, vc);
    else indices.push(va, vb, vc, va, vc, vd);
  };
  // Só as arestas que saem dos pontos deste pedaço (índices 1..N): cada face é feita por um pedaço só.
  for (let k = 1; k <= N; k++) {
    for (let j = 1; j < ny - 1; j++) {
      for (let i = 1; i <= N; i++) {
        const s0 = F[at(i, j, k)] > 0;
        if (s0 !== F[at(i + 1, j, k)] > 0)
          quad(cidx(i, j - 1, k - 1), cidx(i, j, k - 1), cidx(i, j, k), cidx(i, j - 1, k), s0);
        if (s0 !== F[at(i, j + 1, k)] > 0)
          quad(cidx(i - 1, j, k - 1), cidx(i - 1, j, k), cidx(i, j, k), cidx(i, j, k - 1), s0);
        if (s0 !== F[at(i, j, k + 1)] > 0)
          quad(cidx(i - 1, j - 1, k), cidx(i, j - 1, k), cidx(i, j, k), cidx(i - 1, j, k), s0);
      }
    }
  }
  if (seam) cutAtSeam(indices, positions, seam, layout === underLayout);
  if (!indices.length) return null;
  // Triângulo com cantos em ilhas diferentes da textura do GLB esticaria a imagem por cima da borda da ilha (o
  // contorno amarelo aparecia na pedra). Esses ganham vértices próprios, todos com a UV do centro do triângulo.
  if (glbUv) {
    const vcount = positions.length / 3;
    for (let q = 0; q < indices.length; q += 3) {
      const tri = [indices[q], indices[q + 1], indices[q + 2]];
      if (tri.some((t) => t >= vcount)) continue;
      let spread = 0;
      for (let a = 0; a < 3; a++) {
        const b = (a + 1) % 3;
        spread = Math.max(
          spread,
          Math.abs(uvs[tri[a] * 2] - uvs[tri[b] * 2]) + Math.abs(uvs[tri[a] * 2 + 1] - uvs[tri[b] * 2 + 1]),
        );
      }
      if (spread < 0.01) continue;
      const c = [0, 1, 2].map(
        (kk) => (positions[tri[0] * 3 + kk] + positions[tri[1] * 3 + kk] + positions[tri[2] * 3 + kk]) / 3,
      );
      const cny = (normals[tri[0] * 3 + 1] + normals[tri[1] * 3 + 1] + normals[tri[2] * 3 + 1]) / 3;
      const [u, w] = glbUv(c[0], c[1], c[2], cny > 0.75 && c[1] > topAt(c[0], c[2]) - 0.6);
      for (let a = 0; a < 3; a++) {
        const src = tri[a];
        const dst = positions.length / 3;
        positions.push(positions[src * 3], positions[src * 3 + 1], positions[src * 3 + 2]);
        normals.push(normals[src * 3], normals[src * 3 + 1], normals[src * 3 + 2]);
        colors.push(colors[src * 4], colors[src * 4 + 1], colors[src * 4 + 2], colors[src * 4 + 3]);
        uvs.push(u, w);
        indices[q + a] = dst;
      }
    }
  }
  const mesh = new Mesh(`dig-vox-${x0}_${z0}`, scene);
  const data = new VertexData();
  data.positions = positions;
  data.normals = normals;
  data.colors = colors;
  data.uvs = uvs;
  data.indices = indices;
  data.applyToMesh(mesh);
  if (cave) {
    mesh.material = caveMaterial(scene);
    mesh.isPickable = false;
    return mesh;
  }
  // Com o GLB carregado, o volume usa o material da montanha (mesma textura de pedra) e não as cores por vértice.
  // Cor por vértice só como marca para o material: vermelho 0,98 = dentro do morro (abaixo do relevo), sem grama;
  // verde 0,98 = leito de vale cheio (areia, igual ao fundo desenhado fora do terreno de voxels).
  const hm = layout.heightmap;
  const inland = inlandWaterOf(layout);
  const lakeBed = (x: number, z: number) => {
    if (!hm || !inland) return false;
    const i = Math.round((x - hm.minX) / hm.cell);
    const k = Math.round((z - hm.minZ) / hm.cell);
    return i >= 0 && k >= 0 && i < hm.cols && k < hm.rows && inland[k * hm.cols + i] === 1;
  };
  // Abaixo do relevo é rocha nos cortes da Remover e debaixo de rocha (caverna). O chão aberto que Rebaixar,
  // Aplainar e Alisar deixam abaixo do relevo continua com grama.
  const rocky = (x: number, y: number, z: number) => {
    if (y >= topAt(x, z) - 0.5) return false;
    const yy = y + 0.3;
    for (const { s, R, lo, hi } of reach) {
      if (s.op !== 'cut' || s.cap === Infinity) continue;
      if (Math.abs(x - s.x) > R || Math.abs(z - s.z) > R || yy < lo || yy > hi) continue; // longe: fora do corte
      if (editField(s, 1, x, yy, z) < 0) return true;
    }
    return solidSpans(layout, x, z).some((sp) => sp.lo > y + 0.3);
  };
  const marks: number[] = [];
  for (let q = 0; q < positions.length; q += 3) {
    const inside = rocky(positions[q], positions[q + 1], positions[q + 2]);
    marks.push(inside ? 0.98 : 1, lakeBed(positions[q], positions[q + 2]) ? 0.98 : 1, 1, 1);
  }
  mesh.setVerticesData('color', marks, false, 4);
  mesh.material = terrainMaterial(scene, layout.seaLevel ?? 0);
  mesh.isPickable = false;
  return mesh;
}

/**
 * Refaz o terreno da Camada 1 a partir do layout atual: os pedaços de voxels em volta da câmera (só os que a
 * pincelada tocou), a malha simples ao longe, os blocos cavados, os túneis e a água. Chamado ao carregar e a cada
 * pincelada do editor (o layout traz as pinceladas atuais).
 */
export function rebuildLevel1Terrain(scene: Scene, layout: LevelLayout): void {
  const t0 = performance.now();
  const lap: [string, number][] = [];
  const mark = (name: string) => lap.push([name, performance.now()]);

  createDigMesh(scene, layout, openDugColumns(layout));
  mark('blocos cavados');
  const hm = layout.heightmap;
  // Subterra: só os voxels (com o teto), as obras e os túneis; sem pintura do chão, malha de longe nem mar.
  if (hm?.ceilingData) {
    createVoxelTerrain(scene, layout);
    updateStoneBridges(scene, layout);
    rebuildTunnels(scene, layout);
    return;
  }
  if (hm) {
    terrainMaterial(scene, layout.seaLevel ?? 0);
    // Pintura do chão (Terra, Grama, Rocha, Caminho): o material do terreno lê o mapa de pintura.
    setTerrainPaint(layout.surfacePaint ?? [], {
      minX: hm.minX,
      minZ: hm.minZ,
      width: (hm.cols - 1) * hm.cell,
      depth: (hm.rows - 1) * hm.cell,
    });
  }
  createFarTerrain(scene, layout);
  mark('malha de longe');
  // Cada pedaço de voxels só é refeito quando mudam as pinceladas que o tocam ou o chão debaixo dele.
  createVoxelTerrain(scene, layout);
  mark('voxels');
  updateStoneBridges(scene, layout);
  mark('pontes');
  rebuildTunnels(scene, layout);
  mark('túneis');
  // Lagos e rios pintados no editor (mesma lâmina da Camada 2); só refaz quando a água ou o relevo mudam.
  const waterSig = hm?.water
    ? JSON.stringify([layout.surfacePaint?.filter((p) => p.kind === 'w'), layout.terrain, layout.sculpt])
    : '';
  // A água pintada é nascente da simulação (SimWater.ts, desenhada à parte); a lâmina fixa antiga não existe mais.
  if (waterSig !== lastWaterSig) {
    lastWaterSig = waterSig;
    scene.getMeshByName('water2')?.dispose(false, true);
  }
  updateSeaMask(scene, layout);
  mark('água');
  // Em dev, avisa no console quando a remontagem passa de 50 ms (com o tempo de cada parte).
  const total = performance.now() - t0;
  if (import.meta.env.DEV && total > 50) {
    let prev = t0;
    const parts = lap.map(([n, t]) => {
      const d = `${n} ${(t - prev).toFixed(0)}ms`;
      prev = t;
      return d;
    });
    console.info(`[relevo] remontagem ${total.toFixed(0)}ms: ${parts.join(', ')}`);
  }
}

/** Pontos (em células do mapa de alturas) entre os vértices da malha de longe: 4 células = 3 m. */
const FAR_STEP = 4;
/** Lado de cada bloco da malha de longe, em vértices (24 × 3 m = 72 m): a câmera só desenha os blocos que vê. */
const FAR_TILE = 24;
/**
 * A malha de longe fica este tanto (m) abaixo do chão. Ela segue a altura de verdade em cada vértice: antes era o
 * menor chão num raio de 5 m e depois a média dos vizinhos (para não furar os voxels), e de longe as montanhas
 * ficavam até dezenas de metros mais baixas e "cresciam" na frente do jogador quando os voxels chegavam. Agora ela
 * some dentro do raio em que os voxels já estão prontos (setFarTerrainCut, no shader), então não fura nada.
 */
const FAR_SINK = 0.3;
/** Blocos da malha de longe, com a caixa (x, z) e a assinatura (alturas e pinceladas) com que foram montados. */
const farTiles = new Map<string, { mesh: Mesh | null; x0: number; z0: number; x1: number; z1: number; sig: string }>();

/**
 * Malha simples do mapa inteiro (um vértice a cada FAR_STEP células, pela altura da física), para além do raio dos
 * voxels. Por blocos: uma pincelada só refaz os blocos em que a altura mudou.
 */
function createFarTerrain(scene: Scene, layout: LevelLayout): void {
  const hm = layout.heightmap;
  if (!hm) return;
  const { cols, rows, cell, minX, minZ, data } = hm;
  const base = hm.baseData;
  // Tábuas das pontes de madeira não são relevo: a malha de longe não sobe até o piso delas.
  const shapes = editShapes(layout).filter((s) => !s.box);
  const ni = Math.floor((cols - 1) / FAR_STEP);
  const nj = Math.floor((rows - 1) / FAR_STEP);
  for (let tj = 0; tj * FAR_TILE < nj; tj++) {
    for (let ti = 0; ti * FAR_TILE < ni; ti++) {
      const i0 = ti * FAR_TILE;
      const j0 = tj * FAR_TILE;
      const i1 = Math.min(ni, i0 + FAR_TILE);
      const j1 = Math.min(nj, j0 + FAR_TILE);
      let sum = 0;
      for (let j = j0; j <= j1; j++) {
        for (let i = i0; i <= i1; i++) {
          const k = j * FAR_STEP * cols + i * FAR_STEP;
          sum += data[k] + (base ? base[k] * 1e-3 : 0);
        }
      }
      // Pinceladas que tocam o bloco: entram na assinatura e na altura.
      const bx0 = minX + i0 * FAR_STEP * cell;
      const bx1 = minX + i1 * FAR_STEP * cell;
      const bz0 = minZ + j0 * FAR_STEP * cell;
      const bz1 = minZ + j1 * FAR_STEP * cell;
      const touch = shapes.filter(
        (s) =>
          s.x + s.radius * DIG_EXTENT >= bx0 &&
          s.x - s.radius * DIG_EXTENT <= bx1 &&
          s.z + s.radius * DIG_EXTENT >= bz0 &&
          s.z - s.radius * DIG_EXTENT <= bz1,
      );
      const sig = `${sum}|${touch.length ? JSON.stringify(touch) : ''}`;
      const key = `${ti},${tj}`;
      const old = farTiles.get(key);
      if (old && old.sig === sig && (!old.mesh || !old.mesh.isDisposed())) continue;
      old?.mesh?.dispose(false, false);
      const w = i1 - i0 + 1;
      const positions: number[] = [];
      const indices: number[] = [];
      for (let j = j0; j <= j1; j++) {
        for (let i = i0; i <= i1; i++) {
          const x = minX + i * FAR_STEP * cell;
          const z = minZ + j * FAR_STEP * cell;
          positions.push(x, farHeight(layout, touch, x, z) - FAR_SINK, z);
        }
      }
      for (let j = 0; j < j1 - j0; j++) {
        for (let i = 0; i < i1 - i0; i++) {
          const a = j * w + i;
          const b = a + 1;
          const c = a + w;
          const d = c + 1;
          indices.push(a, b, c, d, c, b); // Babylon desenha a face da frente no sentido horário
        }
      }
      let mesh: Mesh | null = null;
      if (indices.length) {
        const normals: number[] = [];
        VertexData.ComputeNormals(positions, indices, normals);
        mesh = new Mesh(`longe1-${key}`, scene);
        const vd = new VertexData();
        vd.positions = positions;
        vd.indices = indices;
        vd.normals = normals;
        vd.applyToMesh(mesh, false);
        mesh.material = terrainFarMaterial(scene, layout.seaLevel ?? 0);
        mesh.isPickable = false;
        mesh.freezeWorldMatrix();
      }
      farTiles.set(key, {
        mesh,
        x0: minX + i0 * FAR_STEP * cell,
        z0: minZ + j0 * FAR_STEP * cell,
        x1: minX + i1 * FAR_STEP * cell,
        z1: minZ + j1 * FAR_STEP * cell,
        sig,
      });
    }
  }
}

/** Altura da malha de longe em (x, z): o topo da rocha, com as pinceladas (rochas criadas, ilhas, cortes). */
function farHeight(layout: LevelLayout, touch: EditShape[], x: number, z: number): number {
  const g = groundHeight(layout, x, z);
  if (!touch.length) return g;
  const spans = editSpans(touch, x, z, g);
  return spans.length ? spans[spans.length - 1].hi : g;
}

/**
 * Esconde os blocos da malha de longe que ficam inteiros dentro do raio dos voxels, mas só quando todos os pedaços
 * de voxels por cima deles já estão montados (senão abriria um buraco para o céu enquanto eles carregam).
 */
function updateFarTiles(cam: { x: number; z: number }): void {
  // Raio em que todo pedaço de voxels já está na tela: a malha de longe some dentro dele (no shader). Todo ponto a
  // menos de voxelView - meia diagonal do pedaço cai num pedaço pedido (menos o que a câmera andou desde a lista);
  // cada pedaço ainda na fila sem malha encolhe o raio até a beira dele.
  let ready = voxelView - VOXEL_CHUNK * Math.SQRT1_2 - VOXEL_STREAM_STEP;
  for (const [key, job] of voxelQueue) {
    if (voxelChunks.has(key) || isUnderKey(key)) continue;
    const dx = Math.max(job.x0 - cam.x, 0, cam.x - job.x0 - VOXEL_CHUNK);
    const dz = Math.max(job.z0 - cam.z, 0, cam.z - job.z0 - VOXEL_CHUNK);
    ready = Math.min(ready, Math.hypot(dx, dz));
  }
  setFarTerrainCut(ready);
  const inside = voxelView - VOXEL_CHUNK;
  for (const t of farTiles.values()) {
    if (!t.mesh) continue;
    const covered =
      Math.hypot(t.x0 - cam.x, t.z0 - cam.z) < inside &&
      Math.hypot(t.x1 - cam.x, t.z0 - cam.z) < inside &&
      Math.hypot(t.x0 - cam.x, t.z1 - cam.z) < inside &&
      Math.hypot(t.x1 - cam.x, t.z1 - cam.z) < inside &&
      chunksReady(t.x0, t.z0, t.x1, t.z1);
    t.mesh.setEnabled(!covered);
  }
}

/** Todos os pedaços de voxels sobre a caixa já estão na tela (montados e sem refazer pendente). */
function chunksReady(x0: number, z0: number, x1: number, z1: number): boolean {
  for (let cx = Math.floor(x0 / VOXEL_CHUNK); cx * VOXEL_CHUNK < x1; cx++) {
    for (let cz = Math.floor(z0 / VOXEL_CHUNK); cz * VOXEL_CHUNK < z1; cz++) {
      const key = `${cx},${cz}`;
      if (!voxelChunks.has(key) || voxelQueue.has(key)) return false;
    }
  }
  return true;
}

let lastWaterSig = '';

/** Redesenha os túneis (piso, teto e bordas) a partir do layout atual. */
function rebuildTunnels(scene: Scene, layout: LevelLayout): void {
  for (const n of scene.transformNodes.filter((t) => t.name === 'tunnel-holder')) n.dispose(false, true);
  createTunnelModules(scene, layout, (x, z) => itemTag('tunnel', x, z));
}

/**
 * Camada 1: a ilha desenhada a partir do mapa de alturas (gerado do antigo mundo.glb por scripts/bake-layer1-height.mjs):
 * terreno de voxels em volta da câmera e malha simples ao longe. O GLB não é mais carregado. A física pisa no
 * mesmo mapa de alturas, então o que se vê é o que se pisa.
 */
export function buildLevel1(scene: Scene, layerId = 1): LevelLayout {
  if (isWorldLayer(layerId)) setUniformBiome('campos');
  const layout = buildLayout(layerId);
  level1Scene = scene;

  // Dia claro, com o tom da vegetação (verde, areia e terra) no rebote do chão.
  const sunColor = new Color3(1, 0.94, 0.8);
  const bounce = new Color3(0.4, 0.42, 0.28);
  const lights = applyAtmosphere(scene, {
    name: '1',
    sky: new Color3(0.72, 0.84, 0.92),
    sun: sunColor,
    bounce,
    sunDirection: new Vector3(-0.5, -1, -0.35),
    // Céu aberto: enxerga a ilha inteira, com um véu leve que azula as montanhas ao longe.
    fogDensity: 0.0006,
  });
  // Ciclo de dia e noite: o céu move o sol e as luas e acerta essas luzes a cada quadro.
  createSky(scene, { ...lights, sunColor, bounce });
  createUnderAtmosphere(scene, layout, lights);
  // Sombras do sol (e do luar) e raios de sol entre copas e montanhas.
  createSunLighting(scene, lights.sun);

  setTerrainBiomes(scene, layout);
  createGrassField(scene, layout);
  createSea(scene, layout);
  rebuildLevel1Terrain(scene, layout);
  if (import.meta.env.DEV)
    (window as unknown as { __rebuildL1?: () => void }).__rebuildL1 = () => rebuildLevel1Terrain(scene, layout);

  createEditedProps(scene, layout, () => LAYER_CEILING);

  // Árvores colocadas no editor (modelo leve; o tronco tem colisão no shared).
  if (layout.trees?.length) void loadTrees(scene, layout, createRng(11));

  for (const room of layout.rooms) {
    if (room.feature === 'merchant') createMerchantNpc(scene, room.x, room.z, groundHeight(layout, room.x, room.z));
  }
  if (isWorldLayer(layerId)) createVault(scene, portalFloor(layout, WORLD_VAULT.x, WORLD_VAULT.z));
  for (const portal of layout.portals) {
    createPortalVisual(
      scene,
      portal.x,
      portal.z,
      portal.radius,
      portal.yaw,
      portalFloor(layout, portal.x, portal.z, portal.y),
      portalClearance(layout, portal.x, portal.z, portal.y),
    );
  }
  return layout;
}

const SEA_SIZE = 4000;
const SEA_MASK_RES = 2048;
/** Tamanho (m) de cada repetição das ondinhas do mar e dos lagos de vale. */
const SEA_RIPPLE_TILE = 14;
/** Correnteza das ondinhas (repetições por segundo, ~0,3 m/s) e o vai e volta do marulho (amplitude e ritmo). */
const SEA_DRIFT = 0.02;
const SEA_SWAY = 0.06;
const SEA_SWAY_RATE = 0.5;
/** Tamanho (m) de cada repetição das ondas do mar e quanto elas andam (repetições por segundo). */
const SEA_WAVE_TILE = 18;
const SEA_WAVE_SPEED = 0.03;
let seaMaskData: number[] | undefined;
let seaMaskSea: object | undefined;

/**
 * Mar raso perto da costa (até 6 m de fundura): desenhado com a mesma lâmina dos lagos, para as
 * duas águas ficarem iguais. O mar mais fundo continua sendo o plano `mar1`.
 */
function seaShelf(hm: { data: number[] }, water: Float32Array, sea: number, k: number): boolean {
  return Math.abs(water[k] - sea) < 0.01 && sea * 100 - hm.data[k] < 600;
}

/** Fundura (m) em que a lâmina do mar raso começa a sumir e em que já sumiu (antes do limite de 6 m de seaShelf). */
const SHELF_FADE_FROM = 3;
const SHELF_FADE_TO = 5.6;
/** Distância (m) da borda do mapa de alturas em que o mar raso some (o mapa acaba numa linha reta). */
const SHELF_EDGE_FADE = 170;

function smooth01(a: number, b: number, v: number): number {
  const t = Math.min(1, Math.max(0, (v - a) / (b - a)));
  return t * t * (3 - 2 * t);
}

/** Distância (m) de (x, z) até a borda do mapa de alturas. */
function edgeDistance(
  hm: { minX: number; minZ: number; cols: number; rows: number; cell: number },
  x: number,
  z: number,
) {
  const maxX = hm.minX + (hm.cols - 1) * hm.cell;
  const maxZ = hm.minZ + (hm.rows - 1) * hm.cell;
  // Torta: a borda do mapa é reta, e o mar raso que some nela não pode desenhar uma linha reta.
  const wobble = 45 * Math.sin(x * 0.011 + Math.sin(z * 0.017) * 2.2) + 25 * Math.sin(z * 0.023 - x * 0.007);
  return Math.min(x - hm.minX, maxX - x, z - hm.minZ, maxZ - z) + wobble;
}

/** Quanto (0–1) da lâmina do mar raso aparece; o resto é o plano do mar aberto por baixo. */
function shelfFade(depth: number, edge: number): number {
  return (1 - smooth01(SHELF_FADE_FROM, SHELF_FADE_TO, depth)) * smooth01(0, SHELF_EDGE_FADE, edge);
}

/** Passo (em células) da grade da lâmina dos vales cheios: 2 células = 1,5 m, fino para a cor seguir o fundo. */
const VALLEY_WATER_STEP = 2;
/** Cor da água dos vales no raso e no fundo (a mesma paleta da água da Camada 2) e fundura (m) em que já é funda. */
// Mar tropical: turquesa claro no raso, azul forte no fundo.
const VALLEY_SHALLOW: [number, number, number] = [0.3, 0.82, 0.8];
const VALLEY_DEEP: [number, number, number] = [0.08, 0.5, 0.76]; // o mesmo azul do plano do mar (mar1)
const VALLEY_DEEP_AT = 3;

/**
 * Água dos vales cheios (seaWater acima do nível do mar): lâmina plana no nível de cada vale. A cor e a transparência
 * vêm da fundura em cada ponto (clara e transparente no raso, escura no fundo), então o relevo do leito aparece; na
 * beira a água some aos poucos até o chão, em vez de terminar numa borda quadrada.
 */
function createValleyWater(scene: Scene, layout: LevelLayout, water: Float32Array, mat: StandardMaterial): void {
  scene.getMeshByName('vale1')?.dispose(false, false);
  const hm = layout.heightmap!;
  const { cols, rows, cell, minX, minZ } = hm;
  const sea = layout.seaLevel ?? 0;
  const positions: number[] = [];
  const indices: number[] = [];
  const uvs: number[] = [];
  const colors: number[] = [];
  // A lâmina passa SHORE_REACH células além da margem e some onde o chão fica acima dela (transparência pela fundura).
  const SHORE_REACH = 3;
  const reach = new Float32Array(cols * rows).fill(NaN);
  // Primeiro a água entra em todo chão abaixo do nível ligado a ela: a praia (valleyBeach) rebaixa a margem depois
  // do cálculo do mar, e ali sobrava chão abaixo da água sem lâmina, com a borda em dentes de 1,5 m.
  const level = new Float32Array(cols * rows).fill(NaN);
  const queue: number[] = [];
  for (let k = 0; k < water.length; k++) {
    if (!(water[k] > sea + 0.01) && !seaShelf(hm, water, sea, k)) continue;
    level[k] = water[k];
    queue.push(k);
  }
  for (let n = 0; n < queue.length; n++) {
    const k = queue[n];
    const i = k % cols;
    for (const q of [i > 0 ? k - 1 : -1, i < cols - 1 ? k + 1 : -1, k - cols, k + cols]) {
      if (q < 0 || q >= level.length || !Number.isNaN(level[q])) continue;
      if (hm.data[q] >= level[k] * 100 + 5) continue;
      level[q] = level[k];
      queue.push(q);
    }
  }
  for (const k of queue) {
    const i = k % cols;
    const j = (k - i) / cols;
    for (let dj = -SHORE_REACH; dj <= SHORE_REACH; dj++) {
      for (let di = -SHORE_REACH; di <= SHORE_REACH; di++) {
        const ii = i + di;
        const jj = j + dj;
        if (ii < 0 || jj < 0 || ii >= cols || jj >= rows) continue;
        const q = jj * cols + ii;
        if (!(reach[q] >= level[k])) reach[q] = level[k];
      }
    }
  }
  const S = VALLEY_WATER_STEP;
  // Vértices da grade de S em S células, um por ponto, com o nível do vale que chega ali.
  const gw = Math.floor((cols - 1) / S) + 1;
  const gh = Math.floor((rows - 1) / S) + 1;
  const vert = new Int32Array(gw * gh).fill(-1);
  const vertex = (gi: number, gj: number, level: number) => {
    const g = gj * gw + gi;
    if (vert[g] >= 0) return vert[g];
    const x = minX + gi * S * cell;
    const z = minZ + gj * S * cell;
    positions.push(x, level, z);
    uvs.push(x / SEA_RIPPLE_TILE, z / SEA_RIPPLE_TILE);
    // Fundura até o leito (com os cortes de rocha): define a cor e a transparência deste ponto.
    const depth = level - walkFloor(layout, x, z, groundHeight(layout, x, z) + 2);
    const t = Math.min(1, Math.max(0, depth / VALLEY_DEEP_AT));
    const deep = t * t * (3 - 2 * t);
    const c = VALLEY_SHALLOW.map((v, n) => v + (VALLEY_DEEP[n] - v) * deep);
    // A lâmina não some na beira: o chão, acima do nível, a cobre exatamente na curva da margem (a espuma é desenhada
    // no chão, ver TerrainMaterial). Sumir pela fundura em cada vértice deixava a beira em degraus de 1,5 m.
    // Mar raso: some aos poucos no fundo e perto da borda do mapa, onde o plano do mar (mar1) já aparece por baixo
    // (ver updateSeaMask). Sem isso a faixa turquesa terminava numa linha dura contra o azul do mar aberto.
    const fade = Math.abs(level - sea) < 0.01 ? shelfFade(depth, edgeDistance(hm, x, z)) : 1;
    colors.push(c[0], c[1], c[2], (0.4 + 0.4 * deep) * fade); // transparente o bastante para a areia do fundo aparecer
    vert[g] = positions.length / 3 - 1;
    return vert[g];
  };
  for (let gj = 0; gj < gh - 1; gj++) {
    for (let gi = 0; gi < gw - 1; gi++) {
      // Nível do quadrado: o de qualquer canto que tenha água (todos os cantos do mesmo vale têm o mesmo).
      let level = NaN;
      for (let n = 0; n < 4; n++) {
        const lv = reach[(gj + (n >> 1)) * S * cols + (gi + (n & 1)) * S];
        if (!Number.isNaN(lv)) level = lv;
      }
      if (Number.isNaN(level)) continue;
      const a = vertex(gi, gj, level);
      const b = vertex(gi + 1, gj, level);
      const c = vertex(gi, gj + 1, level);
      const d = vertex(gi + 1, gj + 1, level);
      indices.push(a, c, b, d, b, c);
    }
  }
  if (!indices.length) return;
  const mesh = new Mesh('vale1', scene);
  const vd = new VertexData();
  vd.positions = positions;
  vd.indices = indices;
  vd.uvs = uvs;
  vd.colors = colors;
  vd.normals = positions.map((_, n) => (n % 3 === 1 ? 1 : 0));
  vd.applyToMesh(mesh, false);
  mesh.hasVertexAlpha = true;
  // Material próprio: as ondinhas pintadas do mar por cima da cor da fundura (cor por vértice).
  const vm = new StandardMaterial('vale1-mat', scene);
  vm.diffuseColor = new Color3(1, 1, 1);
  // Sem textura de cor: as ondinhas pintadas manchavam o raso de escuro. O brilho das ondas vem do mapa de normais.
  vm.emissiveColor = new Color3(0.06, 0.16, 0.2);
  vm.emissiveFresnelParameters = mat.emissiveFresnelParameters?.clone() ?? null;
  vm.bumpTexture = waveNormalTexture(scene, 'lago'); // animada em createSea
  vm.specularColor = mat.specularColor.clone();
  vm.specularPower = mat.specularPower;
  vm.alpha = 0.999; // abaixo de 1: o Babylon desenha como transparente e usa o alfa de cada vértice
  vm.backFaceCulling = false;
  dimAtNight(vm);
  mesh.material = vm;
  mesh.alphaIndex = 1; // por cima do plano do mar (mar1)
  mesh.isPickable = false;
}

/**
 * Mapa da água para o material do terreno (setTerrainWater): nível do mar, dos vales cheios e dos rios, um ponto a
 * cada 2 células, alargado 2 pontos além da margem. O chão abaixo do nível vira leito molhado (sem grama debaixo
 * d'água); o corte exato é pela altura do chão, então o alargamento não pinta a margem seca.
 */
function updateTerrainWater(scene: Scene, layout: LevelLayout, water: Float32Array): void {
  const hm = layout.heightmap!;
  const { cols, rows, cell, minX, minZ } = hm;
  const S = 2;
  const w = Math.ceil(cols / S);
  const h = Math.ceil(rows / S);
  const levels = new Float32Array(w * h).fill(NaN);
  const put = (i: number, j: number, lv: number) => {
    if (i < 0 || j < 0 || i >= cols || j >= rows || Number.isNaN(lv)) return;
    const t = Math.floor(j / S) * w + Math.floor(i / S);
    if (!(levels[t] >= lv)) levels[t] = lv;
  };
  for (let k = 0; k < water.length; k++) put(k % cols, Math.floor(k / cols), water[k]);
  // Só água de nível plano (mar, vales e lagos do recorte): rio desce, e um nível por ponto da grade de 1,5 m deixava
  // dentes de areia na margem dele.
  const box = waterGrid(layout);
  const flow = box && box !== hm ? waterFlow(layout) : undefined;
  if (box && flow) {
    const offI = Math.round((box.minX - minX) / cell);
    const offJ = Math.round((box.minZ - minZ) / cell);
    for (let k = 0; k < flow.kind.length; k++) {
      if (!flow.kind[k] || Number.isNaN(flow.level[k])) continue;
      const bi = k % box.cols;
      put(bi + offI, (k - bi) / box.cols + offJ, flow.level[k]);
    }
  }
  const spread = levels.slice();
  for (let t = 0; t < levels.length; t++) {
    if (Number.isNaN(levels[t])) continue;
    const ti = t % w;
    const tj = (t - ti) / w;
    for (let dj = -2; dj <= 2; dj++) {
      for (let di = -2; di <= 2; di++) {
        const ii = ti + di;
        const jj = tj + dj;
        if (ii < 0 || jj < 0 || ii >= w || jj >= h) continue;
        const q = jj * w + ii;
        if (!(spread[q] >= levels[t])) spread[q] = levels[t];
      }
    }
  }
  setTerrainWater(scene, spread, w, h, {
    minX: minX - cell / 2,
    minZ: minZ - cell / 2,
    width: w * S * cell,
    depth: h * S * cell,
  });
}

function updateSeaMask(scene: Scene, layout: LevelLayout): void {
  const hm = layout.heightmap;
  const mat = scene.getMeshByName('mar1')?.material as StandardMaterial | undefined;
  if (!hm || !mat || layout.seaLevel === undefined) return;
  // Refaz quando muda o relevo ou só a água do mar (canal cavado que enche: hm.sea novo com as mesmas alturas).
  if (seaMaskData === hm.data && seaMaskSea === hm.sea) return;
  seaMaskData = hm.data;
  seaMaskSea = hm.sea;
  const water = seaWaterOf(layout)!;
  const ocean = (k: number) => Math.abs(water[k] - layout.seaLevel!) < 0.01; // vale cheio tem nível próprio: lâmina à parte
  const N = SEA_MASK_RES;
  const px = SEA_SIZE / N;
  const pixels = new Uint8Array(N * N * 4);
  // 2 = mar, 1 = lago de vale (o mar nunca aparece ali), 0 = terra.
  const kind = new Uint8Array(N * N);
  // Opacidade do plano do mar sob o mar raso: nenhuma no raso (a lâmina da costa desenha), cheia onde a lâmina já
  // sumiu (shelfFade), então as duas águas se misturam numa faixa em vez de uma linha.
  const shelfAlpha = new Uint8Array(N * N);
  for (let r = 0; r < N; r++) {
    const z = -SEA_SIZE / 2 + (r + 0.5) * px; // linha 0 = v 0 = -Z do plano
    const j = Math.round((z - hm.minZ) / hm.cell);
    for (let c = 0; c < N; c++) {
      const x = -SEA_SIZE / 2 + (c + 0.5) * px;
      const i = Math.round((x - hm.minX) / hm.cell);
      const inside = i >= 0 && j >= 0 && i < hm.cols && j < hm.rows;
      const k = j * hm.cols + i;
      // Mar raso da costa é desenhado pela lâmina dos lagos (createValleyWater): o plano do mar sai dali.
      const shelf = inside && ocean(k) && seaShelf(hm, water, layout.seaLevel!, k);
      kind[r * N + c] = !inside || (ocean(k) && !shelf) ? 2 : !Number.isNaN(water[k]) ? 1 : 0;
      if (shelf) {
        const depth = layout.seaLevel! - hm.data[k] / 100;
        // Fica opaco já no meio da faixa: com as duas águas pela metade, a areia do fundo aparecia e virava névoa cinza.
        const under = Math.min(1, 2 * (1 - shelfFade(depth, edgeDistance(hm, x, z))));
        shelfAlpha[r * N + c] = Math.round(255 * under);
      }
    }
  }
  // O mar passa 2 pontos (~4 m) por baixo da terra: a margem é cortada pelo chão, na curva dele, e não em degraus.
  for (let r = 0; r < N; r++) {
    for (let c = 0; c < N; c++) {
      let a = kind[r * N + c] === 2 ? 255 : shelfAlpha[r * N + c];
      if (!a && kind[r * N + c] === 0) {
        for (let dr = -2; dr <= 2 && !a; dr++)
          for (let dc = -2; dc <= 2 && !a; dc++) {
            const rr = r + dr;
            const cc = c + dc;
            if (rr >= 0 && cc >= 0 && rr < N && cc < N && kind[rr * N + cc] === 2) a = 255;
          }
      }
      const o = (r * N + c) * 4;
      pixels[o] = pixels[o + 1] = pixels[o + 2] = 255;
      pixels[o + 3] = a;
    }
  }
  createValleyWater(scene, layout, water, mat);
  updateTerrainWater(scene, layout, water);
  mat.opacityTexture?.dispose();
  const tex = RawTexture.CreateRGBATexture(pixels, N, N, scene, false, false);
  tex.wrapU = tex.wrapV = 0; // clamp
  mat.opacityTexture = tex;
}

/**
 * Mar em volta do mapa: um plano no nível do mar, bem maior que o mapa. O chão abaixo desse nível é água na física
 * (ver isBlockedGround), então a costa é onde o relevo cruza o plano.
 */
function createSea(scene: Scene, layout: LevelLayout): void {
  const sea = MeshBuilder.CreateGround('mar1', { width: SEA_SIZE, height: SEA_SIZE }, scene);
  // Um pouco abaixo do nível e desenhado antes da lâmina do mar raso (alphaIndex), que passa por cima dele na faixa
  // em que as duas se misturam.
  sea.position.y = (layout.seaLevel ?? 0) - 0.04;
  sea.alphaIndex = 0;
  sea.isPickable = false;
  // Ondinhas pintadas que andam e balançam, brilho do céu de lado. Textura própria (variante): o plano tem 4 km e,
  // sem repetir, uma ondinha ocupava o mar inteiro e a água parecia parada.
  const mat = new StandardMaterial('mar1-mat', scene);
  const ripples = paintedTexture(scene, 'water', 'mar');
  ripples.uScale = ripples.vScale = SEA_SIZE / SEA_RIPPLE_TILE;
  const lakeRipples = paintedTexture(scene, 'water', 'lago');
  mat.diffuseColor = new Color3(0.04, 0.3, 0.55); // azul do mar aberto (o raso turquesa é a lâmina da costa)
  // Ondas (mapa de normais): as cristas pegam o brilho do sol e andam com o vento.
  const waves = waveNormalTexture(scene, 'mar');
  waves.uScale = waves.vScale = SEA_SIZE / SEA_WAVE_TILE;
  waves.level = 0.9;
  mat.bumpTexture = waves;
  const lakeWaves = waveNormalTexture(scene, 'lago');
  lakeWaves.uScale = lakeWaves.vScale = 1.5; // ~9 m por onda nos lagos
  lakeWaves.level = 0.6;
  mat.diffuseTexture = ripples;
  mat.emissiveColor = new Color3(0.06, 0.16, 0.2);
  mat.emissiveFresnelParameters = new FresnelParameters({
    leftColor: new Color3(0.45, 0.6, 0.66),
    rightColor: Color3.Black(),
    power: 2.5,
    bias: 0.05,
  });
  // Com ondas o brilho vira reflexos nas cristas, não uma mancha branca (o problema da água plana).
  mat.specularColor = new Color3(0.75, 0.8, 0.85);
  mat.specularPower = 90;
  // Opaco: a transparência vem só da máscara (opacityTexture). Com 0,9 a areia rasa perto da borda do mapa aparecia
  // através do mar fundo, num retângulo de borda reta.
  mat.alpha = 1;
  mat.backFaceCulling = false;
  dimAtNight(mat);
  sea.material = mat;
  updateSeaMask(scene, layout);
  // A água anda devagar numa direção (correnteza) e vai e volta na outra (marulho). Os lagos de vale e o mar raso
  // usam a mesma conta na textura deles (createValleyWater), com fase própria.
  let drift = 0;
  const slide = scene.onBeforeRenderObservable.add(() => {
    const t = performance.now() / 1000;
    drift += scene.getEngine().getDeltaTime() / 1000;
    ripples.uOffset = (drift * SEA_DRIFT) % 1;
    ripples.vOffset = Math.sin(t * SEA_SWAY_RATE) * SEA_SWAY;
    lakeRipples.uOffset = (drift * SEA_DRIFT * 0.6) % 1;
    lakeRipples.vOffset = Math.sin(t * SEA_SWAY_RATE + 1.3) * SEA_SWAY + ((drift * SEA_DRIFT * 0.35) % 1);
    waves.uOffset = (drift * SEA_WAVE_SPEED) % 1;
    waves.vOffset = (drift * SEA_WAVE_SPEED * 0.6) % 1;
    lakeWaves.uOffset = (drift * SEA_WAVE_SPEED * 0.4) % 1;
    lakeWaves.vOffset = (-drift * SEA_WAVE_SPEED * 0.3) % 1;
  });
  sea.onDisposeObservable.add(() => scene.onBeforeRenderObservable.remove(slide));
}

/**
 * Altura do chão desenhado (terreno de voxels da Camada 1) em (x, z), perto da altura `y` dos pés. Só para o
 * visual (o boneco não afunda na pedra); a física continua no mapa de alturas. `undefined` fora da Camada 1 ou sem
 * chão ali.
 */
export function drawnFloorAt(x: number, z: number, y: number, above = 1): number | undefined {
  if (!level1Scene) return undefined;
  floorRay.origin.set(x, y + above, z);
  floorRay.length = above + 0.5;
  let best: number | undefined;
  // Só o pedaço de voxels sob o ponto e as malhas dos blocos cavados: percorrer a cena toda (~1000 malhas) para
  // cada pé, a cada quadro, pesava.
  const at = `${Math.floor(x / VOXEL_CHUNK)},${Math.floor(z / VOXEL_CHUNK)}`;
  const candidates = [
    voxelChunks.get(at)?.mesh,
    voxelChunks.get(`${at},u`)?.mesh,
    ...FLOOR_MESHES.map((n) => level1Scene!.getMeshByName(n)),
  ];
  for (const m of candidates) {
    if (!m || m.isDisposed() || !m.isEnabled() || !m.isVisible || m.getTotalVertices() === 0) continue;
    const b = m.getBoundingInfo().boundingBox;
    if (x < b.minimumWorld.x || x > b.maximumWorld.x || z < b.minimumWorld.z || z > b.maximumWorld.z) continue;
    const hit = m.intersects(floorRay, false);
    if (hit.hit && hit.pickedPoint && (best === undefined || hit.pickedPoint.y > best)) best = hit.pickedPoint.y;
  }
  return best;
}

/** Cena em que drawnFloorAt procura o chão desenhado (a Subterra usa o mesmo terreno de voxels). */
export function setVoxelFloorScene(scene: Scene): void {
  level1Scene = scene;
}

/** Malhas do chão além dos pedaços de voxels (dig-vox-*): blocos cavados. */
const FLOOR_MESHES = ['dig-rock', 'dig-surface'];
let level1Scene: Scene | undefined;
const floorRay = new Ray(Vector3.Zero(), new Vector3(0, -1, 0), 1);

/** Árvores low poly geradas por código (ver Trees.ts), uma por árvore do layout. */
export async function loadTrees(scene: Scene, layout: LevelLayout, rng: () => number): Promise<void> {
  await createLowPolyTrees(scene, layout, rng);
}

/** Carrega os cogumelos (GLB ~1,2 m de altura, base em y=0) e instancia um por cogumelo do layout. */
export async function loadMushrooms(scene: Scene, layout: LevelLayout, rng: () => number): Promise<boolean> {
  try {
    const result = await ImportMeshAsync('/assets/meshy/cogumelo-gigante.glb', scene);
    const meshes = result.meshes.filter((m): m is Mesh => m instanceof Mesh && m.getTotalVertices() > 0);
    if (meshes.length === 0) return false;
    result.meshes[0].setEnabled(false);
    for (const m of meshes) {
      m.isVisible = false;
      m.setEnabled(true);
      m.isPickable = false;
      if (m.material) (m.material as PBRMaterial).maxSimultaneousLights = 9;
    }
    layout.mushrooms.forEach((c, i) => {
      const holder = new TransformNode(`mushroom${i}`, scene);
      holder.scaling.setAll(c.scale);
      const spin = rng() * Math.PI * 2;
      holder.rotation.y = c.yaw ?? spin;
      holder.position.set(c.x, groundHeight(layout, c.x, c.z) + caveOffset(layout, c.x, c.z, c.y), c.z);
      holder.metadata = itemTag('mushroom', c.x, c.z);
      for (const m of meshes) {
        const inst = m.createInstance(`mushroom${i}_${m.name}`);
        inst.parent = holder;
      }
    });
    return true;
  } catch (err) {
    console.warn('Modelo de cogumelo indisponível', err);
    return false;
  }
}
