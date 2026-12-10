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
  },
  "monge-ancestral": {
    "maxHp": 120,
    "damage": 10,
    "speed": 2.2,
    "attackRange": 1.7,
    "attackCooldownMs": 1400,
    "comportamento": "reage"
  },
  "guardiao-muda": {
    "maxHp": 150,
    "damage": 13,
    "speed": 2.4,
    "attackRange": 1.8,
    "attackCooldownMs": 1500,
    "comportamento": "reage"
  },
  "gatinho-brasa": {
    "maxHp": 60,
    "damage": 6,
    "speed": 4.2,
    "attackRange": 1.2,
    "attackCooldownMs": 800,
    "comportamento": "reage"
  },
  "guardiao-pedra-brasa": {
    "maxHp": 200,
    "damage": 17,
    "speed": 1.9,
    "attackRange": 1.9,
    "attackCooldownMs": 1800,
    "comportamento": "reage"
  },
  "behemoth-chifrudo": {
    "maxHp": 280,
    "damage": 22,
    "speed": 2,
    "attackRange": 2.1,
    "attackCooldownMs": 1800,
    "comportamento": "reage"
  },
  "sprite-folha-musgo": {
    "maxHp": 55,
    "damage": 5,
    "speed": 3.6,
    "attackRange": 1.4,
    "attackCooldownMs": 900,
    "comportamento": "reage"
  },
  "behemoth-garra-terra": {
    "maxHp": 260,
    "damage": 21,
    "speed": 2.1,
    "attackRange": 2.1,
    "attackCooldownMs": 1700,
    "comportamento": "reage"
  },
  "tita-crepusculo": {
    "maxHp": 340,
    "damage": 26,
    "speed": 2.6,
    "attackRange": 2.3,
    "attackCooldownMs": 1900,
    "comportamento": "reage"
  },
  "chifre-cintilante": {
    "maxHp": 90,
    "damage": 9,
    "speed": 3.3,
    "attackRange": 1.6,
    "attackCooldownMs": 1000,
    "comportamento": "reage"
  },
  "golem-magma-chibi": {
    "maxHp": 130,
    "damage": 12,
    "speed": 2.8,
    "attackRange": 1.6,
    "attackCooldownMs": 1200,
    "comportamento": "reage"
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
