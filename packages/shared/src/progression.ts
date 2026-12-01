// Experiência (XP) e nível do jogador. O servidor dá a XP e guarda o total; o cliente só mostra.

/** XP de cada ação. As missões dão a XP própria delas (QuestDef.xp). */
export const XP_REWARDS = {
  /** Derrubar uma árvore. */
  tree: 10,
  /** Pegar um coletável do mapa. */
  pickup: 15,
  /** Acertar uma criatura com pedra. */
  rockHit: 3,
  /** Derrotar uma criatura. */
  creature: 40,
  /** Derrotar outro jogador. */
  player: 60,
  /** Primeira vez numa camada nova (por missão de exploração ou portal). */
  explore: 50,
} as const;

export type XpReason = keyof typeof XP_REWARDS | 'quest';

/** Nível máximo. */
export const MAX_LEVEL = 30;

/** XP total para chegar ao nível `level` (nível 1 = 0). Cada nível pede um pouco mais que o anterior. */
export function xpForLevel(level: number): number {
  const n = Math.max(1, Math.min(MAX_LEVEL, Math.floor(level))) - 1;
  return Math.round(100 * n + 25 * n * n);
}

/** Nível correspondente a um total de XP. */
export function levelForXp(xp: number): number {
  let level = 1;
  while (level < MAX_LEVEL && xp >= xpForLevel(level + 1)) level++;
  return level;
}

/** Estado de XP enviado ao cliente: total, nível, quanto já tem e quanto falta dentro do nível. */
export interface XpState {
  xp: number;
  level: number;
  /** XP acumulada dentro do nível atual. */
  into: number;
  /** XP que o nível atual pede (0 no nível máximo). */
  span: number;
  /** Quanto acabou de ganhar e por quê (ausente no envio inicial). */
  gained?: number;
  reason?: XpReason;
}

export function buildXpState(xp: number, gained?: number, reason?: XpReason): XpState {
  const level = levelForXp(xp);
  const base = xpForLevel(level);
  const span = level >= MAX_LEVEL ? 0 : xpForLevel(level + 1) - base;
  return { xp, level, into: xp - base, span, gained, reason };
}
