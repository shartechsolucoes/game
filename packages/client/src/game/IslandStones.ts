import '@babylonjs/core/Meshes/thinInstanceMesh';
import { Matrix, Quaternion, Vector3 } from '@babylonjs/core/Maths/math.vector';
import type { Scene } from '@babylonjs/core/scene';
import { createRng } from '@ambar/shared';
import { paintedTexture } from './PaintedTextures.ts';
import { faceted, facetedMesh, facetQuad, facetTri, type Faceted, type Rgb, type Vec3 } from './Faceted.ts';

/** Nomes das malhas dos blocos (o editor as descarta para refazer a beira das ilhas). */
export const STONE_MESHES = ['stones2-moss', 'stones2-drape', 'stones2-plain'];

/** Um trecho da beira da ilha: ponto médio, direção para fora, topo (chão) e fundo da parede de rocha. */
export interface IslandEdge {
  x: number;
  z: number;
  outX: number;
  outZ: number;
  top: number;
  bottom: number;
  /** Paridade do trecho na grade: as fileiras de baixo, mais largas, usam só metade dos trechos. */
  odd: boolean;
}

const STONE: Rgb = [0.66, 0.58, 0.46];
const MOSS_TOP: Rgb = [0.42, 0.7, 0.14];
const MOSS_SIDE: Rgb = [0.26, 0.48, 0.1];

/** Quanto (m) a frente da fileira de cima sai da parede (a cachoeira tem de passar por fora disso). */
const STONE_OUT = 0.3;
/** Recuo (m) de cada fileira em relação à de cima. */
const ROW_INSET = 0.28;
const MAX_ROWS = 3;

/**
 * Prisma de pedra lapidada: base retangular com as quinas chanfradas (octógono) e vértices levemente tortos, para
 * parecer talhado à mão. Coordenadas no molde: x largura, z profundidade (+z é a frente), y de y0 a y1.
 */
function stonePrism(
  g: Faceted,
  rng: () => number,
  box: { x0: number; x1: number; z0: number; z1: number; y0: number; y1: number },
  side: Rgb,
  top: Rgb,
) {
  const { x0, x1, z0, z1, y0, y1 } = box;
  const ch = Math.min(x1 - x0, z1 - z0) * 0.16;
  const ring = (y: number, jitter: number): Vec3[] =>
    [
      [x0 + ch, z0],
      [x1 - ch, z0],
      [x1, z0 + ch],
      [x1, z1 - ch],
      [x1 - ch, z1],
      [x0 + ch, z1],
      [x0, z1 - ch],
      [x0, z0 + ch],
    ].map(([x, z]) => [x + (rng() - 0.5) * jitter, y + (rng() - 0.5) * jitter, z + (rng() - 0.5) * jitter]);
  const lo = ring(y0, 0.05);
  const hi = ring(y1, 0.06);
  const shade = (c: Rgb): Rgb => {
    const f = 0.88 + rng() * 0.2;
    return [c[0] * f, c[1] * f, c[2] * f];
  };
  for (let k = 0; k < 8; k++) {
    const n = (k + 1) % 8;
    facetQuad(g, lo[k], lo[n], hi[n], hi[k], shade(side));
  }
  for (let k = 1; k < 7; k++) {
    facetTri(g, hi[0], hi[k], hi[k + 1], shade(top));
    facetTri(g, lo[0], lo[k + 1], lo[k], shade(side));
  }
}

/** Bloco da fileira de cima: pedra com uma tampa de musgo que passa um pouco da borda; opcionalmente franjas caindo. */
function mossBlock(seed: number, drape: boolean): Faceted {
  const rng = createRng(seed);
  const g = faceted();
  stonePrism(g, rng, { x0: -0.5, x1: 0.5, z0: -0.5, z1: 0.5, y0: -1, y1: -0.2 }, STONE, STONE);
  stonePrism(g, rng, { x0: -0.54, x1: 0.54, z0: -0.5, z1: 0.56, y0: -0.26, y1: 0 }, MOSS_SIDE, MOSS_TOP);
  if (drape) {
    // Franjas de musgo: triângulos que pendem da frente da tampa, cada um com o seu comprimento.
    const strands = 6;
    for (let s = 0; s < strands; s++) {
      const xa = -0.46 + (s / strands) * 0.92;
      const xb = -0.46 + ((s + 1) / strands) * 0.92;
      const length = 0.2 + rng() * 0.45;
      const tip: Vec3 = [(xa + xb) / 2 + (rng() - 0.5) * 0.05, -0.24 - length, 0.6];
      facetTri(g, [xa, -0.18, 0.575], [xb, -0.18, 0.575], tip, s % 2 ? MOSS_SIDE : MOSS_TOP);
    }
  }
  return g;
}

function plainBlock(seed: number): Faceted {
  const g = faceted();
  stonePrism(g, createRng(seed), { x0: -0.5, x1: 0.5, z0: -0.5, z1: 0.5, y0: -1, y1: 0 }, STONE, STONE);
  return g;
}

/**
 * Blocos de pedra lapidada na beira das ilhas flutuantes (só visual): a fileira de cima tem tampa de musgo e às vezes
 * franjas; as de baixo recuam e ficam mais largas, até o fim da parede de rocha. Pula os trechos perto das
 * cachoeiras (`skip`), para a água sair limpa por cima da beira.
 */
export function createIslandStones(scene: Scene, edges: IslandEdge[], skip: (x: number, z: number) => boolean) {
  const rng = createRng(41);
  const buckets: Record<string, { matrices: number[]; colors: number[] }> = {};
  for (const name of STONE_MESHES) buckets[name] = { matrices: [], colors: [] };
  const m = new Matrix();
  const add = (name: string, e: IslandEdge, width: number, height: number, depth: number, top: number, out: number) => {
    const yaw = Math.atan2(e.outX, e.outZ) + (rng() - 0.5) * 0.25;
    const center = out - depth / 2; // a frente do bloco fica `out` metros para fora da parede
    Matrix.ComposeToRef(
      new Vector3(width, height, depth),
      Quaternion.RotationYawPitchRoll(yaw, 0, 0),
      new Vector3(e.x + e.outX * center, top, e.z + e.outZ * center),
      m,
    );
    const b = buckets[name];
    b.matrices.push(...m.toArray());
    const tint = 0.82 + rng() * 0.3;
    b.colors.push(tint, tint * (0.97 + rng() * 0.05), tint * (0.94 + rng() * 0.06), 1);
  };
  for (const e of edges) {
    if (skip(e.x, e.z)) continue;
    let top = e.top - 0.04; // logo abaixo do chão: a tampa de musgo continua a grama
    for (let row = 0; row < MAX_ROWS; row++) {
      if (row > 0 && e.odd) break; // fileiras de baixo: blocos mais largos, em metade dos trechos
      const height = row === 0 ? 0.95 + rng() * 0.45 : 0.9 + rng() * 0.6;
      if (row > 0 && top - height < e.bottom - 0.3) break; // não passa do fim da parede de rocha
      const width = row === 0 ? 1.05 + rng() * 0.45 : 1.55 + rng() * 0.5;
      const name = row > 0 ? 'stones2-plain' : rng() < 0.35 ? 'stones2-drape' : 'stones2-moss';
      add(name, e, width, height, 1.1, top, STONE_OUT - row * ROW_INSET);
      top -= height;
    }
  }
  STONE_MESHES.forEach((name, n) => {
    const b = buckets[name];
    if (!b.matrices.length) return;
    const proto = name === 'stones2-plain' ? plainBlock(510) : mossBlock(500 + n, name === 'stones2-drape');
    const mesh = facetedMesh(scene, name, proto, paintedTexture(scene, 'rock'));
    mesh.thinInstanceSetBuffer('matrix', new Float32Array(b.matrices), 16, true);
    mesh.thinInstanceSetBuffer('color', new Float32Array(b.colors), 4, true);
    mesh.alwaysSelectAsActiveMesh = true;
    mesh.freezeWorldMatrix();
  });
}
