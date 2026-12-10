// Todas as constantes de jogo ficam aqui. Cliente e servidor usam os mesmos valores.

/** Frequência da simulação e do envio de estado do servidor (Hz). */
export const TICK_RATE = 20;
export const TICK_MS = 1000 / TICK_RATE;

/** Atraso de interpolação dos outros jogadores (ms). */
export const INTERPOLATION_DELAY_MS = 100;

/** Jogadores por instância de camada. */
export const MAX_CLIENTS_PER_LAYER = 100;

/** Nome da sala registrada no Colyseus. */
export const LAYER_ROOM = 'layer';

// Jogador (1 unidade = 1 metro)
export const PLAYER_HEIGHT = 1.8;
/** Folga (m) entre a cabeça e o teto de caverna no pulo: a câmera nos olhos fica longe da rocha. */
export const HEAD_CLEARANCE = 0.15;
export const PLAYER_EYE_HEIGHT = 1.6;
/** Altura do corpo agachado (m): passa por baixo de tetos, galhos e pisos baixos. */
export const CROUCH_HEIGHT = 1.15;
/** Altura dos olhos agachado (m). */
export const CROUCH_EYE_HEIGHT = 0.95;
/** Velocidade agachado (fração da caminhada); agachado não corre nem pula. */
export const CROUCH_SPEED_MULTIPLIER = 0.45;
export const PLAYER_RADIUS = 0.4;
export const PLAYER_MAX_HP = 1000;
export const PLAYER_MAX_ENERGY = 700;

// Movimento
export const WALK_SPEED = 5; // m/s
export const SPRINT_SPEED = 8.5; // m/s
export const JUMP_VELOCITY = 5.5; // m/s
/** Borda mais alta (m, acima dos pés) que o jogador escala segurando pulo + frente (o pulo sozinho alcança ~0,84 m). */
export const MANTLE_MAX_HEIGHT = 1.3;
/** Até quantos metros à frente o jogador procura a borda para escalar. */
export const MANTLE_REACH = 0.9;
/** Velocidade de subida (m/s) abaixo da qual o pulo agarra a borda: perto do alto do pulo, ou já caindo. */
export const MANTLE_GRAB_SPEED = 2;
export const GRAVITY = -18; // m/s²
export const FALL_GRAVITY_MULTIPLIER = 1.6; // queda mais pesada que a subida: pulo mais firme
export const BACKWARD_SPEED_MULTIPLIER = 0.7; // andar de costas é mais lento
export const STRAFE_SPEED_MULTIPLIER = 0.9; // lateral pura é um pouco mais lenta
export const MAX_PITCH = Math.PI / 2 - 0.01;

// Dano de queda (decidido no servidor; ver fallDamage em movement.ts)
/** Velocidade de impacto (m/s) até a qual a queda não machuca: ~4,4 m de queda (a gravidade da descida é 28,8 m/s²). */
export const FALL_DAMAGE_MIN_SPEED = 16;
/** Velocidade de impacto (m/s) que tira a vida inteira: ~22 m de queda. Entre as duas, o dano cresce em linha reta. */
export const FALL_DAMAGE_LETHAL_SPEED = 35.6;
/** Fundura da água (m) no ponto do pouso a partir da qual a queda não machuca; mais rasa, amortece em proporção. */
export const FALL_WATER_SAFE_DEPTH = 1;

// Anti-trapaça: o servidor nunca simula mais tempo do que passou de verdade.
/** Maior dt aceito em um único input (s). */
export const MAX_INPUT_DT = 0.05;
/** Tempo de simulação acumulado máximo por jogador (s). */
export const MAX_INPUT_BUDGET = 0.25;
/** Inputs aceitos por segundo, por jogador (limite de mensagens). */
export const MAX_INPUTS_PER_SECOND = 90;

/** Altura padrão (m) das colunas do editor sem altura salva (do tempo da caverna de blocos). */
export const LAYER1_CEILING = 16;
export const SPAWN_RADIUS = 4;

/** Altura do "teto" (m) da ilha: só limita projéteis, pilares e a câmera; o céu é aberto. */
export const LAYER_CEILING = 160;
/** Inclinação máxima que se consegue subir andando (altura/distância; 1 = 45°). Mais íngreme que isso é parede. */
export const MAX_WALK_SLOPE = 1.1;

// Portais entre camadas
/** Raio de interação do portal (m); entrar nele troca de camada. */
export const PORTAL_RADIUS = 2.2;

// Lava (Camada 2)
export const LAVA_DAMAGE_PER_SEC = 70;

// Escavação (modo construtor): o mapa é uma malha de blocos de rocha; cavar abre blocos,
// deixando uma pedreira enorme para esculpir livremente, tipo Roblox/Minecraft.
/** Tamanho de um bloco da malha (m). */
export const GRID_CELL = 2;
/** Raio máximo da malha a partir do centro — até onde o mapa pode chegar (m). */
export const GRID_MAX_RADIUS = 230;

export const MAX_NAME_LENGTH = 16;

// Combate (Marco 1)
/** Janela máxima de rebobinagem para compensação de lag (ms). */
export const LAG_COMPENSATION_MAX_MS = 300;
/** Quanto tempo o servidor guarda o histórico de posições de cada jogador (ms). */
export const POSITION_HISTORY_MS = 500;
/** Tempo até renascer após morrer (ms). */
export const RESPAWN_MS = 5000;
/** Regeneração de energia por segundo (todas as classes). */
export const ENERGY_REGEN_PER_SEC = 45;
/** Raio do corpo de um jogador para acertos (m): cilindro dos pés à cabeça. */
export const PLAYER_HIT_RADIUS = 0.5;

// Mercador e economia (Pepitas)
/** Distância máxima até o mercador para abrir a loja ou negociar (m). */
export const MERCHANT_INTERACT_RADIUS = 3.5;
/** Pepitas iniciais de um jogador novo (criadas na primeira vez que a carteira é usada). */
export const STARTING_PEPITAS = 150;

// --- Criaturas (bichos do mapa): só atacam quem as atacou ---
/** Camadas que têm criaturas. */
export const CREATURE_LAYERS: readonly number[] = [];
/**
 * Monstros (modelos gerados no Meshy, public/assets/meshy). O editor escolhe quais nascem em cada mapa (aba Monstros);
 * camada sem lista no editor usa CREATURE_COUNT monstros sorteados (só nas CREATURE_LAYERS).
 */
export const CREATURE_KINDS = [
  'golem-cristal',
  'golem-pedra',
  'aranha-gelo',
  'criatura-folha',
  'lagarto-brasa',
  'umbraelys',
  'filhote-ametista',
  'monge-ancestral',
  'guardiao-muda',
  'gatinho-brasa',
  'guardiao-pedra-brasa',
  'behemoth-chifrudo',
  'sprite-folha-musgo',
  'behemoth-garra-terra',
  'tita-crepusculo',
  'chifre-cintilante',
  'golem-magma-chibi',
] as const;
/** Defesas dos mundos dos jogadores: usam o sistema de criaturas, mas só atacam invasores (ver world.ts). */
export const DEFENSE_KINDS = ['guarda', 'torre'] as const;
export type DefenseKind = (typeof DEFENSE_KINDS)[number];
export function isDefenseKind(kind: unknown): kind is DefenseKind {
  return kind === 'guarda' || kind === 'torre';
}
export type CreatureKind = (typeof CREATURE_KINDS)[number] | DefenseKind;
export const CREATURE_LABELS: Record<CreatureKind, string> = {
  guarda: 'Guarda',
  torre: 'Torre de defesa',
  'monge-ancestral': 'Monge ancestral',
  'guardiao-muda': 'Guardião da muda',
  'gatinho-brasa': 'Gatinho de brasa',
  'guardiao-pedra-brasa': 'Guardião de pedra em brasa',
  'behemoth-chifrudo': 'Behemoth chifrudo',
  'sprite-folha-musgo': 'Sprite de folha e musgo',
  'behemoth-garra-terra': 'Behemoth de garra de terra',
  'tita-crepusculo': 'Titã do crepúsculo',
  'chifre-cintilante': 'Chifre cintilante',
  'golem-magma-chibi': 'Golem de magma chibi',
  'golem-cristal': 'Golem de cristal',
  'golem-pedra': 'Golem de pedra',
  'aranha-gelo': 'Aranha de gelo',
  'criatura-folha': 'Criatura de folha',
  'lagarto-brasa': 'Lagarto de brasa',
  umbraelys: 'Umbraelys, o Caçador do Vazio',
  'filhote-ametista': 'Filhote de ametista',
};
export function isCreatureKind(kind: unknown): kind is CreatureKind {
  return isDefenseKind(kind) || (typeof kind === 'string' && (CREATURE_KINDS as readonly string[]).includes(kind));
}
/**
 * Corpo de cada monstro na escala 1 (m): altura do modelo desenhado e raio medido nele (cauda e pontas de fora). O
 * cliente desenha com esta altura e o servidor confere os acertos com o mesmo corpo. Monstro novo: meça o modelo.
 */
export const CREATURE_BODY: Record<CreatureKind, { height: number; radius: number }> = {
  guarda: { height: 2.4, radius: 0.8 },
  torre: { height: 5, radius: 1.3 },
  'golem-cristal': { height: 1.9, radius: 1.1 },
  'golem-pedra': { height: 2.2, radius: 0.9 },
  'aranha-gelo': { height: 1.3, radius: 0.7 },
  'criatura-folha': { height: 1.1, radius: 0.6 },
  'lagarto-brasa': { height: 0.2, radius: 0.6 },
  umbraelys: { height: 2.0, radius: 0.9 },
  'filhote-ametista': { height: 0.8, radius: 0.6 },
  'monge-ancestral': { height: 2.1, radius: 0.6 },
  'guardiao-muda': { height: 2.7, radius: 0.7 },
  'gatinho-brasa': { height: 0.8, radius: 0.6 },
  'guardiao-pedra-brasa': { height: 2.4, radius: 0.8 },
  'behemoth-chifrudo': { height: 2.4, radius: 1.7 },
  'sprite-folha-musgo': { height: 1.0, radius: 0.6 },
  'behemoth-garra-terra': { height: 2.4, radius: 1.5 },
  'tita-crepusculo': { height: 3.0, radius: 1.7 },
  'chifre-cintilante': { height: 1.0, radius: 0.6 },
  'golem-magma-chibi': { height: 1.2, radius: 0.6 },
};
/** Corpo do monstro na escala dele. Nunca mais baixo que 0,6 m: um lagarto de 20 cm seria quase impossível de acertar. */
export function creatureBody(kind: string | undefined, scale = 1): { height: number; radius: number } {
  const b = CREATURE_BODY[isCreatureKind(kind) ? kind : CREATURE_KINDS[0]];
  return { height: Math.max(0.6, b.height * scale), radius: b.radius * scale };
}
export const CREATURE_COUNT = 6;
export const CREATURE_MAX_HP = 120;
export const CREATURE_WANDER_SPEED = 1.1;
export const CREATURE_WANDER_RADIUS = 6;

/**
 * Comportamento do monstro: `agressivo` ataca quem entra no campo de visão (CREATURE_SIGHT_RANGE), `reage` só
 * revida depois de apanhar (padrão), `passivo` nunca ataca, nem revida.
 */
export type CreatureBehavior = 'agressivo' | 'reage' | 'passivo';
export const CREATURE_SIGHT_RANGE = 6;

/** Ficha de combate de cada monstro: vida, dano, velocidade, alcance, intervalo entre golpes e comportamento. */
export interface CreatureStats {
  maxHp: number;
  damage: number;
  speed: number;
  attackRange: number;
  attackCooldownMs: number;
  comportamento?: CreatureBehavior;
  /** Campo de visão (m); sem ele, CREATURE_SIGHT_RANGE. */
  sight?: number;
  /** Atira de longe: precisa de linha livre até o alvo. */
  ranged?: boolean;
  /** Tempo até voltar depois de derrubada; sem ele, CREATURE_RESPAWN_MS. */
  respawnMs?: number;
}

/** Fichas das defesas. Os golpes dos jogadores não têm recarga (uns 160 por clique): por isso tanta vida. */
export const DEFENSE_STATS: Record<DefenseKind, CreatureStats> = {
  guarda: {
    maxHp: 2500,
    damage: 85,
    speed: 4,
    attackRange: 2.2,
    attackCooldownMs: 1300,
    comportamento: 'agressivo',
    sight: 16,
    respawnMs: 600_000,
  },
  torre: {
    maxHp: 3500,
    damage: 45,
    speed: 0,
    attackRange: 24,
    attackCooldownMs: 1400,
    comportamento: 'agressivo',
    sight: 24,
    ranged: true,
    respawnMs: 600_000,
  },
};
import { CREATURE_STATS } from './parametros-jogo.ts';
export { CREATURE_STATS };
/** Ficha do monstro (tipo desconhecido usa a do primeiro). */
export function creatureStats(kind: string | undefined): CreatureStats {
  if (isDefenseKind(kind)) return DEFENSE_STATS[kind];
  return (CREATURE_STATS as Record<string, CreatureStats>)[isCreatureKind(kind) ? kind : CREATURE_KINDS[0]];
}
/** Sem apanhar por este tempo, a criatura desiste e volta para casa. */
export const CREATURE_LEASH_MS = 8000;
export const CREATURE_RESPAWN_MS = 20000;

// --- Cortar árvores e arremessar pedras ---
/** Golpes (corpo a corpo ou tiro de perto) para derrubar uma árvore. */
export const TREE_HITS_TO_FELL = 5;
/** Alcance do corte (m) a partir do jogador até o tronco. */
export const TREE_CUT_RANGE = 3;
/** Tempo (ms) até a árvore derrubada crescer de novo. */
export const TREE_RESPAWN_MS = 60_000;

/** Arremesso de pedra (botão direito do mouse ou T): vale para todas as classes. */
export const THROW_ENERGY_COST = 60;
/** Sem recarga: a pedra pode ser arremessada a cada clique (ainda gasta energia). */
export const THROW_COOLDOWN_MS = 0;
export const THROW_SPEED = 26; // m/s
export const THROW_GRAVITY = 16; // m/s², mais forte que a real: o arco fica curto e fácil de mirar
export const THROW_RADIUS = 0.3;
export const THROW_DAMAGE = 110;
export const THROW_BLAST_RADIUS = 2.2;
export const THROW_MAX_LIFE_MS = 4000;

// Peças de construção do editor: encaixam numa grade de GRID_CELL em (x,z) e PIECE_LEVEL na altura.
/** Altura de um andar de encaixe (m). */
export const PIECE_LEVEL = 1;
/** Medidas de cada peça em relação à sua origem (m). A rampa sobe de +Z para -Z, de bottom até top. */
/** Escala da ponte de madeira do editor (modelo do Meshy com 1 m de altura e 2,66 m de comprimento no arquivo). */
export const BRIDGE_SCALE = 2.6;
/** Altura do tabuleiro da ponte ao longo do comprimento, medida no modelo (pares [x, altura] na escala do arquivo). */
const BRIDGE_DECK: [number, number][] = [
  [-1.33, 0],
  [-1.2, 0.12],
  [-0.8, 0.31],
  [-0.4, 0.424],
  [0, 0.454],
  [0.4, 0.426],
  [0.8, 0.31],
  [1.2, 0.12],
  [1.33, 0],
];

/** Caixa sólida de uma peça, no sistema dela (X ao longo da largura, Z na profundidade, Y a partir da base). */
export interface PieceBox {
  halfW: number;
  halfD: number;
  /** Deslocamento do centro da caixa para o lado (m). */
  offsetX?: number;
  offsetZ: number;
  bottom: number;
  top: number;
  ramp?: boolean;
  profile?: [number, number][];
}

/**
 * Forma de uma peça. A caixa principal cobre a peça inteira (minimapa, prévia, apoio); `parts`, quando existe,
 * troca a caixa única por várias na física (a porta tem vão). `snap` é como o kit de casa encaixa na grade:
 * no centro da célula, no meio da aresta (paredes, girando sozinhas para a aresta mais perto) ou no canto (colunas).
 */
export interface PieceShape extends PieceBox {
  parts?: PieceBox[];
  snap?: 'cell' | 'edge' | 'corner';
}

// Kit de casa: um andar tem HOUSE_STOREY m (piso de HOUSE_FLOOR + parede de HOUSE_WALL_HEIGHT), igual a 3 encaixes.
export const HOUSE_STOREY = 3;
export const HOUSE_FLOOR = 0.2;
export const HOUSE_WALL_HEIGHT = HOUSE_STOREY - HOUSE_FLOOR;
export const HOUSE_WALL_THICK = 0.2;
/** Vão da porta (m): mais largo que o jogador (2 × PLAYER_RADIUS) com folga. */
export const HOUSE_DOOR_WIDTH = 1.2;
export const HOUSE_DOOR_HEIGHT = 2.2;
/** Janela: peitoril e verga (m acima da base da parede) e largura do vão. */
export const HOUSE_WINDOW_SILL = 1;
export const HOUSE_WINDOW_HEAD = 2;
export const HOUSE_WINDOW_WIDTH = 1;
/** Quanto o telhado sobe em uma célula (m): fileiras seguidas encaixam uma acima da outra. */
export const HOUSE_ROOF_RISE = 1;
/** Altura da cerca/guarda-corpo (m). */
export const HOUSE_RAILING_HEIGHT = 1;

const HOUSE_HALF = GRID_CELL / 2;
const HOUSE_WALL_HALF = HOUSE_WALL_THICK / 2;
/** Parede inteira na aresta: base para a parede, a janela (sólida na física) e a porta. */
const houseWallBox: PieceBox = {
  halfW: HOUSE_HALF,
  halfD: HOUSE_WALL_HALF,
  offsetZ: 0,
  bottom: 0,
  top: HOUSE_WALL_HEIGHT,
};
const doorJamb = (HOUSE_HALF - HOUSE_DOOR_WIDTH / 2) / 2;
/** Empena: triângulo que sobe de -X para +X até HOUSE_ROOF_RISE, em degraus na física. */
const GABLE_STEPS = 4;

/**
 * Peças de construção do editor. `ramp` sobe da frente (+Z) para o fundo; `profile` é a altura do topo ao longo do
 * comprimento (pares [z local, altura], interpolados), usado pela ponte em arco.
 */
export const PIECE_SHAPES: Record<string, PieceShape> = {
  block: { halfW: 0.7, halfD: 0.7, offsetZ: 0, bottom: 0, top: 0.7 },
  slab: { halfW: 1, halfD: 1, offsetZ: 0, bottom: 0.75, top: 1 },
  stairs: { halfW: 1, halfD: 1, offsetZ: 0, bottom: 0, top: 1, ramp: true },
  wall: { halfW: 1, halfD: 0.2, offsetZ: 0.8, bottom: 0, top: 3 },
  bridge: {
    halfW: 0.45 * BRIDGE_SCALE, // por dentro do corrimão
    halfD: 1.33 * BRIDGE_SCALE,
    offsetZ: 0,
    bottom: 0,
    top: 0.454 * BRIDGE_SCALE,
    profile: BRIDGE_DECK.map(([x, h]) => [x * BRIDGE_SCALE, h * BRIDGE_SCALE]),
  },

  // Kit de casa (madeira). Piso e alicerce ocupam a célula; paredes ficam centradas na aresta; colunas, no canto.
  houseFoundation: { halfW: HOUSE_HALF, halfD: HOUSE_HALF, offsetZ: 0, bottom: -1.2, top: 0.3, snap: 'cell' },
  houseFloor: { halfW: HOUSE_HALF, halfD: HOUSE_HALF, offsetZ: 0, bottom: 0, top: HOUSE_FLOOR, snap: 'cell' },
  houseWall: { ...houseWallBox, snap: 'edge' },
  houseDoor: {
    ...houseWallBox,
    snap: 'edge',
    parts: [
      { ...houseWallBox, halfW: doorJamb, offsetX: -HOUSE_HALF + doorJamb },
      { ...houseWallBox, halfW: doorJamb, offsetX: HOUSE_HALF - doorJamb },
      { ...houseWallBox, halfW: HOUSE_DOOR_WIDTH / 2, bottom: HOUSE_DOOR_HEIGHT },
    ],
  },
  // O vão da janela é pequeno demais para o jogador passar: na física ela é parede inteira.
  houseWindow: { ...houseWallBox, snap: 'edge' },
  houseRailing: {
    halfW: HOUSE_HALF,
    halfD: 0.06,
    offsetZ: 0,
    bottom: 0,
    top: HOUSE_RAILING_HEIGHT,
    snap: 'edge',
  },
  houseColumn: { halfW: 0.15, halfD: 0.15, offsetZ: 0, bottom: 0, top: HOUSE_WALL_HEIGHT, snap: 'corner' },
  houseBeam: {
    halfW: HOUSE_HALF,
    halfD: HOUSE_WALL_HALF,
    offsetZ: 0,
    bottom: HOUSE_WALL_HEIGHT - 0.25,
    top: HOUSE_WALL_HEIGHT,
    snap: 'edge',
  },
  // Escada de um andar: ocupa a célula e a de trás (-Z) e sobe HOUSE_STOREY, do piso de baixo ao de cima.
  houseStairs: {
    halfW: 0.9,
    halfD: GRID_CELL,
    offsetZ: -HOUSE_HALF,
    bottom: 0,
    top: HOUSE_STOREY,
    ramp: true,
    snap: 'cell',
  },
  houseRoof: {
    halfW: HOUSE_HALF,
    halfD: HOUSE_HALF,
    offsetZ: 0,
    bottom: 0,
    top: HOUSE_ROOF_RISE,
    ramp: true,
    snap: 'cell',
  },
  houseGable: {
    ...houseWallBox,
    top: HOUSE_ROOF_RISE,
    snap: 'edge',
    parts: Array.from({ length: GABLE_STEPS }, (_, i) => {
      const w = GRID_CELL / GABLE_STEPS;
      return {
        ...houseWallBox,
        halfW: w / 2,
        offsetX: -HOUSE_HALF + w * (i + 0.5),
        top: (HOUSE_ROOF_RISE * (i + 1)) / GABLE_STEPS,
      };
    }),
  },
};

/** Peças do kit de casa, na ordem do menu. */
export const HOUSE_PIECES = [
  'houseFoundation',
  'houseFloor',
  'houseWall',
  'houseDoor',
  'houseWindow',
  'houseColumn',
  'houseBeam',
  'houseRailing',
  'houseStairs',
  'houseRoof',
  'houseGable',
] as const;
export type HousePiece = (typeof HOUSE_PIECES)[number];
export const HOUSE_PIECE_LABELS: Record<HousePiece, string> = {
  houseFoundation: 'Alicerce de pedra',
  houseFloor: 'Piso de tábuas',
  houseWall: 'Parede de tábuas',
  houseDoor: 'Parede com porta',
  houseWindow: 'Parede com janela',
  houseColumn: 'Coluna',
  houseBeam: 'Viga',
  houseRailing: 'Cerca / guarda-corpo',
  houseStairs: 'Escada (1 andar)',
  houseRoof: 'Telhado',
  houseGable: 'Empena (triângulo do telhado)',
};
export const isHousePiece = (kind: string | undefined): kind is HousePiece =>
  (HOUSE_PIECES as readonly string[]).includes(kind ?? '');

/** Módulo de túnel do editor: vão livre do chão ao teto (m), um pouco acima do jogador. */
export const TUNNEL_HEIGHT = 2.2;
/** Comprimento de cada módulo (m). */
export const TUNNEL_LENGTH = 2;
/** Até onde o centro do jogador anda para os lados dentro do módulo (m). */
export const TUNNEL_HALF_WIDTH = 0.85;
/** Meia largura do vão desenhado (m): a parede de pedra começa aqui. */
export const TUNNEL_VISUAL_HALF_WIDTH = 1.1;

/** Velocidade na água (fração da normal): com a água na canela e com ela em WATER_FULL_DRAG_DEPTH ou mais. */
/** Lava da Camada 1 se comporta como água desta fundura (m): freia, pulo e queda como na água. */
export const LAVA_LIQUID_DEPTH = 0.7;
export const WATER_SHALLOW_SPEED = 0.8;
export const WATER_DEEP_SPEED = 0.5;
export const WATER_FULL_DRAG_DEPTH = 1;
/** Força do pulo com a água acima de WATER_JUMP_MIN_DEPTH (fração do pulo normal). */
export const WATER_JUMP_MULTIPLIER = 0.7;
export const WATER_JUMP_MIN_DEPTH = 0.3;
/** Dentro da água a gravidade pesa menos e a queda é freada (1/s), como quem mergulha. */
export const WATER_GRAVITY_MULTIPLIER = 0.4;
export const WATER_SINK_DRAG = 7;
/** Velocidade (m/s) com que a correnteza mais forte leva o jogador; dá para vencê-la andando. */
export const RIVER_CURRENT_SPEED = 2.2;
/** Altura da lâmina de água acima do leito (m); abaixo dela o jogador conta como dentro da água. */
export const WATER_DEPTH = 0.25;
/** Quanto (m) o leito dos rios é cavado abaixo do relevo, para a água correr num canal e não numa lâmina sobre o chão. */
export const RIVER_BED_DEPTH = 0.1;
/** Pontos de água ligados que formam um lago de superfície plana; menos que isso é corredeira, que segue o chão. */
export const LAKE_MIN_POINTS = 30;
/** Diferença de altura (m) entre pontos vizinhos que ainda são o mesmo lago; acima disso é uma queda entre dois lagos. */
export const LAKE_STEP = 0.35;
/** Fração da água do lago que fica abaixo do nível dele (0 a 1). */
export const LAKE_LEVEL_PERCENTILE = 0.6;
/** Até quantos metros acima do nível o fundo é escavado; mais alto que isso vira terra seca na margem. */
export const LAKE_BANK = 0.4;
/** Profundidade mínima e máxima (m): o jogador sempre afunda um pouco, mas os olhos ficam fora, porque não existe nado. */
export const LAKE_MIN_DEPTH = 0.4;
export const LAKE_MAX_DEPTH = 1;
/** Camada 1: quanto (m) o nível dos lagos pintados sobe acima do chão pintado; a água enche a vala até ele. */
export const LAYER1_LAKE_RAISE = 1.2;
/** Margem (m) do recorte da água da Camada 1 em volta das pinceladas: espaço para os rios descerem. */
export const LAYER1_WATER_MARGIN = 250;
/**
 * Camada 1: corte de rocha que desce até esta altura (m) acima do nível do mar entra na conta do mar e dos vales
 * cheios (o canal cavado ligado à água enche). Os vales mais altos ficam ~6 m acima do mar.
 */
export const LAYER1_CUT_WATER_REACH = 8;
/**
 * Camada 1: depois de um corte de rocha perto da água pintada, espera (ms) sem novos cortes antes de recalcular os
 * lagos (~1 s de cálculo). Segurando o Remover, recalcular a cada corte prendia a sala e o ping subia.
 */
export const LAYER1_WATER_DEFER_MS = 1500;
/** Fundo dos lagos de vale (Camada 1): quanto (m) ele desce por metro a partir da margem, até VALLEY_LAKE_DEPTH. */
export const LAKE_SHORE_SLOPE = 0.4;
/** Fundura máxima (m) do leito dos lagos de vale (Camada 1). Mais fundo que SWIM_FLOAT_DEPTH, o jogador boia. */
export const VALLEY_LAKE_DEPTH = 2;
/** Em água mais funda que isto (m), o jogador boia: os pés ficam nesta fundura e a cabeça fora d'água. */
export const SWIM_FLOAT_DEPTH = 1.2;
/** Camada 1: rio que chega ao mar ou a um lago com menos que isto (m) de desnível deságua sem cachoeira. */
export const FALL_MIN_DROP = 0.3;
/**
 * Camada 1: braço de mar com meia largura até isto (m) é rio. Mantém o fundo do relevo (raso) e nunca é parede: o jogador
 * anda ou boia até a outra margem. Ver SeaInfo.channel.
 */
export const CHANNEL_HALF_WIDTH = 17;
/**
 * Mar até esta profundidade (m) se atravessa a pé (devagar, como lago); mais fundo é parede, porque não há nado.
 * A água para no peito: os olhos (PLAYER_EYE_HEIGHT) ficam fora. Com 2 m o jogador andava todo submerso.
 */
export const SEA_WADE_DEPTH = 1.3;
/**
 * Vão mínimo (m) entre o chão e a rocha de cima para a água simulada da Camada 1 correr por baixo (túnel, arco, ponte
 * criada). Vão menor é só uma fresta: a água fica no topo da rocha.
 */
export const WATER_GAP_MIN = 0.3;
/** Raio (m) da pincelada de Água que o editor grava como nascente (é por ele que a nascente salva é reconhecida). */
export const SPRING_RADIUS = 1;
/** Altura (m) da caverna do riacho desenhada em cada nascente da Camada 1 (base de ~5 × 6 m). */
export const SPRING_CAVE_HEIGHT = 4.5;
/** Quanto (fração da altura) o centro da caverna fica atrás da nascente: a boca do riacho cai sobre o ponto da água. */
export const SPRING_CAVE_OUTLET = 0.6;
/** Buraco no caminho da água com pelo menos esta profundidade (m) enche e vira poça; mais raso, a água só passa. */
export const POND_MIN_DEPTH = 0.15;
/** Pontos de água que precisam escoar juntos para formar um rio; menos que isso é só um pingo na margem. */
export const RIVER_MIN_SOURCE = 12;
/** A partir de quantos pontos de água o rio fica mais largo. */
export const RIVER_WIDE_SOURCE = 250;
/** Queda mínima (m) entre o ponto mais alto do caminho e o fim do rio. */
export const RIVER_MIN_DROP = 0.5;
/** Quanto (m) a saída pode ficar acima da água mais alta do lago; mais que isso e o lago não transborda. */
export const RIVER_MAX_RISE = 0.8;
/** Quanto (m) a margem pode ser mais alta que o leito e ainda ser coberta pelo rio. */
export const RIVER_BANK_MAX_RISE = 0.35;
/** Inclinação (altura/distância) em que a correnteza já tem força total. */
export const WATER_FULL_FLOW_SLOPE = 0.2;
/** Força mínima da correnteza: a água de um lago parado ainda se mexe um pouco. */
export const WATER_CALM_STRENGTH = 0.18;

/** Inclinação (tangente) a partir da qual o jogador escorrega no chão (1,0 = 45°). Abaixo disso a encosta se anda sem
 * ser empurrado: com 0,6 a rocha irregular da Camada 1 freava quem subia até encostas andáveis. */
export const SLIDE_SLOPE = 1.0;
/** Velocidade de escorregar (m/s) por unidade de inclinação acima de SLIDE_SLOPE. */
export const SLIDE_SPEED = 7;
/** Velocidade máxima escorregando (m/s). */
export const SLIDE_MAX_SPEED = 9;
/** Velocidade (m/s) com que o jogador escorrega para fora da ponta de uma rocha quando quase não tem apoio. */
export const EDGE_SLIP_SPEED = 3;
/** Dos 8 pontos em volta dos pés, quantos sobre um desnível bastam para o jogador escorregar para fora da beira. */
export const EDGE_UNSUPPORTED = 5;

/** Duração (s) de um dia inteiro no jogo (dia + noite). Todos contam pelo relógio de parede (Date.now), então os
 * jogadores veem a mesma hora; o servidor ainda não usa a hora. */
export const DAY_CYCLE_SECONDS = 30 * 60;
/** Hora (0–24) em que o relógio de parede 00:00 UTC cai no dia do jogo: desloca o ciclo inteiro. */
export const DAY_CYCLE_OFFSET_HOURS = 9;
/** Ciclo de fases (em dias do jogo) da Lua Prata e da Lua de Âmbar: a cada dia elas nascem mais tarde e mudam de fase. */
export const MOON_PERIODS = [8, 5] as const;

/**
 * Altura (m, na escala 1 do modelo) do círculo da base das árvores (raízes, terra e folhas do pé), que cresce com a
 * escala; nunca abaixo de TREE_ROOT_MIN_HEIGHT, mais que um degrau (STEP_HEIGHT), para barrar os pés. A copa fica livre.
 */
export const TREE_ROOT_HEIGHT = 1.1;
export const TREE_ROOT_MIN_HEIGHT = 0.8;

/** Faixas de inclinação do terreno (graus): até plano a cobertura do bioma, até barranco, até cascalho, acima paredão (textura e lajes dos paredões). */
export const SLOPE_DEG = { plano: 30, barranco: 40, cascalho: 52 };
