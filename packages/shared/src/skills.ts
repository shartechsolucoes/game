// Habilidades que sobem com pontos: 1 ponto por nível do jogador (a partir do nível 2), gasto numa magia.
import { levelForXp } from './progression.ts';
import type { SpellId } from './spells.ts';

export const SKILL_IDS: readonly SpellId[] = ['spark', 'fireball', 'lightning', 'nova'];
/** Nível máximo de cada habilidade. */
export const SKILL_MAX_LEVEL = 5;
/** Dano a mais por nível da habilidade (10% por nível: nível 5 = +50%). */
export const SKILL_DAMAGE_PER_LEVEL = 0.1;

export type SkillLevels = Record<SpellId, number>;

/** Estado enviado ao jogador: pontos ainda livres e o nível de cada magia. */
export interface SkillsState {
  points: number;
  levels: SkillLevels;
}

export function emptySkillLevels(): SkillLevels {
  return { spark: 0, fireball: 0, lightning: 0, nova: 0 };
}

/** Pontos ainda não gastos: 1 por nível do jogador acima do primeiro. */
export function skillPoints(xp: number, levels: SkillLevels): number {
  const spent = SKILL_IDS.reduce((sum, id) => sum + levels[id], 0);
  return Math.max(0, levelForXp(xp) - 1 - spent);
}

/** Multiplicador de dano de uma magia no nível dado. */
export function skillDamageMult(level: number): number {
  return 1 + SKILL_DAMAGE_PER_LEVEL * Math.min(SKILL_MAX_LEVEL, Math.max(0, level));
}

/** Pedido do cliente para subir uma habilidade (null se inválido). */
export function parseSkillUpgrade(raw: unknown): SpellId | null {
  const spell = (raw as { spell?: unknown } | null)?.spell;
  return SKILL_IDS.find((id) => id === spell) ?? null;
}
