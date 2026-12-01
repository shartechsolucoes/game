import '@babylonjs/core/Meshes/thinInstanceMesh';
import { Color3 } from '@babylonjs/core/Maths/math.color';
import { Matrix, Quaternion, Vector3 } from '@babylonjs/core/Maths/math.vector';
import { Mesh } from '@babylonjs/core/Meshes/mesh';
import { MeshBuilder } from '@babylonjs/core/Meshes/meshBuilder';
import { PBRMaterial } from '@babylonjs/core/Materials/PBR/pbrMaterial';
import { PointLight } from '@babylonjs/core/Lights/pointLight';
import { Scene } from '@babylonjs/core/scene';
import { StandardMaterial } from '@babylonjs/core/Materials/standardMaterial';
import { VertexData } from '@babylonjs/core/Meshes/mesh.vertexData';
import { LAYER3_CEILING, LAYER3_CITADEL, buildLayer3, createRng, groundHeight, type LevelLayout } from '@ambar/shared';
import { applyAtmosphere } from './Atmosphere.ts';
import { createPortalVisual } from './Portal.ts';
import { createEditedProps } from './Props.ts';
import { loadTrees } from './Level1.ts';
import { paintedTexture } from './PaintedTextures.ts';
import { jitterRadial } from './Trees.ts';

/** Céu de fim de tarde: cúpula em degradê que acompanha a câmera, sem névoa, com um sol baixo no horizonte. */
function createSky(scene: Scene) {
  const radius = 190; // dentro do plano de corte da câmera (maxZ = 200)
  const dome = MeshBuilder.CreateSphere(
    'sky3',
    { diameter: radius * 2, segments: 24, updatable: true, sideOrientation: Mesh.BACKSIDE },
    scene,
  );
  const pos = dome.getVerticesData('position')!;
  const colors: number[] = [];
  const stops: [number, [number, number, number]][] = [
    [-0.15, [0.62, 0.36, 0.27]], // abaixo do horizonte: igual à névoa (Atmosphere em buildLevel3)
    [0, [0.98, 0.62, 0.35]], // horizonte alaranjado
    [0.25, [0.85, 0.42, 0.38]],
    [0.6, [0.42, 0.26, 0.5]],
    [1, [0.14, 0.12, 0.32]], // zênite azul-noite
  ];
  for (let i = 1; i < pos.length; i += 3) {
    const t = Math.max(-0.15, Math.min(1, pos[i] / radius));
    let k = 0;
    while (k < stops.length - 2 && t > stops[k + 1][0]) k++;
    const [t0, c0] = stops[k];
    const [t1, c1] = stops[k + 1];
    const f = Math.max(0, Math.min(1, (t - t0) / (t1 - t0)));
    colors.push(c0[0] + (c1[0] - c0[0]) * f, c0[1] + (c1[1] - c0[1]) * f, c0[2] + (c1[2] - c0[2]) * f, 1);
  }
  dome.setVerticesData('color', colors);
  const mat = new StandardMaterial('sky3-mat', scene);
  mat.disableLighting = true;
  mat.emissiveColor = Color3.White();
  mat.fogEnabled = false;
  mat.disableDepthWrite = true;
  dome.material = mat;
  dome.infiniteDistance = true;
  dome.isPickable = false;
  dome.applyFog = false;

  // Sol baixo, na direção oposta à da luz direcional (que vem de -0.55, -1, -0.4).
  const sunDisc = MeshBuilder.CreateDisc('sun3-disc', { radius: 16, tessellation: 40 }, scene);
  const dir = new Vector3(0.55, 0.28, 0.4).normalize();
  sunDisc.position = dir.scale(radius * 0.9);
  sunDisc.lookAt(Vector3.Zero());
  const sunMat = new StandardMaterial('sun3-mat', scene);
  sunMat.disableLighting = true;
  sunMat.emissiveColor = new Color3(1, 0.86, 0.55);
  sunMat.fogEnabled = false;
  sunMat.disableDepthWrite = true;
  sunDisc.material = sunMat;
  sunDisc.infiniteDistance = true;
  sunDisc.isPickable = false;
}

/**
 * Camada 3 (Cidadela do Cânion Carmesim) no estilo pintado à mão (sombreamento suave e texturas pintadas). O relevo vem do mapa de alturas (gerado a partir do
 * modelo 3D de referência), e cada célula vira dois triângulos planos: exatamente a superfície onde a física pisa.
 */
export function buildLevel3(scene: Scene): LevelLayout {
  const layout = buildLayer3();

  // Mesma luz das outras camadas (Atmosphere.ts), no tom de fim de tarde: sol alaranjado e rebote avermelhado da
  // rocha. A névoa é a mesma das Ilhas Suspensas (antes era bem mais densa e escurecia o cânion).
  applyAtmosphere(scene, {
    name: '3',
    sky: new Color3(0.62, 0.36, 0.27),
    sun: new Color3(1, 0.85, 0.66),
    bounce: new Color3(0.48, 0.32, 0.26),
    sunDirection: new Vector3(-0.55, -1, -0.4),
  });

  createSky(scene);
  createTerrain(scene, layout);
  createBoulders(scene, layout);
  createCitadel(scene, layout);

  createEditedProps(scene, layout, () => LAYER3_CEILING);
  if (layout.trees?.length) void loadTrees(scene, layout, createRng(11));

  for (const portal of layout.portals) {
    createPortalVisual(scene, portal.x, portal.z, portal.radius, portal.yaw, groundHeight(layout, portal.x, portal.z));
  }
  return layout;
}

/** Material liso para as formas low poly (sem textura). */
function flatMaterial(scene: Scene, name: string, color: Color3, emissive?: Color3): PBRMaterial {
  const m = new PBRMaterial(name, scene);
  m.albedoColor = color;
  m.metallic = 0;
  m.roughness = 1;
  m.maxSimultaneousLights = 4;
  if (emissive) m.emissiveColor = emissive;
  return m;
}

/** Cor do chão do cânion pela altura; o terreno e o minimapa usam a mesma. */
export function canyonGroundColor(y: number): [number, number, number] {
  if (y > 24) return [0.72, 0.47, 0.35]; // topo claro (cidadela)
  if (y > 9) return [0.68, 0.38, 0.27]; // platôs
  return [0.6, 0.31, 0.21]; // chão de poeira avermelhada
}

/** Tamanho (m) de cada repetição das texturas pintadas do cânion. */
const CANYON_TILE = 4;

/**
 * Terreno no estilo pintado à mão: os triângulos seguem a mesma diagonal da física (o que se vê é onde se pisa), mas a
 * luz é suave (normal tirada da inclinação em cada vértice) e a cor muda por vértice (faixas de rocha pela altura,
 * encostas mais escuras). A textura de rocha pintada é projetada pelo plano mais perto de cada face, para não esticar
 * nos paredões.
 */
function createTerrain(scene: Scene, layout: LevelLayout) {
  const hm = layout.heightmap!;
  const { cols, rows, cell, minX, minZ } = hm;
  const h = (i: number, j: number) => groundHeight(layout, minX + i * cell, minZ + j * cell);

  const positions: number[] = [];
  const colors: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  const d = 0.4;
  const shade = (p: number[]) => {
    const hx = (groundHeight(layout, p[0] + d, p[2]) - groundHeight(layout, p[0] - d, p[2])) / (2 * d);
    const hz = (groundHeight(layout, p[0], p[2] + d) - groundHeight(layout, p[0], p[2] - d)) / (2 * d);
    const len = Math.hypot(hx, 1, hz);
    normals.push(-hx / len, 1 / len, -hz / len);
    const steep = 1 - 1 / len; // 0 chão plano, 1 parede
    const y = p[1];
    const strata = Math.sin(y * 1.1) * 0.05 + Math.sin(y * 0.37 + 1.3) * 0.04;
    let [r, g, bl] = canyonGroundColor(y);
    const dark = Math.min(1, steep * 1.4);
    r = r * (1 - 0.4 * dark) + strata;
    g = g * (1 - 0.45 * dark) + strata * 0.7;
    bl = bl * (1 - 0.35 * dark) + strata * 0.5;
    colors.push(r, g, bl, 1);
  };
  const addTri = (a: number[], b: number[], c: number[]) => {
    const base = positions.length / 3;
    // Plano da textura: o eixo mais perto da normal da face (chão usa x,z; paredão usa x,y ou z,y).
    const n = [
      Math.abs((b[1] - a[1]) * (c[2] - a[2]) - (b[2] - a[2]) * (c[1] - a[1])),
      Math.abs((b[2] - a[2]) * (c[0] - a[0]) - (b[0] - a[0]) * (c[2] - a[2])),
      Math.abs((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])),
    ];
    const [u, v] = n[1] >= n[0] && n[1] >= n[2] ? [0, 2] : n[0] >= n[2] ? [2, 1] : [0, 1];
    for (const p of [a, b, c]) {
      positions.push(p[0], p[1], p[2]);
      shade(p);
      uvs.push(p[u] / CANYON_TILE, p[v] / CANYON_TILE);
    }
    indices.push(base, base + 2, base + 1); // Babylon desenha a face da frente no sentido horário
  };
  for (let j = 0; j < rows - 1; j++) {
    for (let i = 0; i < cols - 1; i++) {
      const p00 = [minX + i * cell, h(i, j), minZ + j * cell];
      const p10 = [minX + (i + 1) * cell, h(i + 1, j), minZ + j * cell];
      const p01 = [minX + i * cell, h(i, j + 1), minZ + (j + 1) * cell];
      const p11 = [minX + (i + 1) * cell, h(i + 1, j + 1), minZ + (j + 1) * cell];
      // A diagonal é a mesma que a física usa (ver heightmapAt em shared/terrain.ts).
      addTri(p00, p01, p10);
      addTri(p11, p10, p01);
    }
  }

  const mesh = new Mesh('ground', scene); // o editor procura a malha "ground" para refazer o relevo
  const data = new VertexData();
  data.positions = positions;
  data.indices = indices;
  data.colors = colors;
  data.normals = normals;
  data.uvs = uvs;
  data.applyToMesh(mesh, true);
  const mat = flatMaterial(scene, 'terrain3-mat', new Color3(1, 1, 1));
  mat.albedoTexture = paintedTexture(scene, 'rock');
  mesh.material = mat;
  mesh.isPickable = false;
  mesh.alwaysSelectAsActiveMesh = true;
  mesh.freezeWorldMatrix();

  // Chão escuro lá embaixo, para o vazio além das bordas não aparecer como buraco no céu.
  const floor = MeshBuilder.CreateDisc('floor3', { radius: 600, tessellation: 12 }, scene);
  floor.rotation.x = Math.PI / 2;
  floor.position.y = -40;
  floor.material = flatMaterial(scene, 'floor3-mat', new Color3(0.22, 0.1, 0.08));
  floor.isPickable = false;
}

/** Pedregulhos low poly espalhados pelo vale (só enfeite, sem colisão): thin instances, uma única chamada de desenho. */
function createBoulders(scene: Scene, layout: LevelLayout) {
  const hm = layout.heightmap!;
  const rng = createRng(57);
  // Pedra arredondada e lisa, com rocha pintada (estilo pintado à mão, não facetado).
  const proto = MeshBuilder.CreateIcoSphere('boulder3', { radius: 1, subdivisions: 3 }, scene);
  jitterRadial(proto, 0.35);
  const boulderMat = flatMaterial(scene, 'boulder3-mat', new Color3(0.62, 0.36, 0.28));
  boulderMat.albedoTexture = paintedTexture(scene, 'rock');
  proto.material = boulderMat;
  proto.isPickable = false;
  const matrices: Matrix[] = [];
  const maxX = hm.minX + (hm.cols - 1) * hm.cell;
  const maxZ = hm.minZ + (hm.rows - 1) * hm.cell;
  for (let tries = 0; tries < 2500 && matrices.length < 420; tries++) {
    const x = hm.minX + 12 + rng() * (maxX - hm.minX - 24); // longe da muralha da borda
    const z = hm.minZ + 12 + rng() * (maxZ - hm.minZ - 24);
    if (Math.hypot(x, z) < 9) continue; // deixa livre a área de nascimento e o portal
    if (layout.portals.some((p) => Math.hypot(x - p.x, z - p.z) < 6)) continue;
    const gy = groundHeight(layout, x, z);
    // só em chão pouco inclinado
    const slope = Math.hypot(groundHeight(layout, x + 1, z) - gy, groundHeight(layout, x, z + 1) - gy);
    if (slope > 0.9) continue;
    const s = 0.35 + rng() * rng() * 1.3;
    matrices.push(
      Matrix.Compose(
        new Vector3(s * (0.8 + rng() * 0.6), s * (0.6 + rng() * 0.5), s * (0.8 + rng() * 0.6)),
        Quaternion.RotationYawPitchRoll(rng() * 6.28, (rng() - 0.5) * 0.5, (rng() - 0.5) * 0.5),
        new Vector3(x, gy + s * 0.25, z),
      ),
    );
  }
  const buf = new Float32Array(matrices.length * 16);
  matrices.forEach((m, i) => m.copyToArray(buf, i * 16));
  proto.thinInstanceSetBuffer('matrix', buf, 16, true);
  proto.thinInstanceRefreshBoundingInfo(true);
  proto.alwaysSelectAsActiveMesh = true;
}

/** Cidadela no ponto mais alto: uma torre central e quatro torres menores. As colisões vêm do mesmo layout (pilares). */
function createCitadel(scene: Scene, layout: LevelLayout) {
  const stone = flatMaterial(scene, 'citadel-stone', new Color3(0.72, 0.4, 0.3));
  stone.albedoTexture = paintedTexture(scene, 'rock');
  const roof = flatMaterial(scene, 'citadel-roof', new Color3(0.42, 0.14, 0.12));
  roof.albedoTexture = paintedTexture(scene, 'bark'); // pinceladas verticais lembram telhas de madeira
  const glowMat = new StandardMaterial('citadel-glow', scene);
  glowMat.emissiveColor = new Color3(1, 0.62, 0.2);
  glowMat.disableLighting = true;

  const tower = (name: string, x: number, z: number, radius: number, height: number, roofHeight: number) => {
    const gy = groundHeight(layout, x, z);
    const depth = 4; // enterra a base na encosta
    const body = MeshBuilder.CreateCylinder(
      name,
      { diameterTop: radius * 1.8, diameterBottom: radius * 2.2, height: height + depth, tessellation: 18 },
      scene,
    );
    body.position.set(x, gy + (height - depth) / 2, z);
    body.rotation.y = x * 0.37;
    body.material = stone;
    body.isPickable = false;
    const cap = MeshBuilder.CreateCylinder(
      `${name}-roof`,
      { diameterTop: 0, diameterBottom: radius * 2.7, height: roofHeight, tessellation: 18 },
      scene,
    );
    cap.position.set(x, gy + height + roofHeight / 2, z);
    cap.rotation.y = body.rotation.y;
    cap.material = roof;
    cap.isPickable = false;
    return gy + height + roofHeight;
  };

  const keep = LAYER3_CITADEL.keep;
  const top = tower('citadel-keep', keep.x, keep.z, keep.radius, keep.height, 6);
  for (const [k, t] of LAYER3_CITADEL.towers.entries()) tower(`citadel-tower${k}`, t.x, t.z, t.radius, t.height, 3.5);

  // Janelas acesas na torre central.
  const gy = groundHeight(layout, keep.x, keep.z);
  for (let k = 0; k < 6; k++) {
    const a = (k / 6) * Math.PI * 2;
    const w = MeshBuilder.CreateBox(`citadel-window${k}`, { width: 0.5, height: 1.1, depth: 0.2 }, scene);
    w.position.set(
      keep.x + Math.sin(a) * keep.radius * 0.88,
      gy + 8 + (k % 2) * 2.2,
      keep.z + Math.cos(a) * keep.radius * 0.88,
    );
    w.rotation.y = a;
    w.material = glowMat;
    w.isPickable = false;
  }
  const light = new PointLight('citadel-light', new Vector3(keep.x, top + 1, keep.z), scene);
  light.diffuse = new Color3(1, 0.6, 0.25);
  light.intensity = 40;
  light.range = 45;
}
