import { schema, t, type SchemaType } from '@colyseus/schema';
import { CREATURE_MAX_HP } from '@ambar/shared';

export const CreatureState = schema(
  {
    x: t.float64().default(0),
    y: t.float64().default(0),
    z: t.float64().default(0),
    yaw: t.float32().default(0),
    /** Tamanho escolhido no editor (1 = normal). Afeta o modelo e a área de acerto. */
    scale: t.float32().default(1),
    /** Qual monstro do Meshy desenhar (CREATURE_KINDS). */
    kind: t.string().default('golem-cristal'),
    hp: t.uint16().default(CREATURE_MAX_HP),
    maxHp: t.uint16().default(CREATURE_MAX_HP),
    alive: t.boolean().default(true),
    /** Está perseguindo alguém (só acontece depois de ser atacada). */
    aggro: t.boolean().default(false),
    /** Instante (ms) do último golpe, para o cliente tocar a animação de ataque. */
    attackedAt: t.float64().default(0),
    /** Congelada pelo Trovão até este instante (ms): não anda nem ataca; 0 quando livre. */
    frozenUntil: t.float64().default(0),
  },
  'CreatureState',
);
export type CreatureState = SchemaType<typeof CreatureState>;
