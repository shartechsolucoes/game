import { PICKUP_SIZES, QUANTIDADE_COLETAVEL } from './parametros-jogo.ts';
// Itens coletáveis espalhados pelo mapa pelo editor. Quem passa perto pega: o servidor decide e
// entrega o item no inventário; depois de um tempo o coletável reaparece.

/** Distância (m) em que o jogador pega o coletável ao passar por ele. */
export const PICKUP_RADIUS = 1.4;
/** Distância (m) em que o jogador pode pegar o coletável com a tecla E. */
export const PICKUP_INTERACT_RADIUS = 2.5;
/** Diferença de altura (m) tolerada entre o jogador e o coletável. */
export const PICKUP_REACH_Y = 2.2;
/** Tempo (ms) até um coletável pego reaparecer. */
export const PICKUP_RESPAWN_MS = 45_000;

export interface PickupDef {
  label: string;
  quantity: number;
  /** Cor do brilho (0..1). */
  color: [number, number, number];
  shape: 'gem' | 'orb' | 'bone';
}

/** Tipos de coletável; a chave é a chave do item entregue no inventário. */
export const PICKUPS: Record<string, PickupDef> = {
  amber_shard: {
    label: 'Fragmento de Âmbar',
    quantity: QUANTIDADE_COLETAVEL.amber_shard,
    color: [1, 0.6, 0.1],
    shape: 'gem',
  },
  fungal_spore: {
    label: 'Esporo Fúngico',
    quantity: QUANTIDADE_COLETAVEL.fungal_spore,
    color: [0.3, 0.95, 0.85],
    shape: 'orb',
  },
  bone_fragment: {
    label: 'Fragmento de Osso',
    quantity: QUANTIDADE_COLETAVEL.bone_fragment,
    color: [0.92, 0.9, 0.78],
    shape: 'bone',
  },
  energy_tonic: {
    label: 'Tônico de Energia',
    quantity: QUANTIDADE_COLETAVEL.energy_tonic,
    color: [0.35, 0.6, 1],
    shape: 'orb',
  },
  cave_pearl: {
    label: 'Pérola da Caverna',
    quantity: QUANTIDADE_COLETAVEL.cave_pearl,
    color: [0.75, 0.6, 1],
    shape: 'orb',
  },
  coracao_azure: {
    label: 'Coração Azure',
    quantity: QUANTIDADE_COLETAVEL.coracao_azure,
    color: [0.35, 0.7, 1],
    shape: 'orb',
  },
};

/** Energia que um Tônico de Energia devolve e o intervalo mínimo entre dois usos (ms). */
export const TONIC_ENERGY = 60;
export const TONIC_COOLDOWN_MS = 2000;

export const PICKUP_KINDS = Object.keys(PICKUPS);

/**
 * Tamanho do coletável no mapa e quantas vezes a quantidade base do tipo ele dá.
 * Edite aqui os valores: pequeno, médio e grande.
 */
export { PICKUP_SIZES };
export type PickupSize = keyof typeof PICKUP_SIZES;
export const PICKUP_SIZE_KINDS = Object.keys(PICKUP_SIZES) as PickupSize[];
export function isPickupSize(v: unknown): v is PickupSize {
  return typeof v === 'string' && Object.prototype.hasOwnProperty.call(PICKUP_SIZES, v);
}
/** Quantidade entregue: a base do tipo vezes o multiplicador do tamanho. */
export function pickupAmount(kind: string, size: string | undefined): number {
  const mult = isPickupSize(size) ? PICKUP_SIZES[size] : 1;
  return (PICKUPS[kind]?.quantity ?? 1) * mult;
}

export function isPickupKind(v: unknown): v is string {
  return typeof v === 'string' && Object.prototype.hasOwnProperty.call(PICKUPS, v);
}

/** Chave de um coletável no estado da sala (a posição identifica o item no editor). */
export function pickupKey(x: number, z: number): string {
  return `${x.toFixed(2)},${z.toFixed(2)}`;
}

export interface PickupEvent {
  kind: string;
  label: string;
  quantity: number;
}
