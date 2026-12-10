import { schema, t, type SchemaType } from '@colyseus/schema';
import { PLAYER_MAX_ENERGY, PLAYER_MAX_HP } from '@ambar/shared';

export const PlayerState = schema(
  {
    name: t.string().default(''),
    playerClass: t.string().default('tracker'),
    x: t.float64().default(0),
    y: t.float64().default(0),
    z: t.float64().default(0),
    vy: t.float64().default(0),
    grounded: t.boolean().default(true),
    /** Agachado (corpo e olhos mais baixos). */
    crouching: t.boolean().default(false),
    yaw: t.float32().default(0),
    pitch: t.float32().default(0),
    hp: t.uint16().default(PLAYER_MAX_HP),
    maxHp: t.uint16().default(PLAYER_MAX_HP),
    energy: t.uint16().default(PLAYER_MAX_ENERGY),
    maxEnergy: t.uint16().default(PLAYER_MAX_ENERGY),
    /** Nível do jogador (a XP em si vai só para o dono, em MSG.Xp). */
    level: t.uint8().default(1),
    /** Último input processado; o cliente usa para reconciliar a previsão. */
    lastSeq: t.uint32().default(0),
    alive: t.boolean().default(true),
    /** Instante (ms, relógio do servidor) em que o jogador renasce; 0 enquanto vivo. */
    respawnAt: t.float64().default(0),
    /** Instantes (ms) em que cada ação volta a ficar disponível. */
    attackReadyAt: t.float64().default(0),
    /** Recarga de cada magia (Q, R, Z, X), na mesma ideia das habilidades. */
    spell1ReadyAt: t.float64().default(0),
    spell2ReadyAt: t.float64().default(0),
    spell3ReadyAt: t.float64().default(0),
    spell4ReadyAt: t.float64().default(0),
    /** Equipe do jogador ('' sem equipe): quem tem o mesmo valor é aliado. */
    partyId: t.string().default(''),
    /** Está invadindo este mundo (só em mundos de jogadores). */
    invader: t.boolean().default(false),
  },
  'PlayerState',
);
export type PlayerState = SchemaType<typeof PlayerState>;
