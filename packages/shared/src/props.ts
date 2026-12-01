import { SPRING_CAVE_HEIGHT, SPRING_CAVE_OUTLET, SPRING_RADIUS } from './constants.ts';
import { MESHY_CATALOG } from './meshy-catalog.ts';

/**
 * Catálogo dos modelos de cenário prontos (só visuais, sem colisão). Origem e licença em assets-licenses.json.
 * `baseScale` leva o modelo original ao tamanho certo no jogo; o tamanho escolhido no editor multiplica sobre ele.
 */
/** `dir` é a pasta em public/assets (padrão `props`); os modelos gerados no Meshy ficam em `meshy`, com 1 m de altura. */
/**
 * `footprint`: raio da base em fração da altura (o objeto se assenta no ponto mais baixo do chão sob essa base, e a
 * colisão usa um círculo desse tamanho). `solid: false` = dá para atravessar (arco, portal de enfeite). `sink`: quanto
 * enterrar, em fração da altura (modelos que vêm com uma laje de chão embaixo, como o pilar de musgo).
 */
/** Catálogo de cenário: começa vazio. Os modelos entram pelo visualizador (scripts/preparar-meshy.mjs). */
export const PROPS: Record<
  string,
  { label: string; file: string; baseScale: number; dir?: string; footprint?: number; solid?: boolean; sink?: number }
> = {};

/** Raio (m) da base de um objeto de cenário na escala `scale` (0 se o catálogo não diz). */
export function propFootprint(kind: string, scale: number): number {
  const p = PROPS[kind];
  return p?.footprint ? p.footprint * p.baseScale * scale : 0;
}

/** Quanto (m) enterrar um objeto de cenário na escala `scale` (laje de chão embaixo do modelo). */
export function propSink(kind: string, scale: number): number {
  const p = PROPS[kind];
  return p?.sink ? p.sink * p.baseScale * scale : 0;
}

/** Colisões dos objetos de cenário sólidos: um círculo do tamanho da base e a altura do objeto. */
export function propColliders(
  props: { x: number; z: number; kind?: string; scale?: number }[],
): { x: number; z: number; radius: number; height: number }[] {
  return props.flatMap((q) => {
    const p = PROPS[q.kind ?? ''];
    if (!p?.footprint || p.solid === false) return [];
    const scale = q.scale ?? 1;
    // Um pouco menor que a base: a colisão fica no corpo do objeto, não na beirada do chão dele.
    return [{ x: q.x, z: q.z, radius: p.footprint * p.baseScale * scale * 0.75, height: p.baseScale * scale }];
  });
}

/** Modelos preparados no visualizador (scripts/preparar-meshy.mjs): entram como cenário, com a altura escolhida. */
for (const m of MESHY_CATALOG) {
  if (m.aba === 'creatures' || m.aba === 'collectibles') continue;
  PROPS[`g-${m.slug}`] = {
    label: m.label,
    file: m.slug,
    baseScale: m.altura,
    dir: 'meshy/gerados',
    footprint: m.solido ? 0.4 : undefined,
    solid: m.solido,
  };
}

export const PROP_KINDS = Object.keys(PROPS);

/**
 * Modelo da caverna do riacho desenhada nas nascentes (marcado no visualizador). Se for desmarcado, a nascente volta a
 * ser só a água.
 */
export const SPRING_CAVE_PROP = 'g-modularrivercavesourc';

/** Nascente com caverna: o ponto da água e para onde a boca olha (o +Z local do modelo, por onde o riacho sai). */
export interface SpringCave {
  x: number;
  z: number;
  yaw: number;
}

/**
 * Nascentes da Camada 1 que ganham a caverna: as gravadas com giro (as antigas, sem `yaw`, seguem só água). Nascentes
 * mais perto que a altura da caverna dividem a mesma (várias pinceladas no mesmo lugar não empilham cavernas).
 */
export function springCaves(
  paint?: { x: number; z: number; radius: number; kind: string; yaw?: number }[],
): SpringCave[] {
  if (!PROPS[SPRING_CAVE_PROP]) return [];
  const out: SpringCave[] = [];
  for (const p of paint ?? []) {
    if (p.kind !== 'w' || p.radius > SPRING_RADIUS || typeof p.yaw !== 'number') continue;
    if (out.some((c) => Math.hypot(c.x - p.x, c.z - p.z) < SPRING_CAVE_HEIGHT)) continue;
    out.push({ x: p.x, z: p.z, yaw: p.yaw });
  }
  return out;
}

/** Ponto a `back` (fração da altura da caverna) atrás da boca, no eixo da caverna. */
function behindSpring(c: SpringCave, back: number): { x: number; z: number } {
  const d = SPRING_CAVE_HEIGHT * back;
  return { x: c.x - Math.sin(c.yaw) * d, z: c.z - Math.cos(c.yaw) * d };
}

/** Centro do modelo da caverna: atrás da nascente, com a boca do riacho sobre o ponto da água. */
export function springCaveCenter(c: SpringCave): { x: number; z: number } {
  return behindSpring(c, SPRING_CAVE_OUTLET);
}

/** Colisão da caverna: um círculo na rocha alta do fundo; o riacho da frente fica livre. */
export function springCaveColliders(caves: SpringCave[]): { x: number; z: number; radius: number; height: number }[] {
  return caves.map((c) => ({
    ...behindSpring(c, SPRING_CAVE_OUTLET + 0.3),
    radius: SPRING_CAVE_HEIGHT * 0.35,
    height: SPRING_CAVE_HEIGHT,
  }));
}
