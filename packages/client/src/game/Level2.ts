import { Color3 } from '@babylonjs/core/Maths/math.color';
import { Vector3 } from '@babylonjs/core/Maths/math.vector';
import { Mesh } from '@babylonjs/core/Meshes/mesh';
import { MeshBuilder } from '@babylonjs/core/Meshes/meshBuilder';
import { PBRMaterial } from '@babylonjs/core/Materials/PBR/pbrMaterial';
import { Texture } from '@babylonjs/core/Materials/Textures/texture';
import { Scene } from '@babylonjs/core/scene';
import { StandardMaterial } from '@babylonjs/core/Materials/standardMaterial';
import { VertexBuffer } from '@babylonjs/core/Buffers/buffer';
import { VertexData } from '@babylonjs/core/Meshes/mesh.vertexData';
import {
  LAYER2_CEILING,
  TUNNEL_HEIGHT,
  TUNNEL_LENGTH,
  TUNNEL_VISUAL_HALF_WIDTH,
  buildLayer2,
  WATER_DEPTH,
  createRng,
  groundHeight,
  walkFloor,
  tunnelLocal,
  waterFlow,
  waterGrid,
  riverSurfaceAt,
  WATER_RIVER,
  type LevelLayout,
} from '@ambar/shared';
import { applyAtmosphere, DEFAULT_FOG } from './Atmosphere.ts';
import { createIslandPlaza } from './IslandDecor.ts';
import { paintedTexture, waveNormalTexture } from './PaintedTextures.ts';
import { FresnelParameters } from '@babylonjs/core/Materials/fresnelParameters';
import { createIslandStones, STONE_MESHES, type IslandEdge } from './IslandStones.ts';
import { createIslandPlants, disposeIslandPlants } from './Plants.ts';
import { createPortalVisual } from './Portal.ts';
import { createEditedProps } from './Props.ts';
import { loadMushrooms, loadTrees } from './Level1.ts';

/** Profundidade (m) do mar de nuvens abaixo do ponto de nascimento. */
const CLOUD_SEA_Y = -75;
/** Nível do mar escuro lá embaixo, em volta da ilha da Camada 1 (a base de rocha desce além dele). */
const SEA_Y = -46;

/**
 * Cores por tipo de superfície do mapa de alturas. Paleta do estilo pintado à mão: grama verde-limão saturada,
 * rocha bege quente (a mesma das pedras da base das ilhas) e terra alaranjada.
 */
export const SURFACE_COLORS: Record<string, [number, number, number]> = {
  g: [0.34, 0.58, 0.12],
  r: [0.6, 0.53, 0.42],
  w: [0.12, 0.3, 0.34], // leito; a água em si é a lâmina de createWater
  b: [0.5, 0.32, 0.17],
  d: [0.56, 0.37, 0.2],
  p: [0.56, 0.54, 0.5], // trilha: pedra cinza, como o calçamento do círculo de musgo
};

/**
 * Camada 2 (Ilhas Suspensas) em estilo low poly. O relevo vem do mapa de alturas (gerado a partir do modelo 3D de
 * referência), e cada célula vira dois triângulos planos: exatamente a superfície onde a física pisa.
 */
export function buildLevel2(scene: Scene, layerId: 1 | 2 = 2): LevelLayout {
  const layout = buildLayer2(layerId);
  const island = layerId === 1; // Camada 1: ilha cercada de mar, sem a base de rocha flutuante

  // Mesma luz das outras camadas (Atmosphere.ts); muda só o clima: a ilha da Camada 1 é ensolarada e de mar aberto
  // (névoa leve), as Ilhas Suspensas têm céu azul e rebote verde-oliva vindo da grama.
  applyAtmosphere(scene, {
    name: String(layerId),
    sky: island ? new Color3(0.76, 0.87, 0.94) : new Color3(0.62, 0.8, 0.93),
    sun: island ? new Color3(1, 0.92, 0.74) : new Color3(1, 0.93, 0.78),
    bounce: island ? new Color3(0.46, 0.42, 0.3) : new Color3(0.42, 0.4, 0.3),
    sunDirection: new Vector3(0.5, -1, 0.35),
    fogDensity: island ? 0.0016 : DEFAULT_FOG,
  });

  createTerrain(scene, layout);
  createUnderside(scene, layout);
  if (island) createIslandPlaza(scene, layout);
  createWater(scene, layout);
  void createIslandPlants(scene, layout);

  // Mar de nuvens lá embaixo (ou o mar turquesa da ilha): é o que se vê além da beira.
  const clouds = MeshBuilder.CreateDisc('clouds2', { radius: 700, tessellation: 16 }, scene);
  clouds.rotation.x = Math.PI / 2;
  clouds.position.y = island ? SEA_Y : CLOUD_SEA_Y;
  clouds.material = flatMaterial(
    scene,
    'clouds2-mat',
    island ? new Color3(0.14, 0.3, 0.45) : new Color3(0.86, 0.91, 0.95),
  );
  clouds.isPickable = false;

  createEditedProps(scene, layout, () => LAYER2_CEILING);
  if (layout.trees?.length) void loadTrees(scene, layout, createRng(11));
  if (layout.mushrooms.length) void loadMushrooms(scene, layout, createRng(13));

  for (const portal of layout.portals) {
    createPortalVisual(scene, portal.x, portal.z, portal.radius, portal.yaw, groundHeight(layout, portal.x, portal.z));
  }
  return layout;
}

/** Refaz o terreno depois de uma edição (a pintura muda quais células existem, então a malha muda de tamanho). */
export function rebuildLevel2Terrain(scene: Scene, layout: LevelLayout) {
  for (const name of ['ground', 'islands2-under', 'water2', ...STONE_MESHES])
    scene.getMeshByName(name)?.dispose(false, true);
  createTerrain(scene, layout);
  createUnderside(scene, layout);
  createWater(scene, layout);
  disposeIslandPlants(scene);
  void createIslandPlants(scene, layout);
}

/** Material liso para as formas low poly (sem textura). */
function flatMaterial(scene: Scene, name: string, color: Color3): PBRMaterial {
  const m = new PBRMaterial(name, scene);
  m.albedoColor = color;
  m.metallic = 0;
  m.roughness = 1;
  m.maxSimultaneousLights = 4;
  return m;
}

/** Célula desenhada: os quatro cantos têm superfície. */
function cellDrawn(surface: string, cols: number, rows: number, i: number, j: number): boolean {
  if (i < 0 || j < 0 || i >= cols - 1 || j >= rows - 1) return false;
  const k = j * cols + i;
  return surface[k] !== '.' && surface[k + 1] !== '.' && surface[k + cols] !== '.' && surface[k + cols + 1] !== '.';
}

/** Quantos quadrados por lado cada célula de 0,75 m do mapa de alturas vira na malha do terreno (2 → 4× mais triângulos). */
const SUBDIVISIONS = 2;

/** Tamanho (m) de cada repetição da textura pintada do chão. */
const TERRAIN_TILE = 3.5;
/** Metros por repetição da textura de pedra da trilha. */
const PATH_TILE = 2;

/** Terreno: uma malha de triângulos planos, com cor por face (tipo da superfície; encostas puxam para a rocha). */
function createTerrain(scene: Scene, layout: LevelLayout) {
  const hm = layout.heightmap!;
  const { cols, rows, cell, minX, minZ } = hm;
  const surface = hm.surface!;
  const h = (i: number, j: number) => groundHeight(layout, minX + i * cell, minZ + j * cell);

  // Sobre um módulo de túnel, os pontos do relevo sobem até o topo do arco. Como cada ponto é o mesmo para as
  // células vizinhas, o morro continua inteiro em volta e só o vão do túnel fica livre.
  const tunnelLift = new Map<number, number>();
  for (const m of layout.tunnels ?? []) {
    const top = m.y + TUNNEL_HEIGHT + 0.25;
    const reach = Math.hypot(TUNNEL_VISUAL_HALF_WIDTH + 0.1, TUNNEL_LENGTH / 2) + cell;
    const i0 = Math.max(0, Math.floor((m.x - reach - minX) / cell));
    const i1 = Math.min(cols - 1, Math.ceil((m.x + reach - minX) / cell));
    const j0 = Math.max(0, Math.floor((m.z - reach - minZ) / cell));
    const j1 = Math.min(rows - 1, Math.ceil((m.z + reach - minZ) / cell));
    for (let j = j0; j <= j1; j++) {
      for (let i = i0; i <= i1; i++) {
        const { lx, lz } = tunnelLocal(m, minX + i * cell, minZ + j * cell);
        if (Math.abs(lx) > TUNNEL_VISUAL_HALF_WIDTH + 0.1 || Math.abs(lz) > TUNNEL_LENGTH / 2) continue;
        const g = h(i, j);
        if (g > m.y && g < top) tunnelLift.set(j * cols + i, top);
      }
    }
  }

  // Por onde a água passa ou fica, o chão tem a cor de leito molhado.
  const flow = waterFlow(layout)!;
  // Água pintada que ficou acima do nível do lago virou margem de terra.
  // Água pintada que não formou lago (ou secou) não tem água: o chão ali é terra, não leito molhado.
  const bed = (k: number) =>
    flow.kind[k] ? 'w' : hm.lakes?.dried[k] || surface[k].toLowerCase() === 'w' ? 'd' : surface[k];

  const positions: number[] = [];
  const colors: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  // Estilo pintado: normal suave tirada da inclinação do relevo em cada vértice (sem quinas por face) e cor por vértice
  // (tipo do ponto da grade mais próximo; encosta puxa para a rocha), que se mistura de um vértice ao outro.
  const d = 0.3;
  const shadeVertex = (p: number[]) => {
    const hx = (groundHeight(layout, p[0] + d, p[2]) - groundHeight(layout, p[0] - d, p[2])) / (2 * d);
    const hz = (groundHeight(layout, p[0], p[2] + d) - groundHeight(layout, p[0], p[2] - d)) / (2 * d);
    const len = Math.hypot(hx, 1, hz);
    normals.push(-hx / len, 1 / len, -hz / len);
    const steep = 1 - 1 / len; // 0 chão plano, 1 parede
    const gi = Math.min(cols - 1, Math.max(0, Math.round((p[0] - minX) / cell)));
    const gj = Math.min(rows - 1, Math.max(0, Math.round((p[2] - minZ) / cell)));
    const base = SURFACE_COLORS[bed(gj * cols + gi).toLowerCase()] ?? SURFACE_COLORS.r;
    const rock = SURFACE_COLORS.r;
    const mix = Math.min(1, Math.max(0, (steep - 0.12) * 2.6));
    colors.push(
      base[0] * (1 - mix) + rock[0] * mix * 0.85,
      base[1] * (1 - mix) + rock[1] * mix * 0.85,
      base[2] * (1 - mix) + rock[2] * mix * 0.85,
      1,
    );
    // A textura se repete a cada TERRAIN_TILE metros, projetada de cima. (Trocar o plano conforme a encosta fazia
    // vértices vizinhos usarem planos diferentes e desenhava um zigue-zague na grama.)
    uvs.push(p[0] / TERRAIN_TILE, p[2] / TERRAIN_TILE);
  };
  const triList: number[][][] = [];
  const addTri = (a: number[], b: number[], c: number[]) => {
    triList.push([a, b, c]);
    const first = positions.length / 3;
    for (const p of [a, b, c]) {
      positions.push(p[0], p[1], p[2]);
      shadeVertex(p);
    }
    indices.push(first, first + 2, first + 1); // Babylon desenha a face da frente no sentido horário
  };
  for (let j = 0; j < rows - 1; j++) {
    for (let i = 0; i < cols - 1; i++) {
      if (!cellDrawn(surface, cols, rows, i, j)) continue;
      const corners: [number, number][] = [
        [i, j],
        [i + 1, j],
        [i, j + 1],
        [i + 1, j + 1],
      ];
      const lifted = corners.map(([a, b]) => tunnelLift.get(b * cols + a));
      const top = Math.max(...lifted.map((v) => v ?? -Infinity));
      if (lifted.some((v) => v !== undefined)) {
        // Célula toda na altura da abertura: é a boca do túnel, fica livre (as pedras da entrada cobrem a borda).
        if (corners.every(([a, b]) => h(a, b) <= top)) continue;
      }
      // Célula que sobe pela parede continua inteira: só os cantos baixos param no topo da abertura.
      // Cada célula vira SUBDIVISIONS × SUBDIVISIONS quadrados; as alturas vêm da mesma curva suave que a física usa
      // (heightmapAt em shared/terrain.ts), então o que se vê é onde se pisa.
      const point = (a: number, b: number) => {
        const x = minX + (i + a / SUBDIVISIONS) * cell;
        const z = minZ + (j + b / SUBDIVISIONS) * cell;
        const g = groundHeight(layout, x, z);
        return [x, top > -Infinity ? Math.max(g, top) : g, z];
      };
      const grid: number[][][] = [];
      for (let b = 0; b <= SUBDIVISIONS; b++) {
        const line: number[][] = [];
        for (let a = 0; a <= SUBDIVISIONS; a++) line.push(point(a, b));
        grid.push(line);
      }
      for (let b = 0; b < SUBDIVISIONS; b++) {
        for (let a = 0; a < SUBDIVISIONS; a++) {
          const p00 = grid[b][a];
          const p10 = grid[b][a + 1];
          const p01 = grid[b + 1][a];
          const p11 = grid[b + 1][a + 1];
          addTri(p00, p01, p10);
          addTri(p11, p10, p01);
        }
      }
    }
  }

  // Trilha: os triângulos de superfície 'p' ganham uma malha por cima, com a textura de pedra do calçamento.
  scene.getMeshByName('ground-trail')?.dispose();
  const pathAt = (x: number, z: number) => {
    const gi = Math.min(cols - 1, Math.max(0, Math.round((x - minX) / cell)));
    const gj = Math.min(rows - 1, Math.max(0, Math.round((z - minZ) / cell)));
    return bed(gj * cols + gi).toLowerCase() === 'p';
  };
  const tp: number[] = [];
  const ti: number[] = [];
  const tu: number[] = [];
  for (const [a, b, c] of triList) {
    if (!pathAt((a[0] + b[0] + c[0]) / 3, (a[2] + b[2] + c[2]) / 3)) continue;
    const first = tp.length / 3;
    for (const p of [a, b, c]) {
      tp.push(p[0], p[1] + 0.02, p[2]);
      tu.push(p[0] / PATH_TILE, p[2] / PATH_TILE);
    }
    ti.push(first, first + 2, first + 1);
  }
  if (ti.length) {
    const trail = new Mesh('ground-trail', scene);
    const td = new VertexData();
    const tn: number[] = [];
    VertexData.ComputeNormals(tp, ti, tn);
    td.positions = tp;
    td.indices = ti;
    td.uvs = tu;
    td.normals = tn;
    td.applyToMesh(trail, true);
    const tm = new StandardMaterial('trilha-mat', scene);
    tm.diffuseTexture = new Texture('/assets/camada2-trilha.jpg', scene);
    tm.specularColor = new Color3(0, 0, 0);
    trail.material = tm;
    trail.isPickable = false;
  }

  const mesh = new Mesh('ground', scene); // o editor procura a malha "ground" para refazer o relevo
  const data = new VertexData();
  data.positions = positions;
  data.indices = indices;
  data.colors = colors;
  data.normals = normals;
  data.uvs = uvs;
  data.applyToMesh(mesh, true);
  const mat = flatMaterial(scene, 'terrain2-mat', new Color3(1, 1, 1));
  mat.albedoTexture = paintedTexture(scene, 'ground');
  mesh.material = mat;
  mesh.isPickable = false;
  mesh.alwaysSelectAsActiveMesh = true;
  mesh.freezeWorldMatrix();
}

/**
 * Base rochosa das ilhas: paredes nas beiradas e um fundo que afunda conforme se afasta da beira, em forma de cone
 * invertido. Só enfeite; o jogador nunca pisa aqui.
 */
function createUnderside(scene: Scene, layout: LevelLayout) {
  const hm = layout.heightmap!;
  const { cols, rows, cell, minX, minZ } = hm;
  const surface = hm.surface!;
  const rng = createRng(33);

  // Distância (em células) de cada ponto até a beira da ilha.
  const dist = new Int32Array(cols * rows).fill(-1);
  let frontier: number[] = [];
  for (let k = 0; k < dist.length; k++) {
    if (surface[k] === '.') {
      dist[k] = 0;
      frontier.push(k);
    }
  }
  while (frontier.length) {
    const next: number[] = [];
    for (const k of frontier) {
      const i = k % cols;
      for (const q of [i > 0 ? k - 1 : -1, i < cols - 1 ? k + 1 : -1, k - cols, k + cols]) {
        if (q >= 0 && q < dist.length && dist[q] < 0) {
          dist[q] = dist[k] + 1;
          next.push(q);
        }
      }
    }
    frontier = next;
  }

  const top = (i: number, j: number) => groundHeight(layout, minX + i * cell, minZ + j * cell);
  const bottomCache = new Map<number, number>();
  const bottom = (i: number, j: number) => {
    const k = j * cols + i;
    let y = bottomCache.get(k);
    if (y === undefined) {
      y = top(i, j) - 1.5 - Math.min(dist[k], 40) * cell * 1.3 - rng() * 1.6;
      bottomCache.set(k, y);
    }
    return y;
  };

  const positions: number[] = [];
  const colors: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  // Pedra bege quente, a mesma dos blocos da beira. A cor muda por placa de 2×2 células (não por triângulo): de baixo,
  // o fundo parece feito de lajes grandes em vez de cascalho.
  const slab = (i: number, j: number) => {
    const n = Math.sin((i >> 1) * 127.1 + (j >> 1) * 311.7) * 43758.5453;
    return 0.62 + (n - Math.floor(n)) * 0.3;
  };
  const addTri = (a: number[], b: number[], c: number[], shade: number, vertical = false) => {
    const first = positions.length / 3;
    for (const p of [a, b, c]) {
      positions.push(p[0], p[1], p[2]);
      colors.push(0.6 * shade, 0.52 * shade, 0.41 * shade, 1);
      // Textura de rocha: paredes usam (x+z, y), o fundo usa (x, z); uma repetição a cada 2,5 m.
      uvs.push((vertical ? p[0] + p[2] : p[0]) / 2.5, (vertical ? p[1] : p[2]) / 2.5);
    }
    indices.push(first, first + 1, first + 2);
  };
  const at = (i: number, j: number, y: number) => [minX + i * cell, y, minZ + j * cell];
  const edges: IslandEdge[] = [];
  const wall = (i0: number, j0: number, i1: number, j1: number, outX: number, outZ: number) => {
    const a = at(i0, j0, top(i0, j0));
    const b = at(i1, j1, top(i1, j1));
    const c = at(i0, j0, bottom(i0, j0));
    const d = at(i1, j1, bottom(i1, j1));
    const shade = 0.55 + rng() * 0.2; // atrás dos blocos: mais escura, parece sombra entre as pedras
    addTri(a, b, c, shade, true);
    addTri(b, d, c, shade, true);
    edges.push({
      x: (a[0] + b[0]) / 2,
      z: (a[2] + b[2]) / 2,
      outX,
      outZ,
      top: (a[1] + b[1]) / 2,
      bottom: Math.min(c[1], d[1]),
      odd: ((i0 + j0) & 1) === 1,
    });
  };
  for (let j = 0; j < rows - 1; j++) {
    for (let i = 0; i < cols - 1; i++) {
      if (!cellDrawn(surface, cols, rows, i, j)) continue;
      const a = at(i, j, bottom(i, j));
      const b = at(i + 1, j, bottom(i + 1, j));
      const c = at(i, j + 1, bottom(i, j + 1));
      const d = at(i + 1, j + 1, bottom(i + 1, j + 1));
      const shade = slab(i, j);
      addTri(a, c, b, shade);
      addTri(d, b, c, shade);
      if (!cellDrawn(surface, cols, rows, i - 1, j)) wall(i, j, i, j + 1, -1, 0);
      if (!cellDrawn(surface, cols, rows, i + 1, j)) wall(i + 1, j, i + 1, j + 1, 1, 0);
      if (!cellDrawn(surface, cols, rows, i, j - 1)) wall(i, j, i + 1, j, 0, -1);
      if (!cellDrawn(surface, cols, rows, i, j + 1)) wall(i, j + 1, i + 1, j + 1, 0, 1);
    }
  }
  const falls = waterFlow(layout)?.falls ?? [];
  createIslandStones(scene, edges, (x, z) => falls.some((f) => Math.hypot(f.x - x, f.z - z) < f.width / 2 + 1.2));

  const mesh = new Mesh('islands2-under', scene);
  const data = new VertexData();
  data.positions = positions;
  data.indices = indices;
  data.colors = colors;
  data.uvs = uvs;
  const normals: number[] = [];
  VertexData.ComputeNormals(positions, indices, normals);
  data.normals = normals;
  data.applyToMesh(mesh);
  const mat = flatMaterial(scene, 'under2-mat', new Color3(1, 1, 1));
  mat.albedoTexture = paintedTexture(scene, 'rock');
  mat.backFaceCulling = false; // visto de cima (paredes) e de baixo (fundo)
  mat.twoSidedLighting = true;
  mesh.material = mat;
  mesh.isPickable = false;
  mesh.alwaysSelectAsActiveMesh = true;
  mesh.freezeWorldMatrix();
}

/** Intervalo (ms) entre atualizar as ondas: movimento discreto, no estilo low poly e leve para a CPU. */
const WAVE_INTERVAL_MS = 60;
/** Velocidade (m/s) com que as faixas da correnteza descem o rio. */
const CURRENT_SPEED = 2.4;
/** Número de onda (rad/m) das faixas da correnteza: uma longa e uma curta, para não parecer um padrão repetido. */
const CURRENT_WAVE_LONG = 1.1;
const CURRENT_WAVE_SHORT = 2.7;
/** Altura (m) da lâmina nas margens: encosta no chão, sem ficar flutuando. */
const WATER_SHORE_DEPTH = 0.08;
/** Altura (m) das ondas: quase nada nos lagos, que são planos; mais forte onde a água corre. */
const LAKE_WAVE = 0.02;
const STREAM_WAVE = 0.06;
/** Cachoeira na beira da ilha: queda (m) e quantos trechos ela tem até sumir. */
const FALL_DROP = 26;
/** A cortina é uma grade de FALL_COLUMNS × FALL_ROWS quadrados: fina o bastante para as faixas de espuma descerem em fios. */
const FALL_ROWS = 14;
const FALL_COLUMNS = 11;

/** Água pintada: cor no raso e no fundo, profundidade (m) em que já é toda funda e até onde a margem espuma. */
const WATER_SHALLOW: [number, number, number] = [0.42, 0.88, 0.84];
const WATER_DEEP_COLOR: [number, number, number] = [0.1, 0.56, 0.7];
const WATER_DEEP = 1.6;
const WATER_FOAM_DEPTH = 0.22;
/** Tamanho (m) de cada repetição da textura de ondinhas. */
const WATER_TILE = 5;

/** Quanto (m) a lâmina do rio pode sair da encosta íngreme, na direção da descida. */
const RIVER_PUSH_MAX = 0.7;

/** Camada 1: largura (m) da faixa do rio com correnteza fraca; a forte chega a 1,75 vez isso. */
const RIBBON_WIDTH = 1.6;
/** Pontos de través da faixa (de uma margem à outra) e a opacidade de cada um: a margem some no chão. */
const RIBBON_ACROSS = [-1, -0.55, 0, 0.55, 1];
const RIBBON_ALPHA = [0, 0.95, 1, 0.95, 0];
/** Camada 1: queda mínima (m) até a água de baixo para desenhar a cortina da cachoeira. */
const FALL_CURTAIN_MIN = 1.5;
/** Quanto (m) o chão pode ficar abaixo da água na beira da faixa; mais que isso, a faixa termina antes. */
const RIBBON_DROP = 0.35;
/** Espuma fixa de cada ponto de través: a água bate na margem. */
const RIBBON_FOAM = [0.6, 0.35, 0, 0.35, 0.6];

/**
 * Camada 1: cada rio vira uma faixa lisa ao longo do caminho da água (ponto a ponto, rio abaixo), com a curva suavizada
 * (Chaikin) e a margem transparente que desce até o chão. A grade de 0,75 m desenhava o rio em quadrados e zigue-zague.
 * A física continua na grade (riverSurfaceAt); a faixa usa o mesmo nível em cada ponto.
 */
function riverRibbons(
  layout: LevelLayout,
  flow: NonNullable<ReturnType<typeof waterFlow>>,
  hm: { cols: number; rows: number; cell: number; minX: number; minZ: number },
  tri: (pts: number[][]) => void,
): void {
  const { cols, rows, cell, minX, minZ } = hm;
  const count = cols * rows;
  // Próximo ponto rio abaixo: o vizinho com água mais perto do fim da correnteza.
  const next = new Int32Array(count).fill(-1);
  const incoming = new Uint8Array(count);
  for (let k = 0; k < count; k++) {
    if (flow.kind[k] !== WATER_RIVER) continue;
    const i = k % cols;
    const j = (k - i) / cols;
    let best = -1;
    for (let dj = -1; dj <= 1; dj++) {
      for (let di = -1; di <= 1; di++) {
        if (!(di || dj) || i + di < 0 || j + dj < 0 || i + di >= cols || j + dj >= rows) continue;
        const q = (j + dj) * cols + i + di;
        if (!flow.kind[q] || flow.downstream[q] >= flow.downstream[k]) continue;
        if (best < 0 || flow.downstream[q] < flow.downstream[best]) best = q;
      }
    }
    next[k] = best;
    if (best >= 0 && flow.kind[best] === WATER_RIVER) incoming[best] = 1;
  }
  const done = new Uint8Array(count);
  const levelOf = (k: number) => (Number.isNaN(flow.level[k]) ? flow.riverLevel[k] : flow.level[k]);
  // Começa nas cabeceiras; um ponto que sobrou (sem cabeceira) começa uma faixa própria.
  const heads: number[] = [];
  for (let k = 0; k < count; k++) if (flow.kind[k] === WATER_RIVER && !incoming[k]) heads.push(k);
  for (let k = 0; k < count; k++) if (flow.kind[k] === WATER_RIVER) heads.push(k);
  for (const head of heads) {
    if (done[head]) continue;
    // [x, z, nível, posição na correnteza, força]
    let pts: number[][] = [];
    for (let p = head; p >= 0; p = next[p]) {
      const i = p % cols;
      const j = (p - i) / cols;
      pts.push([minX + i * cell, minZ + j * cell, levelOf(p), flow.downstream[p], flow.strength[p]]);
      // Termina ao chegar num lago ou num rio já desenhado (a faixa entra nele e some por baixo).
      if (done[p] || flow.kind[p] !== WATER_RIVER) break;
      done[p] = 1;
    }
    if (pts.length < 2) continue;
    for (let it = 0; it < 3; it++) {
      const out = [pts[0]];
      for (let n = 0; n < pts.length - 1; n++) {
        const a = pts[n];
        const b = pts[n + 1];
        out.push(a.map((v, c) => v * 0.75 + b[c] * 0.25));
        out.push(a.map((v, c) => v * 0.25 + b[c] * 0.75));
      }
      out.push(pts[pts.length - 1]);
      pts = out;
    }
    let prevRow: number[][] | undefined;
    for (let n = 0; n < pts.length; n++) {
      const [x, z, level, along, force] = pts[n];
      const a = pts[Math.max(0, n - 1)];
      const b = pts[Math.min(pts.length - 1, n + 1)];
      const tl = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
      const nx = -(b[1] - a[1]) / tl;
      const nz = (b[0] - a[0]) / tl;
      // A nascente começa fina e alarga nos primeiros metros.
      const grow = Math.min(1, 0.35 + (n / 24) * 0.65);
      const half = (RIBBON_WIDTH * (0.75 + Math.min(1, force)) * grow) / 2;
      const center = Math.max(level, groundHeight(layout, x, z) + 0.05);
      // Cada lado vai só até onde o chão ainda segura a água: o rio que corre na encosta não pendura uma cortina
      // morro abaixo. Anda de 15 em 15 cm e para quando o chão fica mais de RIBBON_DROP abaixo da água.
      const reach = [-1, 1].map((side) => {
        let w = 0.3;
        while (w < half) {
          const t = w + 0.15;
          if (groundHeight(layout, x + nx * side * t, z + nz * side * t) < center - RIBBON_DROP) break;
          w = t;
        }
        return Math.min(w, half);
      });
      const row = RIBBON_ACROSS.map((o, c) => {
        const px = x + nx * o * reach[o < 0 ? 0 : 1];
        const pz = z + nz * o * reach[o < 0 ? 0 : 1];
        const g = groundHeight(layout, px, pz);
        // Fora do meio a lâmina não fica suspensa: desce até rente ao chão na margem.
        const y = o === 0 ? center : Math.min(center, g + 0.03 + (1 - Math.abs(o)) * 0.12);
        return [px, y, pz, along, force, RIBBON_ALPHA[c], STREAM_WAVE * 0.6, RIBBON_FOAM[c]];
      });
      if (prevRow) {
        for (let c = 0; c < row.length - 1; c++) {
          tri([prevRow[c], row[c], prevRow[c + 1]]);
          tri([row[c + 1], prevRow[c + 1], row[c]]);
        }
      }
      prevRow = row;
    }
  }
}

/** Lâmina translúcida: horizontal nos lagos e seguindo o relevo nos rios, com faixas de correnteza e espuma nas quedas. */
export function createWater(scene: Scene, layout: LevelLayout) {
  const hm = waterGrid(layout)!;
  const { cols, rows, cell, minX, minZ } = hm;
  const surface = hm.surface!;
  const flow = waterFlow(layout)!;
  const rng = createRng(35);
  // Camada 1 (recorte da água): rios e lagos com a mesma cor dos lagos de vale e a beira cortada pelo barranco (a
  // lâmina vai até o último ponto molhado e o chão a cobre), em vez da cor da Camada 2 e da beira em quadradinhos.
  const layer1 = hm !== layout.heightmap;
  // Camada 1: azul-petróleo das referências do Meshy (raso esverdeado, fundo escuro), não o turquesa claro.
  const shallowC: [number, number, number] = layer1 ? [0.2, 0.52, 0.58] : WATER_SHALLOW;
  const deepC: [number, number, number] = layer1 ? [0.06, 0.26, 0.38] : WATER_DEEP_COLOR;
  const wet = (i: number, j: number) => i >= 0 && j >= 0 && i < cols && j < rows && flow.kind[j * cols + i] !== 0;
  const inner = (i: number, j: number) => {
    for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) if (!wet(i + di, j + dj)) return false;
    return true;
  };
  const point = (i: number, j: number) => {
    const k = j * cols + i;
    const x = minX + i * cell;
    const z = minZ + j * cell;
    const lake = flow.level[k];
    if (!Number.isNaN(lake)) return [x, lake, z, flow.downstream[k], flow.strength[k], 1, LAKE_WAVE];
    return [
      x,
      walkFloor(layout, x, z, groundHeight(layout, x, z) + 2) + (inner(i, j) ? WATER_DEPTH : WATER_SHORE_DEPTH),
      z,
      flow.downstream[k],
      flow.strength[k],
      1,
      STREAM_WAVE,
    ];
  };
  const positions: number[] = [];
  const colors: number[] = [];
  const indices: number[] = [];
  const faceCurrent: number[] = []; // posição de cada face ao longo da correnteza (m)
  const faceStrength: number[] = [];
  const faceFoam: number[] = [];
  // Por vértice (não por face): a cor desliza de um ponto ao outro, sem o mosaico do low poly.
  const vertCurrent: number[] = [];
  const vertStrength: number[] = [];
  const vertDepth: number[] = []; // m de água sobre o chão; a cachoeira conta como funda (sem espuma de margem)
  const uvs: number[] = [];
  const faceIsFall: boolean[] = []; // cachoeira ou cascata: as faixas descem em fios retos, sem variar por face
  const faceShift: number[] = []; // deslocamento (m) das faixas desta face: cada fio da cachoeira desce no seu ritmo
  const waveHeight: number[] = [];
  const vertFoam: number[] = []; // espuma fixa do ponto (margem da faixa do rio, Camada 1)
  // Cada ponto é [x, y, z, posição na correnteza, força, opacidade, altura da onda, espuma da margem?].
  // `fall`: face da cachoeira, com espuma fixa (`foam`) e fase própria da coluna (`shift`), em vez da inclinação.
  const tri = (pts: number[][], fall?: { foam: number; shift: number }) => {
    const first = positions.length / 3;
    for (const p of pts) {
      positions.push(p[0], p[1], p[2]);
      colors.push(0, 0, 0, p[5]);
      waveHeight.push(p[6]);
      vertCurrent.push(p[3]);
      vertStrength.push(p[4]);
      vertFoam.push(p[7] ?? 0);
      // Chão de verdade (com os cortes de rocha): na vala cavada o relevo do modelo fica acima da água.
      vertDepth.push(fall ? 9 : Math.max(0, p[1] - walkFloor(layout, p[0], p[2], p[1])));
      // Textura projetada de cima; na cachoeira, a altura vira o v e as pinceladas descem como fios de água.
      uvs.push((fall ? p[0] + p[2] : p[0]) / WATER_TILE, (fall ? p[1] : p[2]) / WATER_TILE);
    }
    const ux = pts[1][0] - pts[0][0],
      uy = pts[1][1] - pts[0][1],
      uz = pts[1][2] - pts[0][2];
    const vx = pts[2][0] - pts[0][0],
      vy = pts[2][1] - pts[0][1],
      vz = pts[2][2] - pts[0][2];
    const ny = uz * vx - ux * vz;
    const steep = 1 - Math.abs(ny) / (Math.hypot(uy * vz - uz * vy, ny, ux * vy - uy * vx) || 1);
    faceCurrent.push((pts[0][3] + pts[1][3] + pts[2][3]) / 3);
    faceStrength.push((pts[0][4] + pts[1][4] + pts[2][4]) / 3);
    faceFoam.push(fall ? fall.foam : Math.min(1, Math.max(0, (steep - 0.2) * 2.5))); // só o trecho íngreme espuma
    faceShift.push(fall ? fall.shift : 0);
    faceIsFall.push(!!fall);
    // Babylon desenha a face da frente no sentido horário.
    indices.push(first, first + 2, first + 1);
  };
  for (let j = 0; j < rows - 1; j++) {
    for (let i = 0; i < cols - 1; i++) {
      if (!cellDrawn(surface, cols, rows, i, j)) continue;
      const corners: [number, number][] = [
        [i, j],
        [i + 1, j],
        [i, j + 1],
        [i + 1, j + 1],
      ];
      const lakeCorner = corners.find(([a, b]) => !Number.isNaN(flow.level[b * cols + a]));
      // Camada 1: o rio é a faixa lisa de riverRibbons; a grade só desenha os lagos.
      if (layer1 && !lakeCorner) continue;
      if (!lakeCorner && corners.filter(([a, b]) => wet(a, b)).length < (layer1 ? 1 : 2)) continue;
      const shore = lakeCorner && point(lakeCorner[0], lakeCorner[1]);
      // Como o terreno, a lâmina divide cada célula em SUBDIVISIONS × SUBDIVISIONS quadrados e acompanha a curva suave
      // do chão (groundHeight): sem isso, a rocha entre os pontos da grade furava a água e sobravam pontas na margem.
      const c = [point(i, j), point(i + 1, j), point(i, j + 1), point(i + 1, j + 1)];
      const wetFlags = c.map((_, n) => (wet(i + (n & 1), j + (n >> 1)) ? 1 : 0));
      const bil = (arr: number[], u: number, v: number) =>
        (arr[0] * (1 - u) + arr[1] * u) * (1 - v) + (arr[2] * (1 - u) + arr[3] * u) * v;
      const mix = (idx: number, u: number, v: number) =>
        bil(
          c.map((p) => p[idx]),
          u,
          v,
        );
      const vertex = (a: number, b: number) => {
        const u = a / SUBDIVISIONS;
        const v = b / SUBDIVISIONS;
        const x = minX + (i + u) * cell;
        const z = minZ + (j + v) * cell;
        if (shore) {
          // Célula com lago: a lâmina vale o nível de cada canto molhado (lago ou rio), então é plana dentro do lago e
          // desce até o rio na saída, sem vão de rocha entre os dois. A margem segue o chão deste ponto: água onde o
          // chão está abaixo do nível; chão alto fica sob a lâmina (escondido); chão baixo fora do lago é barranco e
          // a lâmina não passa dali em vez de ficar suspensa no ar.
          const ni = i + (u >= 0.5 ? 1 : 0);
          const nj = j + (v >= 0.5 ? 1 : 0);
          const nodeWet = wet(ni, nj);
          const y = riverSurfaceAt(layout, flow, x, z);
          const g = groundHeight(layout, x, z);
          return {
            p: [x, y, z, mix(3, u, v), mix(4, u, v), 1, LAKE_WAVE],
            valid: nodeWet || g >= y,
            water: nodeWet && g < y + 0.02,
          };
        }
        // Rio: o contorno da água segue a umidade interpolada (meia célula, não a célula inteira): a margem deixa de ser
        // uma escada de quadrados.
        const wetness = bil(wetFlags, u, v);
        const d = 0.25;
        const hx = (groundHeight(layout, x + d, z) - groundHeight(layout, x - d, z)) / (2 * d);
        const hz = (groundHeight(layout, x, z + d) - groundHeight(layout, x, z - d)) / (2 * d);
        const slope = Math.hypot(hx, hz);
        // Mesma superfície da física (riverSurfaceAt): nível da seção do rio, igual na largura toda; só em cascata a
        // lâmina segue o chão. Assim a margem que sobe não leva um pedaço da água junto.
        const steep = slope > 0.5;
        const y = riverSurfaceAt(layout, flow, x, z) + (steep ? Math.min(0.9, (slope - 0.5) * 0.2) : 0);
        // Em encosta íngreme (cascata) a lâmina também sai da pedra, na direção da descida: fica na frente das
        // saliências do leito, como uma cortina, em vez de ser furada por elas.
        const push = wetness >= 0.99 && steep ? Math.min(RIVER_PUSH_MAX, slope * 0.1) : 0;
        const nx = slope > 0.01 ? -hx / slope : 0;
        const nz = slope > 0.01 ? -hz / slope : 0;
        return {
          p: [x + nx * push, y, z + nz * push, mix(3, u, v), mix(4, u, v), 1, STREAM_WAVE],
          valid: layer1 ? wetness > 0 : wetness >= 0.5,
          water: layer1 ? wetness > 0 : wetness >= 0.5,
        };
      };
      const grid: { p: number[]; valid: boolean; water: boolean }[][] = [];
      for (let b = 0; b <= SUBDIVISIONS; b++) {
        const line: { p: number[]; valid: boolean; water: boolean }[] = [];
        for (let a = 0; a <= SUBDIVISIONS; a++) line.push(vertex(a, b));
        grid.push(line);
      }
      for (let b = 0; b < SUBDIVISIONS; b++) {
        for (let a = 0; a < SUBDIVISIONS; a++) {
          const p00 = grid[b][a];
          const p10 = grid[b][a + 1];
          const p01 = grid[b + 1][a];
          const p11 = grid[b + 1][a + 1];
          if (p00.valid && p01.valid && p10.valid && (p00.water || p01.water || p10.water)) tri([p00.p, p01.p, p10.p]);
          if (p11.valid && p10.valid && p01.valid && (p11.water || p10.water || p01.water)) tri([p11.p, p10.p, p01.p]);
        }
      }
    }
  }
  if (layer1) riverRibbons(layout, flow, hm, tri);
  // O rio que chega à beira vira cachoeira: uma cortina que desce e some antes do mar de nuvens.
  for (const fall of flow.falls) {
    // Camada 1: queda pequena (rio que chega no lago ou no mar quase no nível) não vira cortina: a faixa do rio só
    // deságua. A cortina de meio metro saía como um painel listrado em pé no meio da água.
    if (fall.drop !== undefined && fall.drop < FALL_CURTAIN_MIN) continue;
    // A cortina tem a largura do rio que chega à beira (e abre um pouco ao cair).
    const sideX = -fall.dirZ * (fall.width / 2);
    const sideZ = fall.dirX * (fall.width / 2);
    // Camada 1: a queda vai só até a água de baixo (um pouco além, escondida sob a lâmina), sai menos da beira e não
    // some no caminho. Sem `drop`, é a beira da ilha suspensa: cai FALL_DROP e desaparece antes do mar de nuvens.
    const short = fall.drop !== undefined;
    const height = short ? fall.drop! + WATER_SHORE_DEPTH + 0.15 : FALL_DROP;
    const reach = Math.sqrt(height / FALL_DROP);
    // Um fio de água por coluna: cada um com a sua fase, para as faixas brancas não descerem todas juntas.
    const shifts = Array.from({ length: FALL_COLUMNS }, () => rng() * 6);
    const at = (side: number, row: number) => {
      const t = row / FALL_ROWS;
      // A água sobe a beira rente à lâmina do rio, dobra por cima dela (queda lenta no começo) e depois despenca,
      // abrindo para os lados. A saída para fora é maior que a saliência da rocha da base, que ficava na frente.
      const out = (-0.3 + 3 * Math.sqrt(t) + 1.2 * t * t) * reach;
      const drop = height * Math.pow(t, 1.6);
      const spread = 1 + 0.25 * t * reach;
      return [
        fall.x + sideX * side * spread + fall.dirX * out,
        fall.y + WATER_SHORE_DEPTH - drop,
        fall.z + sideZ * side * spread + fall.dirZ * out,
        -drop,
        1,
        short ? 1 - 0.35 * t : Math.pow(1 - t, 1.3),
        STREAM_WAVE * 0.5,
      ];
    };
    for (let row = 0; row < FALL_ROWS; row++) {
      // Borda de cima e começo da queda: espuma forte; depois só os fios brancos da correnteza. A queda curta
      // espuma de novo onde bate na água de baixo.
      const foam = row < 2 ? 0.9 - row * 0.2 : short && row >= FALL_ROWS - 3 ? 0.75 : 0.38;
      for (let s = 0; s < FALL_COLUMNS; s++) {
        const a = at(-1 + (s * 2) / FALL_COLUMNS, row);
        const b = at(-1 + ((s + 1) * 2) / FALL_COLUMNS, row);
        const c = at(-1 + (s * 2) / FALL_COLUMNS, row + 1);
        const d = at(-1 + ((s + 1) * 2) / FALL_COLUMNS, row + 1);
        tri([a, c, b], { foam, shift: shifts[s] });
        tri([d, b, c], { foam, shift: shifts[s] });
      }
    }
  }
  if (!positions.length) return;

  const moving = new Float32Array(positions);
  const liveColors = new Float32Array(colors);
  const paint = (seconds: number) => {
    const travel = seconds * CURRENT_SPEED;
    for (let f = 0; f < faceCurrent.length; f++) {
      for (let n = 0; n < 3; n++) {
        const vi = f * 3 + n;
        // downstream diminui rio abaixo: somar o tempo faz as faixas andarem no sentido da água.
        const along = vertCurrent[vi] + travel + faceShift[f];
        const phase = faceIsFall[f] ? 0 : positions[vi * 3] * 0.9 + positions[vi * 3 + 2] * 0.7;
        const band = Math.sin(along * CURRENT_WAVE_LONG) * 0.6 + Math.sin(along * CURRENT_WAVE_SHORT + phase) * 0.4;
        const force = vertStrength[vi];
        const crest = Math.max(0, band);
        // Estilo pintado: turquesa claro no raso, azul-petróleo no fundo e uma faixa de espuma que pulsa na margem.
        const depth = vertDepth[vi];
        const deep = Math.min(1, depth / WATER_DEEP);
        // Na Camada 1 a espuma da margem é desenhada no chão (TerrainMaterial), na linha d'água exata.
        const shore = faceIsFall[f] || layer1 ? 0 : Math.max(0, 1 - depth / WATER_FOAM_DEPTH);
        const lap = 0.6 + 0.25 * Math.sin(seconds * 1.8 + phase * 1.7);
        // Camada 1: fios brancos mais fortes na correnteza e espuma que pulsa na beira da faixa do rio.
        const streaks = layer1 ? 0.8 : 0.45;
        const white = Math.min(
          1,
          faceFoam[f] * (0.65 + 0.35 * band) +
            crest * crest * force * streaks +
            shore * shore * lap +
            vertFoam[vi] * lap * (0.7 + 0.3 * band),
        );
        const tone = band * force * 0.05;
        const r = shallowC[0] + (deepC[0] - shallowC[0]) * deep + tone;
        const g = shallowC[1] + (deepC[1] - shallowC[1]) * deep + tone;
        const b = shallowC[2] + (deepC[2] - shallowC[2]) * deep + tone;
        const v = vi * 4;
        liveColors[v] = r + (0.95 - r) * white;
        liveColors[v + 1] = g + (0.98 - g) * white;
        liveColors[v + 2] = b + (1 - b) * white;
      }
    }
  };
  paint(performance.now() / 1000);

  const mesh = new Mesh('water2', scene);
  const data = new VertexData();
  data.positions = positions;
  data.indices = indices;
  data.colors = liveColors;
  data.uvs = uvs;
  data.normals = positions.map((_, k) => (k % 3 === 1 ? 1 : 0));
  data.applyToMesh(mesh, true);
  mesh.hasVertexAlpha = true; // a cachoeira some aos poucos
  const mat = new StandardMaterial('water2-mat', scene);
  mat.diffuseColor = new Color3(1, 1, 1);
  // Ondinhas pintadas que deslizam devagar; o brilho do céu aparece na água vista de lado (fresnel).
  const ripples = paintedTexture(scene, 'water');
  mat.diffuseTexture = ripples;
  mat.emissiveColor = new Color3(0.06, 0.16, 0.2);
  mat.emissiveFresnelParameters = new FresnelParameters({
    leftColor: new Color3(0.45, 0.6, 0.66),
    rightColor: Color3.Black(),
    power: 2.5,
    bias: 0.05,
  });
  mat.specularColor = new Color3(0.2, 0.25, 0.3); // em superfície plana, mais que isso vira uma mancha branca
  mat.specularPower = 48;
  // Camada 1: ondinhas no relevo (mapa de normais) que andam com a água; com elas o brilho vira reflexo nas cristas.
  const riverWaves = layer1 ? waveNormalTexture(scene, 'rio') : undefined;
  if (riverWaves) {
    riverWaves.level = 0.5;
    mat.bumpTexture = riverWaves;
    mat.specularColor = new Color3(0.6, 0.65, 0.7);
    mat.specularPower = 80;
  }
  mat.alpha = layer1 ? 0.88 : 0.72; // com 0,6 a grama aparecia através do rio
  mat.backFaceCulling = false;
  mesh.material = mat;
  mesh.isPickable = false;
  mesh.alwaysSelectAsActiveMesh = true;

  const base = positions;
  let since = 0;
  const waves = scene.onBeforeRenderObservable.add(() => {
    const dt = scene.getEngine().getDeltaTime();
    ripples.uOffset = (ripples.uOffset + dt * 0.000012) % 1;
    ripples.vOffset = (ripples.vOffset + dt * 0.00002) % 1;
    if (riverWaves) {
      riverWaves.uOffset = (riverWaves.uOffset + dt * 0.00004) % 1;
      riverWaves.vOffset = (riverWaves.vOffset + dt * 0.00006) % 1;
    }
    since += dt;
    if (since < WAVE_INTERVAL_MS) return;
    since = 0;
    const seconds = performance.now() / 1000;
    const t = seconds / 0.7;
    for (let k = 0; k < base.length; k += 3) {
      moving[k + 1] =
        base[k + 1] + Math.sin(base[k] * 1.3 + t) * Math.cos(base[k + 2] * 1.1 + t * 0.8) * waveHeight[k / 3];
    }
    mesh.updateVerticesData(VertexBuffer.PositionKind, moving);
    paint(seconds);
    mesh.updateVerticesData(VertexBuffer.ColorKind, liveColors);
  });
  mesh.onDisposeObservable.add(() => scene.onBeforeRenderObservable.remove(waves));
}
