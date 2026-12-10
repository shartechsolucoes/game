// Magias do personagem: qualquer classe pode conjurá-las, em teclas próprias (Q, R, Z, X).
// Ficam separadas das habilidades 1-2-3 da classe. Cliente e servidor leem os mesmos valores;
// só o servidor decide o dano e a recarga.

export type SpellId = 'spark' | 'fireball' | 'lightning' | 'nova';

/** Ação única do personagem tocada ao conjurar (nomes de `OneShot` no cliente). */
export type SpellAnimation = 'zap' | 'cast' | 'buff';

export interface SpellDef {
  id: SpellId;
  /** Posição na barra de magias (1 a 4). */
  slot: 1 | 2 | 3 | 4;
  /** Código da tecla (KeyboardEvent.code) que conjura a magia. */
  keyCode: string;
  name: string;
  energyCost: number;
  cooldownMs: number;
  /** Dano por acerto; em área, dano no centro da explosão ou do pulso. */
  damage: number;
  /** Alcance (m). Tiros param no primeiro alvo até aqui; a Bola de Fogo explode no primeiro corpo ou obstáculo, ou no fim do alcance. */
  range: number;
  /** Raio de área (m); 0 para magia de alvo único. */
  radius: number;
  /** Tempo (ms) em que a criatura atingida fica congelada (sem andar nem atacar); 0 se não congela. */
  freezeMs: number;
  /** Distância (m) que a magia empurra os inimigos na área, para longe do conjurador; 0 se não empurra. */
  knockback: number;
  /** Tempo de voo (ms) até o impacto; na Bola de Fogo, até o fim do alcance (ver `spellFlightMs`). */
  flightMs: number;
  /** Cor do brilho do efeito visual. */
  color: string;
  anim: SpellAnimation;
}

export const SPELLS: SpellDef[] = [
  {
    id: 'spark',
    slot: 1,
    keyCode: 'KeyQ',
    name: 'Faísca Arcana',
    energyCost: 25,
    cooldownMs: 1200,
    damage: 30,
    range: 40,
    radius: 0,
    freezeMs: 0,
    knockback: 0,
    flightMs: 120,
    color: '#8fd3ff',
    anim: 'zap',
  },
  {
    id: 'fireball',
    slot: 2,
    keyCode: 'KeyR',
    name: 'Bola de Fogo',
    energyCost: 90,
    cooldownMs: 4000,
    damage: 120,
    range: 22,
    radius: 3.5,
    freezeMs: 0,
    knockback: 0,
    flightMs: 550,
    color: '#ff7a2e',
    anim: 'cast',
  },
  {
    id: 'lightning',
    slot: 3,
    keyCode: 'KeyZ',
    name: 'Trovão',
    energyCost: 150,
    cooldownMs: 7000,
    damage: 200,
    range: 55,
    radius: 0,
    freezeMs: 3000,
    knockback: 0,
    flightMs: 0,
    color: '#fff27a',
    anim: 'cast',
  },
  {
    id: 'nova',
    slot: 4,
    keyCode: 'KeyX',
    name: 'Nova Arcana',
    energyCost: 60,
    cooldownMs: 3000,
    damage: 35,
    range: 0,
    radius: 6,
    freezeMs: 0,
    knockback: 5,
    flightMs: 0,
    color: '#c77dff',
    anim: 'buff',
  },
];

/**
 * Tempo de voo (ms) até um ponto a `dist` m. A Bola de Fogo voa sempre na mesma velocidade, então alvo perto é atingido
 * antes. O servidor (dano) e o cliente (desenho) usam a mesma conta.
 */
export function spellFlightMs(def: SpellDef, dist: number): number {
  return def.id === 'fireball' ? def.flightMs * Math.min(1, dist / def.range) : def.flightMs;
}

export function spellById(id: SpellId): SpellDef {
  const def = SPELLS.find((s) => s.id === id);
  if (!def) throw new Error(`magia desconhecida: ${id}`);
  return def;
}
