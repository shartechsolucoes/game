// Missões do jogo. O servidor conta o progresso; o cliente só mostra.

export interface QuestObjectiveDef {
  key: string;
  label: string;
  target: number;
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

export const QUESTS: Record<string, QuestDef> = {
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
  coletor: {
    id: 'coletor',
    title: 'Coletor',
    description: 'Fragmentos, esporos e ossos brilham pelo mapa. Reúna o que encontrar.',
    reward: 200,
    xp: 120,
    objectives: [{ key: 'collect', label: 'Coletar itens brilhantes do mapa', target: 5 }],
  },
  cacador: {
    id: 'cacador',
    title: 'Caçador',
    description: 'As criaturas estão cada vez mais ousadas. Mostre a elas quem manda na ilha.',
    reward: 250,
    xp: 200,
    objectives: [{ key: 'creatureKills', label: 'Derrotar criaturas', target: 5 }],
  },
  explorador: {
    id: 'explorador',
    title: 'Explorador dos Céus',
    description: 'Os portais levam a outras terras do arquipélago. Atravesse-os e veja com os próprios olhos.',
    reward: 300,
    xp: 250,
    objectives: [
      { key: 'visit2', label: 'Chegar às Ilhas Suspensas', target: 1 },
      { key: 'visit3', label: 'Chegar ao Cânion Carmesim', target: 1 },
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
};

/** As missões vêm em sequência: ao concluir uma, a próxima começa. */
export const QUEST_ORDER = ['lenhador', 'coletor', 'cacador', 'explorador', 'madeireiro', 'guardiao', 'duelista'];

/** A primeira missão que todo jogador recebe. */
export const MAIN_QUEST = QUEST_ORDER[0];

/** Estado da missão enviado ao cliente. */
export interface QuestState {
  id: string;
  title: string;
  description: string;
  reward: number;
  xp: number;
  objectives: { label: string; current: number; target: number }[];
  done: boolean;
}

export function buildQuestState(def: QuestDef, progress: Record<string, number>, done: boolean): QuestState {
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
  };
}
