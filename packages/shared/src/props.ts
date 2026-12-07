import {
  SPRING_CAVE_HEIGHT,
  SPRING_CAVE_OUTLET,
  SPRING_RADIUS,
  TREE_ROOT_HEIGHT,
  TREE_ROOT_MIN_HEIGHT,
} from './constants.ts';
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
  {
    label: string;
    file: string;
    baseScale: number;
    dir?: string;
    footprint?: number;
    solid?: boolean;
    sink?: number;
    /**
     * Árvores: centro (no modelo, antes do giro) e raio da base (tronco, raízes e galhos abaixo da cabeça), em fração da
     * altura, medidos por scripts/preparar-meshy.mjs. Só ela colide; a copa passa por cima do jogador.
     */
    trunk?: { x: number; z: number; r: number; raiz?: number };
    /** Tem versão leve (`<file>.longe.glb`) para ser vista de longe (LOD do cliente). */
    far?: boolean;
  }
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

/** Colisões dos objetos de cenário sólidos: um círculo do tamanho da base (ou do tronco, nas árvores) e a altura do objeto. */
export function propColliders(
  props: { x: number; z: number; kind?: string; scale?: number; yaw?: number }[],
): { x: number; z: number; radius: number; height: number }[] {
  return props.flatMap((q) => {
    const p = PROPS[q.kind ?? ''];
    if (!p?.footprint || p.solid === false) return [];
    const size = p.baseScale * (q.scale ?? 1);
    const t = p.trunk;
    // Um pouco menor que a base: a colisão fica no corpo do objeto, não na beirada do chão dele.
    if (!t) return [{ x: q.x, z: q.z, radius: p.footprint * 0.75 * size, height: size }];
    // Centro do tronco girado como o modelo (rotation.y do Babylon).
    const yaw = q.yaw ?? 0;
    const c = Math.cos(yaw);
    const s = Math.sin(yaw);
    const x = q.x + (t.x * c + t.z * s) * size;
    const z = q.z + (-t.x * s + t.z * c) * size;
    // Tronco até o alto; raízes num círculo mais largo e baixo (TREE_ROOT_HEIGHT), que barra os pés e não a cabeça.
    const trunk = { x, z, radius: t.r * size, height: size };
    const roots = (t.raiz ?? 0) * size;
    // A base cresce com a árvore: numa árvore aumentada no editor, a terra e as folhas do pé ficam mais altas.
    const rootsHeight = Math.max(TREE_ROOT_MIN_HEIGHT, TREE_ROOT_HEIGHT * (q.scale ?? 1));
    return roots > trunk.radius * 1.1 ? [trunk, { x, z, radius: roots, height: rootsHeight }] : [trunk];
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
    trunk: m.base,
    far: m.longe,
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

/** Caverna 3D das nascentes desligada (pedido do usuário). */
const SPRING_CAVE_OFF: boolean = true;

/**
 * Nascentes da Camada 1 que ganham a caverna: as gravadas com giro (as antigas, sem `yaw`, seguem só água). Nascentes
 * mais perto que a altura da caverna dividem a mesma (várias pinceladas no mesmo lugar não empilham cavernas).
 */
export function springCaves(
  paint?: { x: number; z: number; radius: number; kind: string; yaw?: number }[],
): SpringCave[] {
  // O usuário pediu a nascente sem o modelo 3D: só água, sem caverna nem colisão. Para voltar, tire esta linha.
  if (SPRING_CAVE_OFF || !PROPS[SPRING_CAVE_PROP]) return [];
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
