// Missões do jogo. O servidor conta o progresso (pela posição que ele mesmo simula e pelos eventos que ele mesmo
// decide: portal, coleta, abate); o cliente nunca diz "completei", só mostra o que o servidor manda.

import { biomeAt, type BiomeId } from './biomes.ts';
import { CAVE_MOUTH } from './cave.ts';
import { SUBTERRA, SUBTERRA_ORIGIN, SUBTERRA_TOP } from './subterra.ts';

/**
 * Lugar que conta para um objetivo. O servidor confere a posição de cada jogador (QUEST_PLACE_CHECK_MS) e marca o
 * progresso; a bússola do cliente aponta para o próximo lugar que falta.
 * - `spot`: chegar a um ponto da camada (raio no chão; `maxY` = só vale abaixo dessa altura, ex.: o fundo do abismo).
 * - `halls`: pisar em salões diferentes da Subterra (cada salão conta uma vez).
 * - `biomes`: pisar em biomas diferentes da Camada 1 (cada bioma conta uma vez).
 */
export type QuestPlace =
  | { kind: 'spot'; layer: number; x: number; z: number; radius: number; maxY?: number; minY?: number; name: string }
  | { kind: 'halls' }
  | { kind: 'biomes'; biomes: BiomeId[] };

export interface QuestObjectiveDef {
  key: string;
  label: string;
  target: number;
  /** Objetivo de lugar: o servidor marca ao ver o jogador lá. */
  place?: QuestPlace;
  /** Só conta depois de cumprir o objetivo com esta chave. */
  after?: string;
  /** Objetivo de portal: conta quando o servidor manda o jogador por um portal que leva a esta camada. */
  portal?: number;
}

export interface QuestDef {
  id: string;
  title: string;
  description: string;
  /** Pepitas pagas ao concluir. */
  reward: number;
  /** Experiência ganha ao concluir. */
  xp: number;
  objectives: QuestObjectiveDef[];
}

/** De quanto em quanto tempo (ms) o servidor confere se o jogador chegou a um lugar de missão. */
export const QUEST_PLACE_CHECK_MS = 500;
/** Parte do raio do salão que conta como "dentro" (a borda do salão varia com o ruído). */
const HALL_INSIDE = 0.8;
/** Quanto (m) abaixo do chão do Salão do Abismo conta como o fundo (o poço tem ~15 m). */
const ABYSS_BOTTOM_DEPTH = 10;

const hall = (nome: string) => SUBTERRA.saloes.find((h) => h.nome === nome);

/** Ponto de missão no centro de um salão da Subterra (raio = parte do salão). */
function hallSpot(nome: string, below?: number): QuestPlace {
  const h = hall(nome);
  if (!h) throw new Error(`Salão da Subterra sem nome conhecido: ${nome}`);
  return {
    kind: 'spot',
    layer: 1,
    x: h.x + SUBTERRA_ORIGIN.x,
    z: h.z + SUBTERRA_ORIGIN.z,
    radius: h.r * (below === undefined ? HALL_INSIDE : 1.2),
    maxY: below === undefined ? SUBTERRA_TOP : SUBTERRA_ORIGIN.y + h.chao - below,
    name: nome,
  };
}

/** Nome de cada bioma da Camada 1 como aparece para o jogador. */
export const BIOME_LABELS: Record<BiomeId, string> = {
  campos: 'Campos',
  floresta: 'Floresta',
  deserto: 'Deserto',
  neve: 'Neve',
  vulcao: 'Vulcão',
};

/** Fim da descida da caverna, onde ela encontra as galerias (caveDescentRoute). */
const DESCENT_END = { x: SUBTERRA_ORIGIN.x - 25.5, z: SUBTERRA_ORIGIN.z + 41.2 };

export const QUESTS: Record<string, QuestDef> = {
  desembarque: {
    id: 'desembarque',
    title: 'Desembarque',
    description:
      'Você chegou à Ilha Esmeralda. Dizem que numa caverna a leste há um caminho dos antigos para debaixo da terra. Ache a entrada.',
    reward: 50,
    xp: 60,
    objectives: [
      {
        key: 'caveMouth',
        label: 'Chegar à boca da caverna',
        target: 1,
        place: { kind: 'spot', layer: 1, x: CAVE_MOUTH.x, z: CAVE_MOUTH.z, radius: 12, name: 'Boca da caverna' },
      },
    ],
  },
  portal_antigo: {
    id: 'portal_antigo',
    title: 'A Descida',
    description:
      'No fundo da caverna, um túnel em espiral desce para o escuro. Quem o cavou, e por quê? Desça e descubra.',
    reward: 100,
    xp: 100,
    objectives: [
      {
        key: 'portal2',
        label: 'Descer a pé até a Subterra',
        target: 1,
        place: { kind: 'spot', layer: 1, ...DESCENT_END, radius: 8, maxY: SUBTERRA_TOP, name: 'Subterra' },
      },
    ],
  },
  ecos: {
    id: 'ecos',
    title: 'Ecos da Subterra',
    description: 'Debaixo da ilha há salões ligados por túneis. Explore a Subterra e conheça os salões.',
    reward: 150,
    xp: 150,
    objectives: [{ key: 'halls', label: 'Visitar salões da Subterra', target: 5, place: { kind: 'halls' } }],
  },
  coletor: {
    id: 'coletor',
    title: 'Coletor',
    description: 'Fragmentos de âmbar, esporos e pérolas brilham pelas grutas. Reúna o que encontrar.',
    reward: 200,
    xp: 120,
    objectives: [{ key: 'collect', label: 'Coletar itens brilhantes do mapa', target: 5 }],
  },
  coracao: {
    id: 'coracao',
    title: 'O Coração de Âmbar',
    description:
      'Quanto mais fundo, mais puro o âmbar. Encontre o salão onde os veios se juntam e traga fragmentos de lá.',
    reward: 250,
    xp: 200,
    objectives: [
      { key: 'heart', label: 'Chegar ao Coração de Âmbar', target: 1, place: hallSpot('Coração de Âmbar') },
      { key: 'collect_amber_shard', label: 'Coletar Fragmentos de Âmbar', target: 3 },
    ],
  },
  abismo: {
    id: 'abismo',
    title: 'O Fundo do Abismo',
    description:
      'Há um poço no Salão do Abismo, e uma passagem lá embaixo. A queda dói: desça, ache a saída e volte à luz.',
    reward: 300,
    xp: 250,
    objectives: [
      {
        key: 'abyss',
        label: 'Descer ao fundo do Abismo',
        target: 1,
        place: hallSpot('Salão do Abismo', ABYSS_BOTTOM_DEPTH),
      },
      {
        key: 'portal1',
        label: 'Voltar à superfície pela caverna',
        target: 1,
        after: 'abyss',
        place: {
          kind: 'spot',
          layer: 1,
          x: CAVE_MOUTH.x,
          z: CAVE_MOUTH.z,
          radius: 12,
          minY: SUBTERRA_TOP,
          name: 'Boca da caverna',
        },
      },
    ],
  },
  terras: {
    id: 'terras',
    title: 'As Terras da Ilha',
    description:
      'O âmbar mudou a ilha: há areia, gelo e fogo além dos campos. Pise nas terras diferentes da Ilha Esmeralda.',
    reward: 300,
    xp: 250,
    objectives: [
      {
        key: 'biomes',
        label: 'Pisar em terras diferentes (floresta, deserto, neve, vulcão)',
        target: 3,
        place: { kind: 'biomes', biomes: ['floresta', 'deserto', 'neve', 'vulcao'] },
      },
    ],
  },
  cacador: {
    id: 'cacador',
    title: 'Caçador',
    description: 'As criaturas estão cada vez mais ousadas. Mostre a elas quem manda na ilha.',
    reward: 250,
    xp: 200,
    objectives: [{ key: 'creatureKills', label: 'Derrotar criaturas', target: 5 }],
  },
  guardiao: {
    id: 'guardiao',
    title: 'Guardião do Âmbar',
    description: 'Fragmentos da estrela caída se espalham e atraem feras. Recolha o âmbar e proteja o caminho.',
    reward: 450,
    xp: 400,
    objectives: [
      { key: 'collect', label: 'Coletar itens brilhantes do mapa', target: 10 },
      { key: 'creatureKills', label: 'Derrotar criaturas', target: 10 },
    ],
  },
  duelista: {
    id: 'duelista',
    title: 'Duelista',
    description: 'Os viajantes do arquipélago medem forças. Prove o seu valor em combate.',
    reward: 500,
    xp: 500,
    objectives: [
      { key: 'playerKills', label: 'Derrotar outros jogadores', target: 3 },
      { key: 'rockHits', label: 'Acertar criaturas com pedras (botão direito)', target: 10 },
    ],
  },
  // Fora da sequência: o mapa de hoje não tem árvores para derrubar. O progresso salvo delas fica no banco.
  lenhador: {
    id: 'lenhador',
    title: 'Lenhador',
    description: 'A gruta está invadida de árvores. Abra caminho e afaste as criaturas.',
    reward: 150,
    xp: 100,
    objectives: [
      { key: 'trees', label: 'Derrubar árvores', target: 5 },
      { key: 'rockHits', label: 'Acertar criaturas com pedras (botão direito)', target: 3 },
    ],
  },
  madeireiro: {
    id: 'madeireiro',
    title: 'Mestre Madeireiro',
    description: 'A vila vai precisar de muita madeira para crescer. Abasteça o estoque.',
    reward: 300,
    xp: 250,
    objectives: [{ key: 'trees', label: 'Derrubar árvores', target: 15 }],
  },
};

/**
 * As missões vêm em sequência: ao concluir uma, a próxima começa. A ativa é a primeira da lista ainda não concluída
 * (então missão nova no meio da lista vale também para quem já passou dali).
 */
export const QUEST_ORDER = [
  'desembarque',
  'portal_antigo',
  'ecos',
  'coletor',
  'coracao',
  'abismo',
  'terras',
  'cacador',
  'guardiao',
  'duelista',
];

/** A primeira missão que todo jogador recebe. */
export const MAIN_QUEST = QUEST_ORDER[0];

/** Marca de progresso de um lugar que conta uma vez só (salão ou bioma visitado); fica no progresso salvo. */
const markKey = (kind: string, name: string) => `${kind}:${name}`;

/**
 * Lugares de missão em que o jogador está agora e que ainda não contaram: [objetivo, marca]. A marca vai para o
 * progresso salvo, para cada salão ou bioma contar uma vez. Função pura: servidor e testes usam a mesma.
 */
export function questPlaceHits(
  def: QuestDef,
  progress: Record<string, number>,
  layer: number,
  x: number,
  y: number,
  z: number,
): { key: string; mark: string }[] {
  const hits: { key: string; mark: string }[] = [];
  for (const o of def.objectives) {
    const place = o.place;
    if (!place || (progress[o.key] ?? 0) >= o.target) continue;
    if (o.after && !progress[o.after]) continue;
    if (place.kind === 'spot') {
      if (layer !== place.layer || progress[o.key]) continue;
      if (Math.hypot(x - place.x, z - place.z) > place.radius) continue;
      if (place.maxY !== undefined && y > place.maxY) continue;
      if (place.minY !== undefined && y < place.minY) continue;
      hits.push({ key: o.key, mark: markKey('spot', o.key) });
    } else if (place.kind === 'halls') {
      if (layer !== 1 || y > SUBTERRA_TOP) continue;
      const h = SUBTERRA.saloes.find(
        (s) => Math.hypot(x - SUBTERRA_ORIGIN.x - s.x, z - SUBTERRA_ORIGIN.z - s.z) <= s.r * HALL_INSIDE,
      );
      if (h && !progress[markKey('hall', h.nome)]) hits.push({ key: o.key, mark: markKey('hall', h.nome) });
    } else {
      if (layer !== 1 || y < SUBTERRA_TOP) continue;
      const b = biomeAt(x, z);
      if (place.biomes.includes(b) && !progress[markKey('biome', b)]) {
        hits.push({ key: o.key, mark: markKey('biome', b) });
      }
    }
  }
  return hits;
}

/** Índice do objetivo a que uma marca de progresso pertence (-1 se nenhum). */
export function questMarkObjective(def: QuestDef, mark: string): number {
  const [kind, name] = mark.split(':');
  return def.objectives.findIndex((o) =>
    kind === 'spot' ? o.key === name : o.place?.kind === (kind === 'hall' ? 'halls' : 'biomes'),
  );
}

/** Nome legível de uma marca de progresso ("hall:Fornalha" → "Fornalha"), para o aviso no HUD. */
export function questMarkLabel(def: QuestDef, mark: string): string {
  const [kind, name] = mark.split(':');
  if (kind === 'biome') return BIOME_LABELS[name as BiomeId] ?? name;
  if (kind === 'spot') {
    const place = def.objectives[questMarkObjective(def, mark)]?.place;
    return place?.kind === 'spot' ? place.name : name;
  }
  return name ?? mark;
}

/** Ponto de referência de cada bioma da Camada 1 (o miolo mais perto do nascimento), para a bússola. */
let biomeSpots: Partial<Record<BiomeId, { x: number; z: number }>> | undefined;
function biomeSpot(b: BiomeId): { x: number; z: number } | undefined {
  if (!biomeSpots) {
    biomeSpots = {};
    // Busca em espiral grossa (16 m) a partir do nascimento: o primeiro ponto do bioma cercado pelo mesmo bioma.
    for (let r = 16; r < 1200; r += 16) {
      const steps = Math.ceil((2 * Math.PI * r) / 16);
      for (let i = 0; i < steps; i++) {
        const a = (i / steps) * Math.PI * 2;
        const x = Math.sin(a) * r;
        const z = Math.cos(a) * r;
        const id = biomeAt(x, z);
        if (biomeSpots[id]) continue;
        if ([0, 1, 2, 3].every((k) => biomeAt(x + 24 * Math.sin(k * 1.57), z + 24 * Math.cos(k * 1.57)) === id)) {
          biomeSpots[id] = { x, z };
        }
      }
    }
  }
  return biomeSpots[b];
}

/**
 * Para onde a bússola aponta na missão: o lugar do primeiro objetivo que falta e fica nesta camada (o salão mais perto
 * ainda não visitado; o bioma mais perto que falta). `portalTo` acha o portal da camada que leva ao destino pedido.
 */
export function questMarker(
  def: QuestDef,
  progress: Record<string, number>,
  layer: number,
  x: number,
  z: number,
  portalTo: (targetLayer: number) => { x: number; z: number } | undefined,
  y = 0,
): { x: number; z: number; label: string } | null {
  const below = y < SUBTERRA_TOP;
  // De um lado para o outro passa-se pela caverna: a bússola aponta a entrada (de cima) ou o pé da descida (de baixo).
  const way = below
    ? { ...DESCENT_END, label: 'Subida para a ilha' }
    : { x: CAVE_MOUTH.x, z: CAVE_MOUTH.z, label: 'Caverna (descida para a Subterra)' };
  for (const o of def.objectives) {
    if ((progress[o.key] ?? 0) >= o.target) continue;
    if (o.portal !== undefined) {
      const p = portalTo(o.portal);
      if (p) return { ...p, label: o.label };
      // Portal para a Subterra fica na caverna da Camada 1; na própria Subterra não há marcador.
      continue;
    }
    const place = o.place;
    if (!place) continue;
    if (place.kind === 'spot') {
      const deep = place.maxY !== undefined && place.maxY <= SUBTERRA_TOP;
      if (place.layer === layer) return deep === below ? { x: place.x, z: place.z, label: place.name } : way;
      // Lugar na Subterra visto da superfície: aponta o portal que leva para lá.
      const p = portalTo(place.layer);
      if (p) return { ...p, label: `Portal (${place.name})` };
    } else if (place.kind === 'halls') {
      if (!below) return way;
      let best: { x: number; z: number; label: string } | null = null;
      let bestD = Infinity;
      for (const h of SUBTERRA.saloes) {
        if (progress[markKey('hall', h.nome)]) continue;
        const hx = h.x + SUBTERRA_ORIGIN.x;
        const hz = h.z + SUBTERRA_ORIGIN.z;
        const d = Math.hypot(hx - x, hz - z);
        if (d < bestD) {
          bestD = d;
          best = { x: hx, z: hz, label: h.nome };
        }
      }
      if (best) return best;
    } else {
      if (layer !== 1) {
        const p = portalTo(1);
        if (p) return { ...p, label: 'Portal para a superfície' };
        continue;
      }
      if (below) return way;
      let best: { x: number; z: number; label: string } | null = null;
      let bestD = Infinity;
      for (const b of place.biomes) {
        if (progress[markKey('biome', b)]) continue;
        const s = biomeSpot(b);
        if (!s) continue;
        const d = Math.hypot(s.x - x, s.z - z);
        if (d < bestD) {
          bestD = d;
          best = { ...s, label: BIOME_LABELS[b] };
        }
      }
      if (best) return best;
    }
  }
  return null;
}

/** Estado da missão enviado ao cliente. */
export interface QuestState {
  id: string;
  title: string;
  description: string;
  reward: number;
  xp: number;
  objectives: { label: string; current: number; target: number }[];
  done: boolean;
  /** Marcas de lugar já contadas (salões e biomas visitados), para a bússola não apontar de novo. */
  marks: string[];
  /** Última marca que acabou de contar, para o aviso no HUD ("Salão visitado: Fornalha"). */
  justMarked?: string;
}

export function buildQuestState(
  def: QuestDef,
  progress: Record<string, number>,
  done: boolean,
  justMarked?: string,
): QuestState {
  return {
    id: def.id,
    title: def.title,
    description: def.description,
    reward: def.reward,
    xp: def.xp,
    objectives: def.objectives.map((o) => ({
      label: o.label,
      current: Math.min(o.target, progress[o.key] ?? 0),
      target: o.target,
    })),
    done,
    marks: Object.keys(progress).filter((k) => k.includes(':')),
    justMarked,
  };
}

/** Progresso que o cliente consegue remontar a partir do estado (objetivos e marcas), para a bússola. */
export function questProgressOf(def: QuestDef, q: QuestState): Record<string, number> {
  const progress: Record<string, number> = {};
  def.objectives.forEach((o, i) => (progress[o.key] = q.objectives[i]?.current ?? 0));
  for (const m of q.marks) progress[m] = 1;
  return progress;
}
