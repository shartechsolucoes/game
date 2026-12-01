import '@babylonjs/core/Meshes/instancedMesh';
import { TransformNode } from '@babylonjs/core/Meshes/transformNode';
import type { Scene } from '@babylonjs/core/scene';
import {
  caveOffset,
  PROPS,
  createRng,
  groundHeight,
  type LevelLayout,
  propFootprint,
  propSink,
  settleHeight,
  SPRING_CAVE_HEIGHT,
  SPRING_CAVE_PROP,
  springCaveCenter,
} from '@ambar/shared';
import { refreshCeilingLights } from './CeilingLights.ts';
import type { CharacterTemplate } from './CharacterModel.ts';
import { loadCharacterTemplate } from './CharacterModel.ts';
import { createGrassPatch } from './Grass.ts';
import { createPieces, createTunnelModules } from './Pieces.ts';
import { createGeneratedRocks } from './Rocks.ts';

/** Marca um objeto do nível com o item que ele representa (o editor usa para removê-lo ao vivo). */
export function itemTag(item: string, x: number, z: number) {
  return { item, x, z };
}

/** Peças de caminho de pedra (modelo ~1,9 m de lado) colocadas no editor, apoiadas no chão. */
async function loadPaths(scene: Scene, layout: LevelLayout): Promise<void> {
  const template = await loadCharacterTemplate(scene, '/assets/camada1/models/path.glb');
  if (!template) return;
  (layout.paths ?? []).forEach((q, i) => {
    const holder = new TransformNode(`path${i}`, scene);
    holder.position.set(q.x, groundHeight(layout, q.x, q.z), q.z);
    holder.rotation.y = q.yaw;
    holder.scaling.setAll(q.scale);
    holder.metadata = itemTag('path', q.x, q.z);
    template.meshes.forEach((m, j) => {
      const inst = m.createInstance(`path${i}_${j}`);
      inst.parent = holder;
      inst.position.y = -0.15; // afunda a peça para a borda ficar rente ao chão
    });
  });
}

/** Escadas (modelo ~1,9 m de lado) colocadas no editor. A rampa que o jogador sobe vem da física (shared/movement.ts). */
async function loadSteps(scene: Scene, layout: LevelLayout): Promise<void> {
  const template = await loadCharacterTemplate(scene, '/assets/camada1/models/steps.glb');
  if (!template) return;
  (layout.steps ?? []).forEach((q, i) => {
    const holder = new TransformNode(`steps${i}`, scene);
    holder.position.set(q.x, groundHeight(layout, q.x, q.z), q.z);
    holder.rotation.y = q.yaw;
    holder.scaling.setAll(q.scale);
    holder.metadata = itemTag('steps', q.x, q.z);
    template.meshes.forEach((m, j) => {
      const inst = m.createInstance(`steps${i}_${j}`);
      inst.parent = holder;
      inst.position.y = -template.modelMinY; // base da escada no chão
    });
  });
}

/** Ilhas flutuantes (modelo ~1,9 m de lado) colocadas no editor, pairando a `y` metros do chão. */
async function loadIslands(scene: Scene, layout: LevelLayout): Promise<void> {
  const template = await loadCharacterTemplate(scene, '/assets/camada1/models/island.glb');
  if (!template) return;
  (layout.islands ?? []).forEach((q, i) => {
    const holder = new TransformNode(`island${i}`, scene);
    holder.position.set(q.x, groundHeight(layout, q.x, q.z) + caveOffset(layout, q.x, q.z, q.y), q.z);
    holder.rotation.y = q.yaw;
    holder.scaling.setAll(q.scale);
    holder.metadata = itemTag('island', q.x, q.z);
    template.meshes.forEach((m, j) => {
      const inst = m.createInstance(`island${i}_${j}`);
      inst.parent = holder;
    });
  });
}

/** Modelos de cenário prontos: cada tipo carrega uma vez, e os itens são instâncias dele. */
async function loadProps(scene: Scene, layout: LevelLayout): Promise<void> {
  const list = layout.props ?? [];
  for (const kind of new Set(list.map((q) => q.kind))) {
    const prop = PROPS[kind];
    if (!prop) continue;
    const template = await loadCharacterTemplate(scene, `/assets/${prop.dir ?? 'props'}/${prop.file}.glb`);
    if (!template) continue;
    list
      .filter((q) => q.kind === kind)
      .forEach((q, i) => {
        const holder = new TransformNode(`prop-${kind}${i}`, scene);
        // Assenta a base no relevo (ponto mais baixo sob ela), em vez de flutuar numa encosta.
        holder.position.set(
          q.x,
          settleHeight(layout, q.x, q.z, propFootprint(kind, q.scale)) -
            propSink(kind, q.scale) +
            caveOffset(layout, q.x, q.z, (q as { y?: number }).y),
          q.z,
        );
        holder.rotation.y = q.yaw;
        holder.scaling.setAll(q.scale * prop.baseScale);
        holder.metadata = itemTag('prop', q.x, q.z);
        template.meshes.forEach((m, j) => {
          m.createInstance(`prop-${kind}${i}_${j}`).parent = holder;
        });
      });
  }
}

/** Quanto (m) a caverna da nascente afunda abaixo do chão da boca: a laje do modelo some no terreno. */
const SPRING_CAVE_SINK = 0.15;
/** Modelo da caverna, carregado uma vez por cena (as cavernas são instâncias dele). */
const springCaveTemplates = new WeakMap<Scene, Promise<CharacterTemplate | null>>();
let springCaveRun = 0;

/**
 * Cavernas do riacho nas nascentes da Camada 1 (lista em layout.springCaves, ver shared/props.ts). Refaz todas a cada
 * mudança: a boca (o +Z do modelo) fica sobre o ponto da água, virada para `yaw`, e a base no chão da boca.
 */
export async function refreshSpringCaves(scene: Scene, layout: LevelLayout): Promise<void> {
  const run = ++springCaveRun;
  const prop = PROPS[SPRING_CAVE_PROP];
  const caves = layout.springCaves ?? [];
  let template: CharacterTemplate | null = null;
  if (prop && caves.length) {
    let pending = springCaveTemplates.get(scene);
    if (!pending) {
      pending = loadCharacterTemplate(scene, `/assets/${prop.dir ?? 'props'}/${prop.file}.glb`);
      springCaveTemplates.set(scene, pending);
    }
    template = await pending;
  }
  if (run !== springCaveRun) return; // outra mudança chegou durante a carga: ela desenha
  for (const n of scene.transformNodes.filter((t) => t.name.startsWith('caverna-nascente'))) n.dispose();
  if (!template) return;
  caves.forEach((c, i) => {
    const { x, z } = springCaveCenter(c);
    const holder = new TransformNode(`caverna-nascente${i}`, scene);
    holder.position.set(x, groundHeight(layout, c.x, c.z) - SPRING_CAVE_SINK, z);
    holder.rotation.y = c.yaw;
    holder.scaling.setAll(SPRING_CAVE_HEIGHT);
    template.meshes.forEach((m, j) => {
      m.createInstance(`caverna-nascente${i}_${j}`).parent = holder;
    });
  });
}

/** Desenha o que o editor colocou e não é colisão: manchas de grama, caminhos e ilhas flutuantes. Vale para qualquer camada. */
export function createEditedProps(
  scene: Scene,
  layout: LevelLayout,
  ceilingAt: (x: number, z: number) => number,
): void {
  refreshCeilingLights(scene, layout, ceilingAt);
  for (const g of layout.grass ?? [])
    createGrassPatch(scene, layout, g.x, g.z, g.scale).metadata = itemTag('grass', g.x, g.z);
  createGeneratedRocks(scene, layout, createRng(13));
  if (layout.props?.length) void loadProps(scene, layout);
  if (layout.springCaves?.length) void refreshSpringCaves(scene, layout);
  if (layout.paths?.length) void loadPaths(scene, layout);
  if (layout.islands?.length) void loadIslands(scene, layout);
  if (layout.steps?.length) void loadSteps(scene, layout);
  createTunnelModules(scene, layout, (x, z) => itemTag('tunnel', x, z));
  createPieces(scene, layout, (kind, x, z, y) => ({ ...itemTag('piece', x, z), kind, y }));
}
