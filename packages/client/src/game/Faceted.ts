import { Color3 } from '@babylonjs/core/Maths/math.color';
import { Mesh } from '@babylonjs/core/Meshes/mesh';
import { PBRMaterial } from '@babylonjs/core/Materials/PBR/pbrMaterial';
import { VertexData } from '@babylonjs/core/Meshes/mesh.vertexData';
import type { BaseTexture } from '@babylonjs/core/Materials/Textures/baseTexture';
import type { Scene } from '@babylonjs/core/scene';

/** Geometria low poly facetada: cada triângulo tem os próprios vértices, então a luz marca cada face (sem textura). */
export interface Faceted {
  positions: number[];
  colors: number[];
  indices: number[];
  /** Coordenadas de textura por projeção em caixa: cada face usa o plano do eixo mais perto da sua normal. */
  uvs: number[];
}

export type Vec3 = [number, number, number];
export type Rgb = [number, number, number];

export function faceted(): Faceted {
  return { positions: [], colors: [], indices: [], uvs: [] };
}

/** `uv`: coordenadas de textura dos três vértices; sem elas, projeção em caixa pela normal da face. */
export function facetTri(g: Faceted, a: Vec3, b: Vec3, c: Vec3, color: Rgb, uv?: [number, number][]) {
  const first = g.positions.length / 3;
  g.positions.push(...a, ...b, ...c);
  for (let k = 0; k < 3; k++) g.colors.push(color[0], color[1], color[2], 1);
  g.indices.push(first, first + 1, first + 2);
  if (uv) {
    for (const t of uv) g.uvs.push(t[0], t[1]);
    return;
  }
  const n = [
    (b[1] - a[1]) * (c[2] - a[2]) - (b[2] - a[2]) * (c[1] - a[1]),
    (b[2] - a[2]) * (c[0] - a[0]) - (b[0] - a[0]) * (c[2] - a[2]),
    (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]),
  ].map(Math.abs);
  const [u, v] = n[1] >= n[0] && n[1] >= n[2] ? [0, 2] : n[0] >= n[2] ? [2, 1] : [0, 1];
  for (const p of [a, b, c]) g.uvs.push(p[u], p[v]);
}

export function facetQuad(
  g: Faceted,
  a: Vec3,
  b: Vec3,
  c: Vec3,
  d: Vec3,
  color: Rgb,
  uv?: [[number, number], [number, number], [number, number], [number, number]],
) {
  facetTri(g, a, b, c, color, uv && [uv[0], uv[1], uv[2]]);
  facetTri(g, a, c, d, color, uv && [uv[0], uv[2], uv[3]]);
}

/** Molde invisível para thin instances. Duas faces e luz dos dois lados: folhas e franjas são finas. */
/** `smooth`: vértices no mesmo ponto dividem a normal (luz suave, sem quinas); senão cada face tem a sua. */
export function facetedMesh(scene: Scene, name: string, g: Faceted, texture?: BaseTexture, smooth = false): Mesh {
  const mesh = new Mesh(name, scene);
  const data = new VertexData();
  data.positions = g.positions;
  data.indices = g.indices;
  data.colors = g.colors;
  data.uvs = g.uvs;
  const normals: number[] = [];
  VertexData.ComputeNormals(g.positions, g.indices, normals);
  if (smooth) {
    const sums = new Map<string, number[]>();
    const key = (v: number) =>
      `${g.positions[v * 3].toFixed(3)},${g.positions[v * 3 + 1].toFixed(3)},${g.positions[v * 3 + 2].toFixed(3)}`;
    for (let v = 0; v < g.positions.length / 3; v++) {
      const k = key(v);
      const sum = sums.get(k) ?? [0, 0, 0];
      // Faces de lados opostos (folha dobrada vista por baixo) somam com o sinal acertado para cima.
      const up = normals[v * 3 + 1] < 0 ? -1 : 1;
      for (let c = 0; c < 3; c++) sum[c] += normals[v * 3 + c] * up;
      sums.set(k, sum);
    }
    for (let v = 0; v < g.positions.length / 3; v++) {
      const sum = sums.get(key(v))!;
      const len = Math.hypot(sum[0], sum[1], sum[2]) || 1;
      const up = normals[v * 3 + 1] < 0 ? -1 : 1;
      for (let c = 0; c < 3; c++) normals[v * 3 + c] = (sum[c] / len) * up;
    }
  }
  data.normals = normals;
  data.applyToMesh(mesh);
  const mat = new PBRMaterial(`${name}-mat`, scene);
  mat.albedoColor = new Color3(1, 1, 1);
  if (texture) mat.albedoTexture = texture;
  mat.metallic = 0;
  mat.roughness = 1;
  mat.backFaceCulling = false;
  mat.twoSidedLighting = true;
  mat.maxSimultaneousLights = 4;
  mesh.material = mat;
  mesh.isPickable = false;
  return mesh;
}
