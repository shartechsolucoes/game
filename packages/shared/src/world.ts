// Mundos dos jogadores: cada um é uma camada própria (sala, mapa e editor separados), com o número WORLD_LAYER_BASE + id
// da linha em player_world. Todo mundo novo nasce com a mesma ilha pequena e um portal de volta para a ilha principal.
// Aqui ficam as regras que cliente e servidor compartilham; a montagem do mapa está em buildWorld (level.ts).
import { biomeNoise } from './biomes.ts';
import type { Heightmap } from './level.ts';

/** Número da primeira camada de mundo (longe das camadas do jogo e do 1002, linha antiga guardada no banco). */
export const WORLD_LAYER_BASE = 10_000;
/** Destino do portal "Meu mundo" da ilha: o servidor troca pelo mundo de quem atravessa. */
export const OWN_WORLD = 9_999;
/** Preço (pepitas) de um mundo no mercador. Um por conta. */
export const WORLD_PRICE = 500;
/** Máximo de itens de cada tipo que o dono coloca no mundo dele. */
export const WORLD_MAX_ITEMS = 4000;

/** Mercador e portal "Meu mundo" na praça do nascimento da ilha (chão plano e livre). */
export const MERCHANT_SPOT = { x: 10, z: 10 } as const;
/** Banca atrás do mercador (modelo do catálogo, ver props.ts), virada para a praça; sólida. */
export const MERCHANT_STALL = {
  x: 14,
  z: 14,
  yaw: Math.PI * 1.25,
  kind: 'g-arcane-bazaar-concept-sheet',
} as const;
export const OWN_WORLD_PORTAL = { x: 17, z: -2, yaw: Math.atan2(-17, 2) } as const;
/** Portal de volta, dentro do mundo do jogador, virado para o nascimento. */
export const WORLD_EXIT_PORTAL = { x: 0, z: 16, yaw: Math.PI } as const;

// --- Invasão e defesa ---
/** Cofre do mundo: lugar fixo, na praça, do outro lado do portal. */
export const WORLD_VAULT = { x: 0, z: -18, yaw: 0 } as const;
/** Nada pode ser construído a esta distância (m) do cofre e do portal: o invasor precisa conseguir chegar. */
export const WORLD_CLEAR_RADIUS = 5;
/** Defesas não ficam a menos desta distância (m) do portal: quem chega tem um instante para se situar. */
export const DEFENSE_PORTAL_DISTANCE = 12;
/** Pepitas por hora que o cofre de um mundo aberto junta, e o máximo que ele guarda. */
export const VAULT_PER_HOUR = 12;
export const VAULT_MAX = 240;
/** Cofre com menos que isto não aparece para os invasores. */
export const VAULT_MIN_RAID = 20;
/** Para roubar: ficar este tempo (ms) a até RAID_RADIUS m do cofre. Leva esta fração do que há nele. */
export const RAID_STEAL_MS = 12_000;
export const RAID_RADIUS = 4;
export const RAID_SHARE = 0.5;
/** Duração máxima de uma invasão. */
export const RAID_TIME_MS = 5 * 60_000;
/** Escudo depois de uma invasão (sem novas invasões, e o cofre não rende). */
export const SHIELD_ROBBED_MS = 2 * 3_600_000;
export const SHIELD_HELD_MS = 30 * 60_000;
/** Defesas à venda no mercador: preço e máximo por mundo. */
export const DEFENSES = {
  guarda: { price: 120, max: 8, label: 'Guarda', plural: 'Guardas' },
  torre: { price: 200, max: 6, label: 'Torre', plural: 'Torres' },
} as const;

/** Situação do cofre e das defesas de um mundo, para o dono. */
export interface WorldDefense {
  open: boolean;
  vault: number;
  guarda: number;
  torre: number;
  /** Quanto falta (ms) para o escudo acabar; 0 = sem escudo. */
  shieldMs: number;
  /** O que aconteceu na última invasão ('' = nenhuma). */
  lastRaid: string;
  /** Quem está invadindo agora. */
  invader: string | null;
}

/** Mundo aberto que pode ser invadido. */
export interface RaidTarget extends WorldInfo {
  vault: number;
}

/** Andamento da invasão, para todos no mundo. `invader` null = acabou (`text` diz como). */
export interface RaidEvent {
  invader: string | null;
  you?: boolean;
  msLeft?: number;
  /** 0 a 1: quanto do roubo já foi feito. */
  progress?: number;
  text?: string;
}

/**
 * Pepitas no cofre em `now`. Rende só aberto e sem escudo. `at` volta ajustado para não perder a fração que ainda não
 * virou uma pepita inteira.
 */
export function vaultAt(
  s: { open: boolean; vault: number; at: number; shieldUntil: number },
  now: number,
): { vault: number; at: number } {
  if (!s.open) return { vault: s.vault, at: now };
  const from = Math.max(s.at, s.shieldUntil);
  if (now <= from) return { vault: s.vault, at: from };
  const hour = 3_600_000;
  const made = Math.floor(((now - from) * VAULT_PER_HOUR) / hour);
  if (s.vault + made >= VAULT_MAX) return { vault: Math.max(s.vault, VAULT_MAX), at: now };
  return { vault: s.vault + made, at: from + (made * hour) / VAULT_PER_HOUR };
}

/** O ponto fica na área que precisa continuar livre (cofre e portal)? `reach` = raio do que está sendo posto. */
export function inClearZone(x: number, z: number, reach = 0): boolean {
  return [WORLD_VAULT, WORLD_EXIT_PORTAL].some((p) => Math.hypot(x - p.x, z - p.z) < WORLD_CLEAR_RADIUS + reach);
}

/**
 * Ferramentas do editor que não existem no mundo do jogador: coletáveis dariam itens sem fim (criaturas, só as
 * defesas compradas), e água e portais dependem da simulação e das camadas do mapa principal.
 */
export const WORLD_BLOCKED_TOOLS: readonly string[] = ['paintWater', 'spring', 'pickup', 'portal', 'tunnel'];

/** Nome de um portal no mapa e na bússola, pelo destino. */
export function portalLabel(target: number): string {
  return target === OWN_WORLD ? 'Portal › Meu mundo' : target === 1 ? 'Portal › Ilha Esmeralda' : `Portal › ${target}`;
}

export function isWorldLayer(layerId: unknown): layerId is number {
  return typeof layerId === 'number' && Number.isInteger(layerId) && layerId > WORLD_LAYER_BASE && layerId < 2 ** 31;
}

/** Máximo de amigos na lista de um mundo. */
export const WORLD_MAX_GUESTS = 20;

/** Amigo com entrada livre; `build` = também constrói. */
export interface WorldGuest {
  name: string;
  build: boolean;
}

/** Uma edição feita num mundo, para quem já está dentro dele. `clear` = mudou coisa demais: recarregar. */
export interface WorldEdit {
  rev: number;
  by: string;
  op: 'add' | 'remove' | 'clear';
  tool: string;
  items: ({ x: number; z: number } & Record<string, number | string>)[];
}

/** Mundo visto de fora (tela de entrada, loja). */
export interface WorldInfo {
  layerId: number;
  name: string;
  owner: string;
}

const HALF = 256;
const CELL = 1;
/** Raio (m) da parte seca da ilha e nível do mar. */
export const WORLD_ISLAND_RADIUS = 70;
export const WORLD_SEA_LEVEL = -3;
/** Meio lado (m) da área em que o dono pode construir. */
export const WORLD_BUILD_HALF = 120;

const smooth = (a: number, b: number, v: number) => {
  const t = Math.min(1, Math.max(0, (v - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

let map: (Heightmap & { seaLevel: number }) | undefined;

/** Ilha inicial (cm): praça plana no meio, morrinhos suaves e praia. Sem seno nem cosseno: igual em todo navegador. */
export function worldTerrain(): Heightmap & { seaLevel: number } {
  if (map) return map;
  const n = (HALF * 2) / CELL + 1;
  const data = new Float32Array(n * n);
  for (let j = 0; j < n; j++) {
    for (let i = 0; i < n; i++) {
      const x = -HALF + i * CELL;
      const z = -HALF + j * CELL;
      // A costa entra e sai com o ruído, para a ilha não ser um disco.
      const d = Math.sqrt(x * x + z * z) + (biomeNoise(x / 38 + 5.3, z / 38 - 2.1) - 0.5) * 34;
      const hills = Math.max(0, biomeNoise(x / 30 - 8.7, z / 30 + 4.4) - 0.45) * 14;
      const land = hills * smooth(24, 42, d);
      const coast = smooth(WORLD_ISLAND_RADIUS - 16, WORLD_ISLAND_RADIUS + 34, d);
      data[j * n + i] = Math.round((land * (1 - coast) - 14 * coast) * 100);
    }
  }
  const heights = data as unknown as number[];
  map = {
    cell: CELL,
    cols: n,
    rows: n,
    minX: -HALF,
    minZ: -HALF,
    scale: 1,
    offset: [0, 0, 0],
    data: heights,
    baseData: heights,
    seaLevel: WORLD_SEA_LEVEL,
  };
  return map;
}

const LIMITS: Record<string, [number, number]> = {
  x: [-WORLD_BUILD_HALF, WORLD_BUILD_HALF],
  z: [-WORLD_BUILD_HALF, WORLD_BUILD_HALF],
  y: [-200, 200],
  yaw: [-100, 100],
  radius: [0.01, 40],
  height: [-60, 60],
  scale: [0.05, 12],
  delta: [-40, 40],
  length: [-80, 80],
};

/**
 * Item do editor vindo de um jogador comum: só os campos conhecidos, com números dentro do limite. Null se a posição
 * ou algum número não vale. Os administradores não passam por aqui.
 */
export function cleanWorldItem(raw: unknown): ({ x: number; z: number } & Record<string, number | string>) | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const r = raw as Record<string, unknown>;
  const out: Record<string, number | string> = {};
  for (const [k, [lo, hi]] of Object.entries(LIMITS)) {
    const v = r[k];
    if (v === undefined || v === null) continue;
    if (typeof v !== 'number' || !(v >= lo && v <= hi)) return null;
    out[k] = v;
  }
  for (const k of ['kind', 'group'] as const) {
    const v = r[k];
    if (v === undefined || v === null) continue;
    if (typeof v !== 'string' || !/^[\w.-]{0,48}$/.test(v)) return null;
    out[k] = v;
  }
  if (typeof out.x !== 'number' || typeof out.z !== 'number') return null;
  return out as { x: number; z: number } & Record<string, number | string>;
}
