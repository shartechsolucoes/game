// Gerado por scripts/preparar-meshy.mjs a partir dos parâmetros do visualizador. Não edite à mão.
export const CREATURE_STATS = {
  "golem-cristal": {
    "maxHp": 160,
    "damage": 14,
    "speed": 2.4,
    "attackRange": 1.8,
    "attackCooldownMs": 1500,
    "comportamento": "agressivo"
  },
  "golem-pedra": {
    "maxHp": 220,
    "damage": 18,
    "speed": 1.8,
    "attackRange": 1.9,
    "attackCooldownMs": 1900,
    "comportamento": "agressivo"
  },
  "aranha-gelo": {
    "maxHp": 80,
    "damage": 9,
    "speed": 4,
    "attackRange": 1.4,
    "attackCooldownMs": 900,
    "comportamento": "reage"
  },
  "criatura-folha": {
    "maxHp": 100,
    "damage": 10,
    "speed": 3,
    "attackRange": 1.6,
    "attackCooldownMs": 1100,
    "comportamento": "passivo"
  },
  "lagarto-brasa": {
    "maxHp": 110,
    "damage": 16,
    "speed": 3.4,
    "attackRange": 1.7,
    "attackCooldownMs": 1000,
    "comportamento": "passivo"
  },
  "umbraelys": {
    "maxHp": 300,
    "damage": 24,
    "speed": 3.2,
    "attackRange": 2,
    "attackCooldownMs": 1300,
    "comportamento": "reage"
  },
  "filhote-ametista": {
    "maxHp": 1070,
    "damage": 70,
    "speed": 3.2,
    "attackRange": 1.5,
    "attackCooldownMs": 1000,
    "comportamento": "passivo"
  }
} as const;
export const PICKUP_SIZES = {"pequeno":1,"medio":2,"grande":3} as const;
export const QUANTIDADE_COLETAVEL: Record<string, number> = {
  "amber_shard": 1,
  "fungal_spore": 2,
  "bone_fragment": 1,
  "energy_tonic": 1,
  "cave_pearl": 1,
  "coracao_azure": 1
};
