// Definições de classe: Vanguarda, Rastreador, Geomante, Xamã e Domador.
// Cliente e servidor leem os mesmos valores; só o servidor decide o resultado do combate.
// As magias (Q, R, Z, X) ficam em spells.ts e valem para todas as classes.

export type PlayerClass = 'vanguard' | 'tracker' | 'geomancer' | 'shaman' | 'tamer';

export const PLAYER_CLASSES: PlayerClass[] = ['vanguard', 'tracker', 'geomancer', 'shaman', 'tamer'];

export interface WeaponDef {
  kind: 'melee' | 'hitscan';
  range: number;
  damage: number;
  /** Tempo entre golpes (ms). 0: ataque sem recarga. */
  cooldownMs: number;
  /** Ângulo total do arco frontal, em graus (só corpo a corpo). */
  arcDeg: number;
}

/** Machado: golpe corpo a corpo igual para todas as classes; é a única ferramenta que derruba árvores. */
export const AXE_WEAPON: WeaponDef = { kind: 'melee', range: 2.6, damage: 120, cooldownMs: 0, arcDeg: 90 };
/** Arco de pedra (comprado no mercador pelo Rastreador): substitui o arco padrão enquanto o jogador o tiver. */
export const BOW_WEAPON: WeaponDef = { kind: 'hitscan', range: 55, damage: 120, cooldownMs: 0, arcDeg: 0 };

export interface ClassDef {
  id: PlayerClass;
  name: string;
  maxHp: number;
  maxEnergy: number;
  weapon: WeaponDef;
}

export const CLASS_DEFS: Record<PlayerClass, ClassDef> = {
  vanguard: {
    id: 'vanguard',
    name: 'Vanguarda',
    maxHp: 1300,
    maxEnergy: 500,
    weapon: { kind: 'melee', range: 2.6, damage: 160, cooldownMs: 0, arcDeg: 90 },
  },
  tracker: {
    id: 'tracker',
    name: 'Rastreador',
    maxHp: 800,
    maxEnergy: 850,
    weapon: { kind: 'hitscan', range: 55, damage: 90, cooldownMs: 0, arcDeg: 0 },
  },
  geomancer: {
    id: 'geomancer',
    name: 'Geomante',
    maxHp: 900,
    maxEnergy: 800,
    weapon: { kind: 'hitscan', range: 40, damage: 75, cooldownMs: 0, arcDeg: 0 },
  },
  shaman: {
    id: 'shaman',
    name: 'Xamã',
    maxHp: 900,
    maxEnergy: 900,
    weapon: { kind: 'hitscan', range: 35, damage: 60, cooldownMs: 0, arcDeg: 0 },
  },
  tamer: {
    id: 'tamer',
    name: 'Domador',
    maxHp: 1100,
    maxEnergy: 650,
    weapon: { kind: 'melee', range: 2.4, damage: 130, cooldownMs: 0, arcDeg: 100 },
  },
};

export function isPlayerClass(v: unknown): v is PlayerClass {
  return typeof v === 'string' && (PLAYER_CLASSES as string[]).includes(v);
}
