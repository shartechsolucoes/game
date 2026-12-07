// Trilhas de terra (ferramenta Trilha do editor): uma faixa que acompanha o chão, com textura pintada por código
// (terra clara no meio, beira gasta e pedrinhas soltas na borda), como as trilhas de um mapa de fantasia.
// Só visual: a física não muda. Os pontos vêm de `layout.trails` (ver TrailPoint em shared/level.ts).
import { Scene } from '@babylonjs/core/scene';
import { Mesh } from '@babylonjs/core/Meshes/mesh';
import { VertexData } from '@babylonjs/core/Meshes/mesh.vertexData';
import { StandardMaterial } from '@babylonjs/core/Materials/standardMaterial';
import { DynamicTexture } from '@babylonjs/core/Materials/Textures/dynamicTexture';
import { Texture } from '@babylonjs/core/Materials/Textures/texture';
import { Color3 } from '@babylonjs/core/Maths/math.color';
import type { Observer } from '@babylonjs/core/Misc/observable';
import { groundHeight, solidSpans, type LevelLayout, type TrailPoint } from '@ambar/shared';

/** Distância (m) entre as amostras da linha suavizada. */
const SAMPLE_STEP = 0.6;
/** Vértices na largura da faixa (mais que 2 para dobrar sobre o relevo). */
const ACROSS = 7;
/** A faixa passa da meia largura por esta fração (espaço para a borda suave e as pedrinhas). */
const EDGE_MARGIN = 1.3;
/** Comprimento (m) de uma repetição da textura ao longo da trilha. */
const TEXTURE_TILE = 5;
/** Altura (m) da faixa acima do chão; o zOffset do material faz o resto. */
const LIFT = 0.07;
/** Amostras por pedaço de malha: cada pedaço some longe da câmera. */
const CHUNK_SAMPLES = 40;
/** Além disso (m) da câmera o pedaço some: lá o chão é a malha de longe, mais baixa (ver FAR_SINK e VOXEL_VIEW = 160 em Level1). */
const VIEW_DISTANCE = 155;
/** Pontos seguidos mais longe que isso (m) não se ligam: viram duas trilhas. */
const MAX_LINK = 8;

/** Trilhas cujo id começa com isto são estradas de pedra (ferramenta Estrada do editor). */
export const ROAD_PREFIX = 'road-';
const isRoad = (kind: string) => kind.startsWith(ROAD_PREFIX);
/** Passadas cujo id começa com isto são campos de trigo (GrassField desenha; aqui não há faixa). */
export const WHEAT_PREFIX = 'trigo-';

/** Trechos das estradas de pedra (pares de pontos seguidos), para o gramado não nascer em cima. */
export function roadSegments(layout: LevelLayout): { ax: number; az: number; bx: number; bz: number; r: number }[] {
  const out: { ax: number; az: number; bx: number; bz: number; r: number }[] = [];
  const roads = (layout.trails ?? []).filter((p) => isRoad(p.kind));
  for (const line of trailLines(roads)) {
    for (let i = 0; i < line.length - 1; i++) {
      const a = line[i];
      const b = line[i + 1];
      out.push({ ax: a.x, az: a.z, bx: b.x, bz: b.z, r: Math.max(a.radius, b.radius) * EDGE_MARGIN });
    }
  }
  // Ponto solto (passada de um clique só) também limpa a grama.
  for (const p of roads) out.push({ ax: p.x, az: p.z, bx: p.x, bz: p.z, r: p.radius * EDGE_MARGIN });
  return out;
}

let material: StandardMaterial | null = null;
let roadMaterial: StandardMaterial | null = null;
let meshes: Mesh[] = [];
let lastSig = '';
let observer: Observer<Scene> | null = null;

/** Redesenha as trilhas do layout (só quando a lista muda). */
export function refreshTrails(scene: Scene, layout: LevelLayout): void {
  const list = layout.trails ?? [];
  // A estrada esculpida pela Trilha (pinceladas `ramp`) muda o chão embaixo da faixa: redesenha quando elas mudam.
  const ramps = (layout.dug ?? []).filter((d) => d.kind === 'ramp').length;
  const sig = `${JSON.stringify(list)}|${ramps}`;
  if (sig === lastSig && meshes.every((m) => !m.isDisposed())) return;
  lastSig = sig;
  for (const m of meshes) m.dispose();
  meshes = [];
  if (!list.length) return;
  for (const line of trailLines(list.filter((p) => !p.kind.startsWith(WHEAT_PREFIX)))) {
    const mat = isRoad(line[0].kind) ? stoneMaterial(scene) : trailMaterial(scene);
    const samples = smoothLine(line);
    for (let i = 0; i < samples.length - 1; i += CHUNK_SAMPLES) {
      const part = samples.slice(i, Math.min(samples.length, i + CHUNK_SAMPLES + 1));
      const mesh = ribbon(scene, layout, part, meshes.length);
      mesh.material = mat;
      meshes.push(mesh);
    }
  }
  if (!observer) {
    let frame = 0;
    observer = scene.onBeforeRenderObservable.add(() => {
      if (++frame % 20 !== 0) return;
      const cam = scene.activeCamera?.globalPosition;
      if (!cam) return;
      for (const m of meshes) {
        const c = m.getBoundingInfo().boundingSphere.centerWorld;
        const r = m.getBoundingInfo().boundingSphere.radiusWorld;
        m.setEnabled(Math.hypot(c.x - cam.x, c.z - cam.z) - r < VIEW_DISTANCE);
      }
    });
  }
}

/** Separa os pontos em linhas: mesmo id, na ordem da lista, sem saltos longos. */
function trailLines(list: TrailPoint[]): TrailPoint[][] {
  const byId = new Map<string, TrailPoint[][]>();
  for (const p of list) {
    const lines = byId.get(p.kind) ?? [];
    const cur = lines[lines.length - 1];
    const prev = cur?.[cur.length - 1];
    if (!prev || Math.hypot(p.x - prev.x, p.z - prev.z) > MAX_LINK) lines.push([p]);
    else cur.push(p);
    byId.set(p.kind, lines);
  }
  return [...byId.values()].flat().filter((l) => l.length >= 2);
}

interface Sample {
  x: number;
  z: number;
  r: number;
  /** Distância (m) desde o começo da trilha, para a textura correr junto. */
  s: number;
}

/** Curva suave (Catmull-Rom) pelos pontos, amostrada a cada SAMPLE_STEP. */
function smoothLine(pts: TrailPoint[]): Sample[] {
  const out: Sample[] = [];
  const at = (i: number) => pts[Math.max(0, Math.min(pts.length - 1, i))];
  let s = 0;
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = at(i - 1);
    const p1 = at(i);
    const p2 = at(i + 1);
    const p3 = at(i + 2);
    const n = Math.max(1, Math.ceil(Math.hypot(p2.x - p1.x, p2.z - p1.z) / SAMPLE_STEP));
    for (let k = 0; k < n; k++) {
      const t = k / n;
      const x = catmull(p0.x, p1.x, p2.x, p3.x, t);
      const z = catmull(p0.z, p1.z, p2.z, p3.z, t);
      const prev = out[out.length - 1];
      if (prev) s += Math.hypot(x - prev.x, z - prev.z);
      out.push({ x, z, r: p1.radius + (p2.radius - p1.radius) * t, s });
    }
  }
  const last = pts[pts.length - 1];
  const prev = out[out.length - 1];
  out.push({ x: last.x, z: last.z, r: last.radius, s: s + Math.hypot(last.x - prev.x, last.z - prev.z) });
  // Pontas arredondadas: a largura cai nos últimos metros de cada ponta (como um semicírculo).
  const total = out[out.length - 1].s;
  for (const p of out) {
    const d = Math.min(p.s, total - p.s);
    if (d < p.r) p.r *= Math.sqrt(Math.max(0.04, 1 - ((p.r - d) / p.r) ** 2));
  }
  return out;
}

function catmull(a: number, b: number, c: number, d: number, t: number): number {
  const t2 = t * t;
  const t3 = t2 * t;
  return 0.5 * (2 * b + (c - a) * t + (2 * a - 5 * b + 4 * c - d) * t2 + (3 * b - a - 3 * c + d) * t3);
}

/** Chão onde a trilha passa: topo da rocha mais perto da altura anterior (ponte, patamar), ou o relevo. */
function floorAt(layout: LevelLayout, x: number, z: number, near: number | undefined): number {
  let best: number | undefined;
  for (const sp of solidSpans(layout, x, z)) {
    if (sp.hi < -1e3) continue;
    if (best === undefined) best = sp.hi;
    else if (near === undefined ? sp.hi > best : Math.abs(sp.hi - near) < Math.abs(best - near)) best = sp.hi;
  }
  return best ?? groundHeight(layout, x, z);
}

/** Malha da faixa sobre as amostras: ACROSS vértices na largura, cada um na altura do chão embaixo dele. */
function ribbon(scene: Scene, layout: LevelLayout, samples: Sample[], index: number): Mesh {
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  let center: number | undefined;
  samples.forEach((p, i) => {
    const a = samples[Math.max(0, i - 1)];
    const b = samples[Math.min(samples.length - 1, i + 1)];
    let dx = b.x - a.x;
    let dz = b.z - a.z;
    const len = Math.hypot(dx, dz) || 1;
    dx /= len;
    dz /= len;
    // Lado esquerdo da direção de andar.
    const nx = -dz;
    const nz = dx;
    center = floorAt(layout, p.x, p.z, center);
    for (let k = 0; k < ACROSS; k++) {
      const u = k / (ACROSS - 1);
      const off = (u - 0.5) * 2 * p.r * EDGE_MARGIN;
      const x = p.x + nx * off;
      const z = p.z + nz * off;
      positions.push(x, floorAt(layout, x, z, center) + LIFT, z);
      uvs.push(u, p.s / TEXTURE_TILE);
    }
    if (i === 0) return;
    const row = i * ACROSS;
    const prevRow = row - ACROSS;
    for (let k = 0; k < ACROSS - 1; k++) {
      // Sentido horário visto de cima: a face da frente fica para cima (ver o comentário em Level3.createTerrain).
      indices.push(prevRow + k, row + k, prevRow + k + 1, prevRow + k + 1, row + k, row + k + 1);
    }
  });
  const data = new VertexData();
  data.positions = positions;
  data.indices = indices;
  data.uvs = uvs;
  const normals: number[] = [];
  VertexData.ComputeNormals(positions, indices, normals);
  data.normals = normals;
  const mesh = new Mesh(`trilha-${index}`, scene);
  data.applyToMesh(mesh);
  mesh.isPickable = false;
  mesh.alphaIndex = 0;
  return mesh;
}

function trailMaterial(scene: Scene): StandardMaterial {
  if (material && material.getScene() === scene) return material;
  const tex = paintTrailTexture(scene);
  const mat = new StandardMaterial('trilha-mat', scene);
  mat.diffuseTexture = tex;
  mat.useAlphaFromDiffuseTexture = true;
  mat.specularColor = Color3.Black();
  mat.backFaceCulling = false;
  // Puxa a faixa para a frente do chão na profundidade: sem isso ela pisca dentro do terreno.
  mat.zOffset = -3;
  material = mat;
  return mat;
}

function stoneMaterial(scene: Scene): StandardMaterial {
  if (roadMaterial && roadMaterial.getScene() === scene) return roadMaterial;
  const mat = new StandardMaterial('estrada-mat', scene);
  mat.diffuseTexture = paintStoneTexture(scene);
  mat.useAlphaFromDiffuseTexture = true;
  mat.specularColor = new Color3(0.08, 0.08, 0.08);
  mat.backFaceCulling = false;
  mat.zOffset = -3;
  roadMaterial = mat;
  return mat;
}

/**
 * Textura da estrada: lajes de pedra irregulares (células de Voronoi) com rejunte escuro e beira recortada pelas
 * próprias pedras. u atravessa a faixa, v corre ao longo e repete (os centros são copiados em ±H para a emenda sumir).
 */
function paintStoneTexture(scene: Scene): DynamicTexture {
  const W = 256;
  const H = 512;
  const tex = new DynamicTexture('estrada-tex', { width: W, height: H }, scene, true);
  const ctx = tex.getContext() as CanvasRenderingContext2D;
  const img = ctx.createImageData(W, H);
  const rand = rng(23);
  const half = 0.5 / EDGE_MARGIN;
  // Centros das lajes numa grade sacudida (~4 por largura de estrada).
  const cols = 6;
  const rows = 22;
  const base: { x: number; y: number; tone: number; warm: number }[] = [];
  for (let j = 0; j < rows; j++)
    for (let i = 0; i < cols; i++)
      base.push({
        x: ((i + 0.15 + rand() * 0.7) / cols) * W,
        y: ((j + 0.15 + rand() * 0.7) / rows) * H,
        tone: 0.78 + rand() * 0.3,
        warm: rand(),
      });
  const pts = [...base, ...base.map((p) => ({ ...p, y: p.y - H })), ...base.map((p) => ({ ...p, y: p.y + H }))];
  const grain = new Float32Array(W * H);
  for (let i = 0; i < W * H; i++) grain[i] = rand();
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      let d1 = Infinity;
      let d2 = Infinity;
      let best = pts[0];
      for (const p of pts) {
        const dy = p.y - y;
        if (dy > 60 || dy < -60) continue;
        const d = (p.x - x) ** 2 + dy * dy;
        if (d < d1) {
          d2 = d1;
          d1 = d;
          best = p;
        } else if (d < d2) d2 = d;
      }
      // Distância até a linha entre duas lajes (rejunte) e posição da laje na largura.
      const gap = Math.sqrt(d2) - Math.sqrt(d1);
      const g = grain[y * W + x];
      const s = Math.abs((best.x / (W - 1) - 0.5) / half);
      const sp = Math.abs((x / (W - 1) - 0.5) / half);
      // Laje com o centro fora da estrada não entra: a beira fica recortada pelas pedras.
      const inside = s < 0.98 && sp < 1.12;
      const mortar = smooth(1.2, 3.2, gap);
      const bevel = smooth(2, 9, gap); // borda da laje um pouco mais escura (relevo pintado)
      const t = best.tone * (0.86 + 0.14 * bevel) + (g - 0.5) * 0.08;
      // Cinza levemente quente ou frio por laje (sRGB).
      const r = (150 + 18 * best.warm) * t;
      const gg = (146 + 8 * best.warm) * t;
      const b = (138 - 6 * best.warm) * t;
      const o = (y * W + x) * 4;
      img.data[o] = r * mortar + 70 * (1 - mortar);
      img.data[o + 1] = gg * mortar + 64 * (1 - mortar);
      img.data[o + 2] = b * mortar + 52 * (1 - mortar);
      img.data[o + 3] = inside ? 255 : 0;
    }
  }
  ctx.putImageData(img, 0, 0);
  tex.update(true);
  tex.hasAlpha = true;
  tex.wrapU = Texture.CLAMP_ADDRESSMODE;
  tex.wrapV = Texture.WRAP_ADDRESSMODE;
  tex.anisotropicFilteringLevel = 8;
  return tex;
}

/** Ruído que repete na altura da textura (soma de senos com períodos inteiros). */
function wave(v: number, seed: number): number {
  const t = v * Math.PI * 2;
  return (
    0.45 * Math.sin(t * 2 + seed) +
    0.25 * Math.sin(t * 5 + seed * 1.7) +
    0.17 * Math.sin(t * 11 + seed * 2.3) +
    0.08 * Math.sin(t * 29 + seed * 3.1) +
    0.05 * Math.sin(t * 61 + seed * 4.7)
  );
}

/** Pseudoaleatório fixo (a textura sai igual sempre). */
function rng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

/**
 * Textura da trilha: u atravessa a faixa (0,5 = meio), v corre ao longo e repete. O meio é terra clara; a beira
 * escurece e some com contorno irregular; pedrinhas cinza soltas ficam na borda.
 */
function paintTrailTexture(scene: Scene): DynamicTexture {
  const W = 256;
  const H = 512;
  const tex = new DynamicTexture('trilha-tex', { width: W, height: H }, scene, true);
  const ctx = tex.getContext() as CanvasRenderingContext2D;
  const img = ctx.createImageData(W, H);
  const rand = rng(7);
  // Manchinhas fixas (grãos e pedriscos pequenos) para o miolo não ficar liso.
  const grain = new Float32Array(W * H);
  for (let i = 0; i < W * H; i++) grain[i] = rand();
  const half = 0.5 / EDGE_MARGIN; // fração de u que corresponde à meia largura nominal
  for (let y = 0; y < H; y++) {
    const v = y / H;
    const edgeL = 0.86 + 0.13 * wave(v, 1.3);
    const edgeR = 0.86 + 0.13 * wave(v, 4.1);
    for (let x = 0; x < W; x++) {
      const u = x / (W - 1);
      const sRaw = (u - 0.5) / half; // -1..1 na meia largura
      const edge = sRaw < 0 ? edgeL : edgeR;
      const s = Math.abs(sRaw) / edge;
      // Opacidade: cheia no miolo, some entre 0,85 e 1,05 da beira (contorno irregular).
      const g = grain[y * W + x];
      const alpha = 1 - smooth(0.78, 1.04, s + (g - 0.5) * 0.06);
      const patch = 0.5 + 0.5 * wave(v + u * 0.37, 2.9) * 0.6;
      // Terra clara (sRGB), mais escura e quente perto da beira e nas manchas.
      const shade = 1 - 0.18 * smooth(0.45, 0.95, s) - 0.07 * patch + (g - 0.5) * 0.1;
      let r = 222 * shade;
      let gg = 196 * shade;
      let b = 146 * shade;
      if (g > 0.985) {
        // pedrisco claro
        r = 238;
        gg = 224;
        b = 190;
      } else if (g < 0.012) {
        r *= 0.72;
        gg *= 0.7;
        b *= 0.68;
      }
      const o = (y * W + x) * 4;
      img.data[o] = r;
      img.data[o + 1] = gg;
      img.data[o + 2] = b;
      img.data[o + 3] = Math.round(255 * Math.max(0, Math.min(1, alpha)));
    }
  }
  ctx.putImageData(img, 0, 0);
  // Pedrinhas na borda, dos dois lados, desenhadas também deslocadas de ±H para a emenda da repetição sumir.
  for (const side of [-1, 1]) {
    for (let i = 0; i < 34; i++) {
      const v = rand();
      const edge = 0.86 + 0.13 * wave(v, side < 0 ? 1.3 : 4.1);
      const s = edge * (0.86 + rand() * 0.3);
      const cx = (0.5 + side * s * half) * (W - 1);
      const rx = 3 + rand() * 6;
      const ry = rx * (0.6 + rand() * 0.35);
      const rot = rand() * Math.PI;
      const tone = 0.85 + rand() * 0.3;
      for (const shift of [-H, 0, H]) pebble(ctx, cx, v * H + shift, rx, ry, rot, tone);
    }
  }
  tex.update(true);
  tex.hasAlpha = true;
  tex.wrapU = Texture.CLAMP_ADDRESSMODE;
  tex.wrapV = Texture.WRAP_ADDRESSMODE;
  tex.anisotropicFilteringLevel = 8;
  return tex;
}

/** Uma pedrinha pintada: sombra, corpo cinza, luz em cima. */
function pebble(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  rx: number,
  ry: number,
  rot: number,
  tone: number,
): void {
  const c = (r: number, g: number, b: number, a = 1) =>
    `rgba(${Math.round(r * tone)},${Math.round(g * tone)},${Math.round(b * tone)},${a})`;
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(rot);
  ctx.fillStyle = 'rgba(60,50,36,0.45)';
  ctx.beginPath();
  ctx.ellipse(1.2, 1.6, rx * 1.08, ry * 1.08, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = c(132, 128, 120);
  ctx.beginPath();
  ctx.ellipse(0, 0, rx, ry, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = c(184, 180, 170, 0.9);
  ctx.beginPath();
  ctx.ellipse(-rx * 0.25, -ry * 0.3, rx * 0.55, ry * 0.45, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

function smooth(a: number, b: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
}
