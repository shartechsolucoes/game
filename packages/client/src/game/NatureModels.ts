import '@babylonjs/loaders/glTF/2.0/glTFLoader';
import '@babylonjs/loaders/glTF/2.0/Extensions/EXT_texture_webp';
import { BaseTexture } from '@babylonjs/core/Materials/Textures/baseTexture';
import { importarModelo as ImportMeshAsync } from './importarModelo.ts';
import { Mesh } from '@babylonjs/core/Meshes/mesh';
import type { PBRMaterial } from '@babylonjs/core/Materials/PBR/pbrMaterial';
import { RawTexture } from '@babylonjs/core/Materials/Textures/rawTexture';
import { Texture } from '@babylonjs/core/Materials/Textures/texture';
import type { Scene } from '@babylonjs/core/scene';

/**
 * Árvores e arbustos do editor, todos gerados no Meshy a partir das nossas referências (public/assets/meshy, ver
 * assets-src/meshy/plan.json). Se um tipo ganhar mais de um arquivo, a variação de cada árvore sai da posição, então
 * fica igual em todos os clientes e ao recarregar. Altura em metros com escala 1 (base em y = 0).
 */
interface NatureSpec {
  /** Arquivos em public/assets/<pasta>/ (ex.: `meshy/arvore-retorcida`). */
  files: string[];
  height: number;
  /** Raio da base em fração da altura (a árvore se assenta no ponto mais baixo do chão sob ela). */
  footprint?: number;
  /** Quanto enterrar, em fração da altura (base de pedras ou laje do modelo). */
  sink?: number;
  /** Folhas recoloridas: rosa (cerejeira), geladas (nevada) ou verdes (o pacote vem com folhas de outono). */
  tint?: 'pink' | 'snow' | 'green';
}

export const NATURE_MODELS: Record<string, NatureSpec> = {
  broadleaf: { files: ['meshy/arvore-retorcida'], height: 8, footprint: 0.12, sink: 0.01 },
  blossom: { files: ['meshy/cerejeira-bonsai'], height: 6.5, footprint: 0.3, sink: 0.07 },
  bush_leafy: { files: ['meshy/arbusto-redondo'], height: 2, footprint: 0.5, sink: 0.03 },
  arbusto_denso: { files: ['meshy/arbusto-denso'], height: 2, footprint: 0.5, sink: 0.03 },
  figo_da_india: { files: ['meshy/figo-da-india'], height: 2, footprint: 0.5, sink: 0.03 },
  sempre_verde: { files: ['meshy/sempre-verde'], height: 8, footprint: 0.12, sink: 0.01 },
  sentinela: { files: ['meshy/sentinela'], height: 6, footprint: 0.2, sink: 0.02 },
};

export function isNatureKind(kind: string): boolean {
  return kind in NATURE_MODELS;
}

/** Variação (índice em `files`) da árvore em (x, z): estável, sem depender de sorteio. */
export function natureVariant(kind: string, x: number, z: number): number {
  const n = NATURE_MODELS[kind]?.files.length ?? 1;
  const h = Math.sin(Math.round(x * 10) * 12.9898 + Math.round(z * 10) * 78.233) * 43758.5453;
  return Math.floor((h - Math.floor(h)) * n) % n;
}

const cache = new WeakMap<Scene, Map<string, Promise<Mesh[]>>>();

/** Malhas-molde (invisíveis, para instanciar) da variação `i` do tipo; carregadas uma vez por cena. */
export function loadNatureVariant(scene: Scene, kind: string, i: number): Promise<Mesh[]> {
  const spec = NATURE_MODELS[kind];
  let perScene = cache.get(scene);
  if (!perScene) cache.set(scene, (perScene = new Map()));
  const key = `${kind}:${i}`;
  let pending = perScene.get(key);
  if (!pending) {
    pending = loadFile(scene, spec.files[i % spec.files.length], spec.height, spec.tint);
    perScene.set(key, pending);
  }
  return pending;
}

async function loadFile(scene: Scene, file: string, height: number, tint?: 'pink' | 'snow' | 'green'): Promise<Mesh[]> {
  const result = await ImportMeshAsync(`/assets/${file}.glb`, scene);
  const root = result.meshes[0];
  // Altura do modelo a partir da base (a origem fica no pé do tronco): escala para a altura pedida.
  const { max } = root.getHierarchyBoundingVectors(true);
  root.scaling.scaleInPlace(height / Math.max(0.01, max.y));
  const meshes = result.meshes.filter((m): m is Mesh => m instanceof Mesh && m.getTotalVertices() > 0);
  const recolored = new Set<unknown>(); // material dividido por várias partes: recolore uma vez só
  for (const m of meshes) {
    // Assa a transformação (escala e a troca de mão do glTF) nos vértices: a instância herda só a do suporte.
    m.computeWorldMatrix(true);
    m.setParent(null);
    m.bakeCurrentTransformIntoVertices();
    m.isVisible = false;
    m.isPickable = false;
    const mat = m.material as PBRMaterial | null;
    if (mat) {
      mat.maxSimultaneousLights = 9;
      if (tint && /lea/i.test(mat.name) && mat.albedoTexture && !recolored.has(mat)) {
        recolored.add(mat);
        mat.albedoTexture = await recolor(scene, mat.albedoTexture, tint);
      }
    }
  }
  root.dispose(false, false);
  return meshes;
}

/** Recolore a textura das folhas mantendo o desenho e o recorte (alfa): rosa de cerejeira ou verde coberto de neve. */
async function recolor(scene: Scene, tex: BaseTexture, tint: 'pink' | 'snow' | 'green'): Promise<BaseTexture> {
  await new Promise<void>((resolve) => BaseTexture.WhenAllReady([tex], resolve));
  const { width, height } = tex.getSize();
  const pixels = (await tex.readPixels()) as Uint8Array | null;
  if (!pixels) return tex;
  const [dark, light] =
    tint === 'pink'
      ? [
          [0.62, 0.18, 0.36],
          [1, 0.72, 0.84],
        ]
      : tint === 'snow'
        ? [
            [0.62, 0.72, 0.78],
            [1, 1, 1],
          ]
        : [
            [0.16, 0.4, 0.08],
            [0.6, 0.9, 0.28],
          ];
  for (let p = 0; p < pixels.length; p += 4) {
    const l = Math.min(1, ((pixels[p] + pixels[p + 1] + pixels[p + 2]) / 765) * 1.6);
    for (let c = 0; c < 3; c++) pixels[p + c] = Math.round((dark[c] + (light[c] - dark[c]) * l) * 255);
  }
  const out = RawTexture.CreateRGBATexture(pixels, width, height, scene, true, false, Texture.TRILINEAR_SAMPLINGMODE);
  out.hasAlpha = true;
  out.name = `${tex.name}-${tint}`;
  tex.dispose();
  return out;
}

/** Raio (m) da base de uma árvore desse tipo na escala `scale` (0 para tipos sem modelo do Meshy). */
export function natureFootprint(kind: string, scale: number): number {
  const spec = NATURE_MODELS[kind];
  return spec?.footprint ? spec.footprint * spec.height * scale : 0;
}

/** Quanto (m) enterrar uma árvore desse tipo na escala `scale`. */
export function natureSink(kind: string, scale: number): number {
  const spec = NATURE_MODELS[kind];
  return spec?.sink ? spec.sink * spec.height * scale : 0;
}
