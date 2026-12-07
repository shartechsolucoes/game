import '@babylonjs/core/Meshes/thinInstanceMesh';
import { Color3 } from '@babylonjs/core/Maths/math.color';
import { Matrix, Quaternion, Vector3 } from '@babylonjs/core/Maths/math.vector';
import { Mesh } from '@babylonjs/core/Meshes/mesh';
import { TransformNode } from '@babylonjs/core/Meshes/transformNode';
import { MaterialPluginBase } from '@babylonjs/core/Materials/materialPluginBase';
import type { Material } from '@babylonjs/core/Materials/material';
import type { UniformBuffer } from '@babylonjs/core/Materials/uniformBuffer';
import { ShaderLanguage } from '@babylonjs/core/Materials/shaderLanguage';
import type { SubMesh } from '@babylonjs/core/Meshes/subMesh';
import { PBRMaterial } from '@babylonjs/core/Materials/PBR/pbrMaterial';
import { VertexData } from '@babylonjs/core/Meshes/mesh.vertexData';
import type { Scene } from '@babylonjs/core/scene';
import { createRng, groundHeight, insideDigSphere, type LevelLayout } from '@ambar/shared';

/** Touceira: um punhado de lâminas de geometria (sem textura nem transparência, bem mais leve que planos com alpha). */
const TUFT_HEIGHT = 0.55;
const BLADES_PER_TUFT = 7;

/** Quantas pessoas/criaturas empurram a grama ao mesmo tempo (as mais próximas da câmera). */
const MAX_BENDERS = 8;
/** Raio (m) em que um corpo curva a grama. */
const BEND_RADIUS = 1.1;
const benders = new Float32Array(MAX_BENDERS * 4);

/** Quem está pisando na grama neste quadro (jogador, outros jogadores, criaturas). Chamar todo quadro. */
export function setGrassBenders(points: { x: number; y: number; z: number }[]) {
  benders.fill(0);
  for (let i = 0; i < Math.min(points.length, MAX_BENDERS); i++) {
    benders[i * 4] = points[i].x;
    benders[i * 4 + 1] = points[i].y;
    benders[i * 4 + 2] = points[i].z;
    benders[i * 4 + 3] = 1;
  }
}

/**
 * Gramado (GrassField.ts): até `full` m todos os tufos aparecem; daí até `end` sobra só a fração `share`, e nos
 * últimos `edge` m antes de `end` todos somem. Cada tufo tem uma posição sorteada (grassRank, 0 a 1) e encolhe até o
 * chão quando a fração passa por ela: some aos poucos em vez de piscar.
 */
export const FIELD_FADE = { full: 12, end: 54, share: 0.14, edge: 6 } as const;

/** Fração dos tufos do gramado que aparece a `dist` m da câmera (a mesma conta do shader). */
export function fieldKeep(dist: number): number {
  const { full, end, share, edge } = FIELD_FADE;
  const t = Math.min(1, Math.max(0, (dist - full) / (end - full)));
  const e = Math.min(1, Math.max(0, (dist - (end - edge)) / edge));
  return (1 + (share - 1) * t) * (1 - e * e * (3 - 2 * e));
}

/**
 * Troca do molde fino (perto) pelo leve (longe), tufo a tufo: cada tufo troca a `at` m da câmera, com uma variação
 * sorteada de até `band` m. Trocar o bloco inteiro de uma vez desenhava um anel de quadrados em volta do jogador.
 */
export const FIELD_LOD_SWITCH = { at: 14, band: 5 } as const;

/** Largura mínima (px) da lâmina do gramado: mais fina que um pixel, ela cintila. */
const FIELD_MIN_PX = 1.1;

interface WindOptions {
  height: number;
  sway: number;
  /**
   * Gramado: lâminas engrossam com a distância e tufos somem aos poucos (atributos grassSide e grassRank). `near` e
   * `far` dizem qual dos dois moldes é, e cada um só desenha os tufos do seu lado de FIELD_LOD_SWITCH.
   */
  field: false | 'near' | 'far';
}

/**
 * Número de cada combinação de opções do vento, posto num define: o Babylon reaproveita o shader compilado pelos
 * defines, não pelo código injetado, e sem isso a grama de perto e a de longe usavam o mesmo shader (e uma sumia).
 */
const variants = new Map<string, number>();

/** Opções do plugin em construção: o construtor da base já pede o código do shader, antes dos campos existirem. */
let pendingWind: WindOptions = { height: TUFT_HEIGHT, sway: 1, field: false };

/** Vento e pisoteio no vertex shader do material PBR: só os vértices de cima se mexem, a base fica no chão. */
export class GrassWindPlugin extends MaterialPluginBase {
  private wind!: WindOptions;

  /**
   * `height`: altura (m, no molde) em que o vértice já balança por inteiro; abaixo disso, menos (a base fica presa).
   * `sway`: multiplica a amplitude do vento (plantas maiores balançam mais que a grama).
   */
  constructor(material: Material, height = TUFT_HEIGHT, sway = 1, field: WindOptions['field'] = false) {
    pendingWind = { height, sway, field };
    super(material, 'GrassWind', 200, { GRASS_WIND: false, GRASS_VARIANT: 0 });
    this.wind = pendingWind;
    this._enable(true);
  }

  private get height(): number {
    return (this.wind ?? pendingWind).height;
  }

  private get sway(): number {
    return (this.wind ?? pendingWind).sway;
  }

  private get field(): WindOptions['field'] {
    return (this.wind ?? pendingWind).field;
  }

  getAttributes(attributes: string[]) {
    if (this.field) attributes.push('grassSide', 'grassRank');
  }

  prepareDefines(defines: Record<string, unknown>) {
    defines.GRASS_WIND = true;
    const key = `${this.height}|${this.sway}|${this.field}`;
    if (!variants.has(key)) variants.set(key, variants.size + 1);
    defines.GRASS_VARIANT = variants.get(key);
  }

  isCompatible(): boolean {
    return true; // o mesmo vento existe em GLSL (WebGL) e em WGSL (WebGPU)
  }

  private get webgpu(): boolean {
    return this._material.getScene().getEngine().isWebGPU;
  }

  getUniforms() {
    // WebGPU só aceita uniformes dentro do bloco (UBO) do material; no WebGL eles são externos.
    if (this.webgpu) {
      return {
        ubo: [
          { name: 'grassTime', size: 1, type: 'float' },
          ...(this.field ? [{ name: 'grassView', size: 4, type: 'vec4' }] : []),
          // Um vec4 por corpo: o bloco do material no WebGPU não aceita matriz de vec4 vinda de plugin.
          ...Array.from({ length: MAX_BENDERS }, (_, i) => ({ name: `grassBender${i}`, size: 4, type: 'vec4' })),
        ],
      };
    }
    return { ubo: [], externalUniforms: ['grassTime', 'grassBenders', ...(this.field ? ['grassView'] : [])] };
  }

  bindForSubMesh(ub: UniformBuffer, scene: Scene, _engine: unknown, subMesh: SubMesh) {
    const time = (performance.now() / 1000) % 628;
    // Câmera e tamanho (m) de um pixel a 1 m dela, para a largura mínima das lâminas.
    const cam = scene.activeCamera;
    const eye = cam?.globalPosition;
    const pixel = cam ? (2 * Math.tan(cam.fov / 2)) / Math.max(1, scene.getEngine().getRenderHeight()) : 0;
    if (this.webgpu) {
      ub.updateFloat('grassTime', time);
      if (this.field) ub.updateFloat4('grassView', eye?.x ?? 0, eye?.y ?? 0, eye?.z ?? 0, pixel);
      for (let i = 0; i < MAX_BENDERS; i++)
        ub.updateFloat4(`grassBender${i}`, benders[i * 4], benders[i * 4 + 1], benders[i * 4 + 2], benders[i * 4 + 3]);
      return;
    }
    const effect = subMesh.effect;
    if (!effect) return;
    effect.setFloat('grassTime', time);
    effect.setArray4('grassBenders', Array.from(benders));
    if (this.field) effect.setFloat4('grassView', eye?.x ?? 0, eye?.y ?? 0, eye?.z ?? 0, pixel);
  }

  getCustomCode(shaderType: string, shaderLanguage = ShaderLanguage.GLSL): { [point: string]: string } | null {
    if (shaderType !== 'vertex') return null;
    const { full, end, share, edge } = FIELD_FADE;
    const f = (n: number) => n.toFixed(4);
    // Distância em que este tufo troca de molde (sorteada pelo rank, para a troca não sair em linha).
    const lodAt = (rank: string) =>
      `${f(FIELD_LOD_SWITCH.at)} + (fract(${rank} * 37.0) - 0.5) * ${f(FIELD_LOD_SWITCH.band)}`;
    const lodSide = (rank: string) =>
      this.field === 'near' ? `step(gdist, ${lodAt(rank)})` : `step(${lodAt(rank)}, gdist)`;
    if (shaderLanguage === ShaderLanguage.WGSL) {
      const field = this.field
        ? `
        let gdist: f32 = distance(groot, uniforms.grassView.xyz);
        let gside: vec3f = mat3x3f(finalWorld[0].xyz, finalWorld[1].xyz, finalWorld[2].xyz) * vec3f(vertexInputs.grassSide.x, 0.0, vertexInputs.grassSide.y);
        let gsw: f32 = length(gside);
        if (gsw > 0.0) {
          worldPos = vec4f(worldPos.xyz + gside * clamp(gdist * uniforms.grassView.w * ${f(FIELD_MIN_PX / 2)} / gsw - 1.0, 0.0, 6.0), worldPos.w);
        }
        let gkeep: f32 = mix(1.0, ${f(share)}, clamp((gdist - ${f(full)}) / ${f(end - full)}, 0.0, 1.0)) * (1.0 - smoothstep(${f(end - edge)}, ${f(end)}, gdist));
        let gshow: f32 = clamp((gkeep - vertexInputs.grassRank) * 12.0, 0.0, 1.0) * ${lodSide('vertexInputs.grassRank')};
        worldPos.y = groot.y + (worldPos.y - groot.y) * gshow;`
        : '';
      return {
        ...(this.field ? { CUSTOM_VERTEX_DEFINITIONS: 'attribute grassSide: vec2f;\nattribute grassRank: f32;' } : {}),
        CUSTOM_VERTEX_UPDATE_WORLDPOS: `
        var gw: f32 = clamp(vertexInputs.position.y / ${this.height.toFixed(3)}, 0.0, 1.0);
        gw = gw * gw * ${this.sway.toFixed(2)};
        let groot: vec3f = finalWorld[3].xyz;${field}
        let gph: f32 = groot.x * 0.7 + groot.z * 0.5;
        worldPos.x += (sin(uniforms.grassTime * 1.7 + gph) * 0.07 + sin(uniforms.grassTime * 0.6 + groot.z * 0.3) * 0.05) * gw;
        worldPos.z += sin(uniforms.grassTime * 1.3 + gph * 1.3) * 0.04 * gw;
        var gb = array<vec4f, ${MAX_BENDERS}>(${Array.from({ length: MAX_BENDERS }, (_, i) => `uniforms.grassBender${i}`).join(', ')});
        for (var gi: i32 = 0; gi < ${MAX_BENDERS}; gi++) {
          let gd: vec2f = groot.xz - gb[gi].xz;
          let gl: f32 = length(gd);
          let gf: f32 = (1.0 - smoothstep(0.0, ${BEND_RADIUS.toFixed(2)}, gl)) * gb[gi].w;
          let gpush: vec2f = gd / max(gl, 0.001) * gf * 0.45 * gw;
          worldPos.x += gpush.x;
          worldPos.z += gpush.y;
          worldPos.y -= gf * 0.2 * gw;
        }
      `,
      };
    }
    const field = this.field
      ? `
        float gdist = distance(groot, grassView.xyz);
        vec3 gside = mat3(finalWorld) * vec3(grassSide.x, 0.0, grassSide.y);
        float gsw = length(gside);
        if (gsw > 0.0) worldPos.xyz += gside * clamp(gdist * grassView.w * ${f(FIELD_MIN_PX / 2)} / gsw - 1.0, 0.0, 6.0);
        float gkeep = mix(1.0, ${f(share)}, clamp((gdist - ${f(full)}) / ${f(end - full)}, 0.0, 1.0)) * (1.0 - smoothstep(${f(end - edge)}, ${f(end)}, gdist));
        float gshow = clamp((gkeep - grassRank) * 12.0, 0.0, 1.0) * ${lodSide('grassRank')};
        worldPos.y = groot.y + (worldPos.y - groot.y) * gshow;`
      : '';
    return {
      CUSTOM_VERTEX_DEFINITIONS: `uniform float grassTime;
uniform vec4 grassBenders[${MAX_BENDERS}];${
        this.field
          ? `
uniform vec4 grassView;
attribute vec2 grassSide;
attribute float grassRank;`
          : ''
      }`,
      CUSTOM_VERTEX_UPDATE_WORLDPOS: `
        float gw = clamp(position.y / ${this.height.toFixed(3)}, 0.0, 1.0);
        gw = gw * gw * ${this.sway.toFixed(2)};
        vec3 groot = finalWorld[3].xyz;${field}
        float gph = groot.x * 0.7 + groot.z * 0.5;
        worldPos.x += (sin(grassTime * 1.7 + gph) * 0.07 + sin(grassTime * 0.6 + groot.z * 0.3) * 0.05) * gw;
        worldPos.z += sin(grassTime * 1.3 + gph * 1.3) * 0.04 * gw;
        for (int i = 0; i < ${MAX_BENDERS}; i++) {
          vec2 gd = groot.xz - grassBenders[i].xz;
          float gl = length(gd);
          float gf = (1.0 - smoothstep(0.0, ${BEND_RADIUS.toFixed(2)}, gl)) * grassBenders[i].w;
          worldPos.xz += gd / max(gl, 0.001) * gf * 0.45 * gw;
          worldPos.y -= gf * 0.2 * gw;
        }
      `,
    };
  }
}

/** Gramado: altura (m) da lâmina mais alta e raio (m) do tufo. */
const FIELD_HEIGHT = 0.3;
export const FIELD_RADIUS = 0.48;
/** Lâminas por tufo e metade da largura (m) da base: de perto, muitas e finíssimas; ao longe, poucas e mais largas. */
const FIELD_LOD = {
  near: { blades: 130, half: 0.0022 },
  far: { blades: 36, half: 0.0075 },
} as const;

/**
 * Molde do gramado (GrassField.ts): o estilo da touceira do editor (lâminas sem textura, vento e pisoteio), fina e
 * fechada: cada lâmina é um triângulo só. Base escura (a sombra entre as lâminas, que dá profundidade vista de cima) e
 * ponta clara; a cor de cada tufo (instância) multiplica estas.
 */
export function grassFieldProto(scene: Scene, lod: keyof typeof FIELD_LOD): Mesh {
  const name = `grass-field-${lod}`;
  const existing = scene.getMeshByName(name);
  if (existing) return existing as Mesh;
  const { blades, half } = FIELD_LOD[lod];
  const proto = new Mesh(name, scene);
  const rng = createRng(977);
  const positions: number[] = [];
  const colors: number[] = [];
  const indices: number[] = [];
  const sides: number[] = [];
  for (let i = 0; i < blades; i++) {
    const a = rng() * Math.PI * 2;
    const r = Math.sqrt(rng()) * FIELD_RADIUS;
    const ox = Math.cos(a) * r;
    const oz = Math.sin(a) * r;
    const face = rng() * Math.PI * 2;
    const w = half * (0.75 + rng() * 0.5);
    const wx = Math.cos(face) * w;
    const wz = Math.sin(face) * w;
    const h = FIELD_HEIGHT * (0.5 + rng() * 0.5);
    const lean = h * (0.08 + rng() * 0.38);
    const la = face + Math.PI / 2 + (rng() - 0.5);
    const tint = 0.72 + rng() * 0.5;
    const base = positions.length / 3;
    positions.push(ox - wx, 0, oz - wz, ox + wx, 0, oz + wz, ox + Math.cos(la) * lean, h, oz + Math.sin(la) * lean);
    sides.push(-wx, -wz, wx, wz, 0, 0); // meia largura da base: o shader alarga a lâmina ao longe
    const dark = [0.05 * tint, 0.17 * tint, 0.02 * tint, 1];
    colors.push(...dark, ...dark, 0.36 * tint, 0.64 * tint, 0.1 * tint, 1);
    indices.push(base, base + 1, base + 2);
  }
  const data = new VertexData();
  data.positions = positions;
  data.indices = indices;
  data.colors = colors;
  data.normals = positions.map((_, n) => (n % 3 === 1 ? 1 : 0)); // luz vinda de cima, como no chão
  data.applyToMesh(proto);
  proto.setVerticesData('grassSide', sides, false, 2);
  const matName = lod === 'near' ? 'gramado' : 'gramado-longe';
  let mat = scene.getMaterialByName(matName) as PBRMaterial | null;
  if (!mat) {
    mat = new PBRMaterial(matName, scene);
    mat.albedoColor = new Color3(1, 1, 1);
    mat.backFaceCulling = false;
    mat.metallic = 0;
    mat.roughness = 1;
    mat.maxSimultaneousLights = 2;
    new GrassWindPlugin(mat, FIELD_HEIGHT, 0.6, lod);
  }
  proto.material = mat;
  proto.isPickable = false;
  proto.isVisible = false;
  return proto;
}

/** Molde da grama (geometria e material), criado uma vez por cena: cada bloco é um clone com thin instances. */
function getGrassProto(scene: Scene): Mesh {
  const existing = scene.getMeshByName('grass-proto');
  if (existing) return existing as Mesh;
  const proto = new Mesh('grass-proto', scene);
  const rng = createRng(4242);
  const positions: number[] = [];
  const colors: number[] = [];
  const indices: number[] = [];
  for (let i = 0; i < BLADES_PER_TUFT; i++) {
    // Cada lâmina: base larga, meio e ponta, inclinada para um lado (3 triângulos, 5 vértices).
    const a = rng() * Math.PI * 2;
    const ox = Math.cos(a) * rng() * 0.18;
    const oz = Math.sin(a) * rng() * 0.18;
    const face = rng() * Math.PI;
    const wx = Math.cos(face);
    const wz = Math.sin(face);
    const h = TUFT_HEIGHT * (0.55 + rng() * 0.45);
    const lean = 0.08 + rng() * 0.14;
    const lx = Math.cos(face + Math.PI / 2) * lean;
    const lz = Math.sin(face + Math.PI / 2) * lean;
    const w = 0.026 + rng() * 0.012;
    const tint = 0.85 + rng() * 0.3;
    const base = positions.length / 3;
    positions.push(
      ox - wx * w,
      0,
      oz - wz * w,
      ox + wx * w,
      0,
      oz + wz * w,
      ox - wx * w * 0.7 + lx * 0.4,
      h * 0.5,
      oz - wz * w * 0.7 + lz * 0.4,
      ox + wx * w * 0.7 + lx * 0.4,
      h * 0.5,
      oz + wz * w * 0.7 + lz * 0.4,
      ox + lx,
      h,
      oz + lz,
    );
    const dark = [0.1 * tint, 0.28 * tint, 0.07 * tint, 1];
    const mid = [0.22 * tint, 0.5 * tint, 0.12 * tint, 1];
    const tip = [0.45 * tint, 0.78 * tint, 0.22 * tint, 1];
    colors.push(...dark, ...dark, ...mid, ...mid, ...tip);
    indices.push(base, base + 1, base + 3, base, base + 3, base + 2, base + 2, base + 3, base + 4);
  }
  const normals = new Array(positions.length).fill(0).map((_, i) => (i % 3 === 1 ? 1 : 0)); // luz vinda de cima
  const data = new VertexData();
  data.positions = positions;
  data.indices = indices;
  data.colors = colors;
  data.normals = normals;
  data.applyToMesh(proto);

  const mat = new PBRMaterial('grass', scene);
  mat.albedoColor = new Color3(1, 1, 1);
  mat.backFaceCulling = false;
  mat.metallic = 0;
  mat.roughness = 1;
  mat.maxSimultaneousLights = 2; // a grama é só detalhe: a luz do teto mais próxima e a ambiente bastam
  new GrassWindPlugin(mat);
  proto.material = mat;
  proto.isPickable = false;
  proto.isVisible = false;
  return proto;
}

/** Lado (m) de cada bloco de grama: blocos fora da câmera ou longe nem são enviados à placa de vídeo. */
const CHUNK_SIZE = 16;
/** Além desta distância (m) a névoa já esconde quase tudo. */
const DRAW_DISTANCE = 48;

interface Chunk {
  mesh: Mesh;
  x: number;
  z: number;
  /** Tufos de cada mancha neste bloco (16 números por tufo). */
  parts: Set<number[]>;
}

/** Blocos de grama por cena; só os que mudaram são refeitos antes do próximo quadro. */
const fields = new WeakMap<Scene, { chunks: Map<string, Chunk>; dirty: Set<Chunk> }>();

function getField(scene: Scene) {
  const existing = fields.get(scene);
  if (existing) return existing;
  const field = { chunks: new Map<string, Chunk>(), dirty: new Set<Chunk>() };
  fields.set(scene, field);
  let since = 0;
  scene.onBeforeRenderObservable.add(() => {
    for (const chunk of field.dirty) {
      const data = new Float32Array([...chunk.parts].reduce((n, p) => n + p.length, 0));
      let offset = 0;
      for (const p of chunk.parts) {
        data.set(p, offset);
        offset += p.length;
      }
      chunk.mesh.thinInstanceSetBuffer('matrix', data, 16, true);
      chunk.mesh.thinInstanceRefreshBoundingInfo(true);
      chunk.mesh.isVisible = data.length > 0; // sem instâncias, a malha seria desenhada uma vez na origem
    }
    field.dirty.clear();
    since += scene.getEngine().getDeltaTime();
    const cam = scene.activeCamera;
    if (since < 250 || !cam) return;
    since = 0;
    const p = cam.globalPosition;
    for (const c of field.chunks.values())
      c.mesh.setEnabled(Math.hypot(c.x - p.x, c.z - p.z) < DRAW_DISTANCE + CHUNK_SIZE);
  });
  return field;
}

function getChunk(scene: Scene, field: ReturnType<typeof getField>, x: number, z: number): Chunk {
  const cx = Math.floor(x / CHUNK_SIZE);
  const cz = Math.floor(z / CHUNK_SIZE);
  const key = `${cx},${cz}`;
  let chunk = field.chunks.get(key);
  if (!chunk) {
    const mesh = getGrassProto(scene).clone(`grass-chunk-${key}`);
    mesh.makeGeometryUnique(); // as posições das thin instances ficam na geometria: clones não podem compartilhá-la
    chunk = { mesh, x: (cx + 0.5) * CHUNK_SIZE, z: (cz + 0.5) * CHUNK_SIZE, parts: new Set() };
    field.chunks.set(key, chunk);
  }
  return chunk;
}

/**
 * Mancha de grama colocada no editor: touceiras num círculo de ~1 m (vezes `scale`). O visual depende só de
 * (x, z, scale), então fica igual ao recarregar. Devolve um nó sem malha: ao descartá-lo, os tufos saem dos blocos.
 */
export function createGrassPatch(
  scene: Scene,
  layout: LevelLayout,
  x: number,
  z: number,
  scale: number,
): TransformNode {
  const field = getField(scene);
  const rng = createRng(Math.floor(x * 131 + z * 7919) >>> 0);
  const count = Math.max(8, Math.round(16 * scale * scale)); // densidade constante: a área cresce com o quadrado
  const parts = new Map<Chunk, number[]>();
  const m = new Matrix();
  for (let i = 0; i < count; i++) {
    const a = rng() * Math.PI * 2;
    const r = Math.sqrt(rng()) * 1.1 * scale;
    const tx = x + Math.cos(a) * r;
    const tz = z + Math.sin(a) * r;
    const s = 0.8 + rng() * 0.5;
    const sy = s * (0.9 + rng() * 0.6);
    const yaw = rng() * Math.PI;
    // Onde a Remover abriu o chão, o tufo não nasce (senão fica flutuando sobre o buraco).
    const gy = groundHeight(layout, tx, tz);
    if (insideDigSphere(layout, tx, gy - 0.05, tz)) continue;
    // Nada de tufo em parede ou encosta forte (a mesma regra do material: lá é rocha).
    const d = 0.4;
    const slope =
      Math.hypot(
        groundHeight(layout, tx + d, tz) - groundHeight(layout, tx - d, tz),
        groundHeight(layout, tx, tz + d) - groundHeight(layout, tx, tz - d),
      ) /
      (2 * d);
    if (slope > 0.7) continue;
    Matrix.ComposeToRef(new Vector3(s, sy, s), Quaternion.RotationYawPitchRoll(yaw, 0, 0), new Vector3(tx, gy, tz), m);
    const chunk = getChunk(scene, field, tx, tz);
    let part = parts.get(chunk);
    if (!part) parts.set(chunk, (part = []));
    for (const v of m.toArray()) part.push(v);
  }
  for (const [chunk, part] of parts) {
    chunk.parts.add(part);
    field.dirty.add(chunk);
  }
  const node = new TransformNode(`grass-patch-${x.toFixed(2)}-${z.toFixed(2)}`, scene);
  node.onDisposeObservable.add(() => {
    for (const [chunk, part] of parts) {
      chunk.parts.delete(part);
      field.dirty.add(chunk);
    }
  });
  return node;
}
