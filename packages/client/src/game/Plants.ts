import '@babylonjs/core/Meshes/thinInstanceMesh';
import { Matrix, Quaternion, Vector3 } from '@babylonjs/core/Maths/math.vector';
import type { Mesh } from '@babylonjs/core/Meshes/mesh';
import type { Scene } from '@babylonjs/core/scene';
import { createRng, groundHeight, waterFlow, type LevelLayout } from '@ambar/shared';
import { NATURE_MODELS, loadNatureVariant } from './NatureModels.ts';

/** Prefixo dos nomes das malhas das plantas (o editor as descarta para refazer depois de mudar o relevo). */
const PLANT_PREFIX = 'plants2-';

/** Distância (m) entre os pontos sorteados para plantas: cada um vira planta com chance PLANT_CHANCE. */
const PLANT_SPACING = 2.4;
/** Poucos: cada arbusto do Meshy tem ~13 mil triângulos (o modelo não aceita redução por causa das costuras de UV). */
const PLANT_CHANCE = 0.03;

/** O que nasce em cada ponto: tipo do pacote de natureza, chance relativa e faixa de escala (altura base no tipo). */
const PLANT_MIX: { kind: string; weight: number; scale: [number, number] }[] = [
  { kind: 'bush_leafy', weight: 1, scale: [0.35, 0.65] }, // arbusto do Meshy (2 m na escala 1)
];

/** Refeitas a cada chamada: uma geração antiga que termina de carregar depois não cria plantas. */
const generation = new WeakMap<Scene, number>();

/** Remove as plantas das ilhas (sem tocar nos materiais, que são dos modelos compartilhados com o editor). */
export function disposeIslandPlants(scene: Scene) {
  generation.set(scene, (generation.get(scene) ?? 0) + 1);
  for (const m of scene.meshes.filter((m) => m.name.startsWith(PLANT_PREFIX))) m.dispose(false, false);
}

/**
 * Arbustos do Meshy (ver NatureModels.ts) espalhados pela grama
 * das ilhas: só visual, sem colisão. O sorteio depende só do relevo, então fica igual em todos os clientes e ao
 * recarregar. Fogem da água, de encostas, dos portais, das árvores, dos túneis e das peças do editor. Cada modelo é
 * desenhado de uma vez (thin instances).
 */
export async function createIslandPlants(scene: Scene, layout: LevelLayout): Promise<void> {
  const hm = layout.heightmap;
  if (!hm?.surface) return;
  const gen = (generation.get(scene) ?? 0) + 1;
  generation.set(scene, gen);
  const { cols, rows, cell, minX, minZ, surface } = hm;
  const flow = waterFlow(layout);
  const rng = createRng(77);
  const near = (list: { x: number; z: number }[] | undefined, x: number, z: number, r: number) =>
    !!list?.some((p) => Math.hypot(p.x - x, p.z - z) < r);
  const totalWeight = PLANT_MIX.reduce((n, p) => n + p.weight, 0);
  const pick = () => {
    let r = rng() * totalWeight;
    for (const p of PLANT_MIX) if ((r -= p.weight) < 0) return p;
    return PLANT_MIX[0];
  };
  const groups = new Map<string, number[]>(); // "tipo:variação" -> matrizes
  const m = new Matrix();
  const place = (x: number, z: number, kind: string, scale: number) => {
    const i = Math.round((x - minX) / cell);
    const j = Math.round((z - minZ) / cell);
    if (i < 1 || j < 1 || i >= cols - 1 || j >= rows - 1) return;
    const k = j * cols + i;
    if (surface[k] !== 'g' || flow?.kind[k]) return;
    // Vizinhos também de grama: nada de planta pendurada na beira do vazio ou dentro do rio.
    for (const q of [k - 1, k + 1, k - cols, k + cols]) if (surface[q] !== 'g' || flow?.kind[q]) return;
    const y = groundHeight(layout, x, z);
    const d = 0.5;
    const slope = Math.hypot(
      groundHeight(layout, x + d, z) - groundHeight(layout, x - d, z),
      groundHeight(layout, x, z + d) - groundHeight(layout, x, z - d),
    );
    if (slope / (2 * d) > 0.6) return;
    if (Math.hypot(x, z) < 4) return; // ponto de nascimento
    if (near(layout.portals, x, z, 4) || near(layout.trees, x, z, 1.4) || near(layout.tunnels, x, z, 6)) return;
    if (near(layout.pieces, x, z, 2) || near(layout.steps, x, z, 2) || near(layout.paths, x, z, 1.5)) return;
    Matrix.ComposeToRef(
      new Vector3(scale, scale * (0.9 + rng() * 0.25), scale),
      Quaternion.RotationYawPitchRoll(rng() * Math.PI * 2, 0, 0),
      new Vector3(x, y - 0.03, z),
      m,
    );
    const variant = Math.floor(rng() * NATURE_MODELS[kind].files.length);
    const key = `${kind}:${variant}`;
    let list = groups.get(key);
    if (!list) groups.set(key, (list = []));
    list.push(...m.toArray());
  };
  for (let z = minZ + PLANT_SPACING / 2; z < minZ + rows * cell; z += PLANT_SPACING) {
    for (let x = minX + PLANT_SPACING / 2; x < minX + cols * cell; x += PLANT_SPACING) {
      if (rng() > PLANT_CHANCE) continue;
      const px = x + (rng() - 0.5) * PLANT_SPACING;
      const pz = z + (rng() - 0.5) * PLANT_SPACING;
      const spec = pick();
      const size = () => spec.scale[0] + rng() * (spec.scale[1] - spec.scale[0]);
      place(px, pz, spec.kind, size());
      // Às vezes uma ou duas mudas menores do mesmo tipo em volta: as plantas aparecem em touceiras.
      const sprouts = 0; // sem mudas em volta: o arbusto do Meshy já é cheio
      for (let s = 0; s < sprouts; s++) {
        const a = rng() * Math.PI * 2;
        const r = 0.7 + rng() * 0.5;
        place(px + Math.cos(a) * r, pz + Math.sin(a) * r, spec.kind, size() * 0.7);
      }
    }
  }
  for (const [key, matrices] of groups) {
    const [kind, variant] = key.split(':');
    let sources: Mesh[];
    try {
      sources = await loadNatureVariant(scene, kind, Number(variant));
    } catch (err) {
      console.warn(`Modelo de planta ${kind} indisponível`, err);
      continue;
    }
    if (generation.get(scene) !== gen) return; // o relevo mudou enquanto carregava: a chamada nova cuida disso
    for (const source of sources) {
      // Cópia própria do molde: as thin instances ficam na geometria, e o molde também serve às árvores do editor.
      const mesh = source.clone(`${PLANT_PREFIX}${key}-${source.name}`)!;
      mesh.makeGeometryUnique();
      mesh.isVisible = true;
      mesh.thinInstanceSetBuffer('matrix', new Float32Array(matrices), 16, true);
      mesh.alwaysSelectAsActiveMesh = true;
      mesh.freezeWorldMatrix();
    }
  }
}
