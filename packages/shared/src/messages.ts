// Mensagens trocadas entre cliente e servidor.

import type { PlayerClass } from './classes.ts';
import type { SpellId } from './spells.ts';
import type { RaidTarget, WorldDefense, WorldGuest, WorldInfo } from './world.ts';

export const MSG = {
  /** Cliente → servidor: um passo de input. */
  Input: 'input',
  /** Cliente → servidor: ataque da arma (corpo a corpo ou tiro, conforme a classe). */
  Attack: 'attack',
  /** Cliente → servidor: conjura uma magia (slot 1 a 4). */
  Spell: 'spell',
  /** Servidor → clientes: uma magia foi conjurada (todos desenham o mesmo efeito). */
  SpellFx: 'spell:fx',
  /** Servidor → clientes: aviso de abate, para o mural de combate. */
  Kill: 'kill',
  /** Servidor → atacante: o dano foi aplicado (marca de acerto na mira). Só aviso visual. */
  Hit: 'hit',
  /** Servidor → vítima: levou dano de outro jogador (indicador de direção). Só aviso visual. */
  Hurt: 'hurt',
  /** Servidor → cliente: saldo de Pepitas, enviado ao entrar e após cada troca. */
  Wallet: 'wallet',
  /** Cliente → servidor: pede para abrir a loja do mercador (só funciona por perto). */
  ShopOpen: 'shop:open',
  /** Cliente → servidor: compra ou venda de um item. */
  ShopTrade: 'shop:trade',
  /** Cliente → servidor: compra um mundo no mercador (só por perto). */
  WorldBuy: 'world:buy',
  /** Cliente → servidor: vai para o próprio mundo, pelo mercador. */
  WorldEnter: 'world:enter',
  /** Cliente → servidor: mexe na lista de amigos do próprio mundo, pelo mercador. */
  WorldGuest: 'world:guest',
  /** Cliente → servidor: abre ou fecha o próprio mundo, recolhe o cofre ou compra uma defesa, pelo mercador. */
  WorldDefense: 'world:defense',
  /** Cliente → servidor: invade um mundo aberto, pelo mercador. */
  WorldInvade: 'world:invade',
  /** Servidor → quem está no mundo: andamento da invasão. */
  Raid: 'raid',
  /** Servidor → quem está no mundo: há edições novas ou mudou a permissão (buscar em /api/world-edits). */
  WorldChanged: 'world:changed',
  /** Servidor → cliente: aviso curto, mostrado no mural. */
  Notice: 'notice',
  /** Servidor → cliente: catálogo, inventário e saldo atuais da loja. */
  ShopState: 'shop:state',
  /** Servidor → cliente: o jogador entrou num portal e deve trocar de camada. */
  LayerChange: 'layer:change',
  /** Cliente → servidor: arremessa uma pedra na direção da mira. */
  Throw: 'throw',
  /** Servidor → clientes: uma pedra foi arremessada (todos simulam o mesmo arco). */
  ProjSpawn: 'proj:spawn',
  /** Servidor → clientes: a pedra bateu em algo. */
  ProjImpact: 'proj:impact',
  /** Servidor → clientes: uma árvore levou um golpe. */
  TreeHit: 'tree:hit',
  /** Servidor → clientes: uma árvore foi derrubada. */
  TreeFelled: 'tree:felled',
  /** Servidor → clientes: uma árvore derrubada cresceu de novo. */
  TreeGrown: 'tree:grown',
  /** Servidor → cliente que entrou: árvores que já estão derrubadas. */
  TreeSync: 'tree:sync',
  /** Servidor → clientes: água simulada da Camada 1 (o que mudou, ou tudo quando `full`); ver waterSim.ts. */
  WaterSync: 'water:sync',
  /** Servidor → cliente: estado da missão (ao entrar e a cada progresso). */
  Quest: 'quest',
  /** Servidor → cliente: experiência e nível do jogador (ao entrar e a cada ganho). */
  Xp: 'xp',
  /** Servidor → cliente: pontos e níveis das habilidades (só para o dono). */
  Skills: 'skills',
  /** Cliente → servidor: subir uma habilidade (ver shared/skills.ts). */
  SkillUpgrade: 'skill:upgrade',
  /** Cliente → servidor: pede o inventário. */
  InventoryGet: 'inventory:get',
  /** Servidor → cliente: itens do jogador. */
  Inventory: 'inventory',
  /** Servidor → cliente: o jogador pegou um coletável. */
  PickupGot: 'pickup:got',
  /** Cliente → servidor: pega o coletável `key` com a tecla E (precisa estar perto). */
  PickupTake: 'pickup:take',
  /** Cliente → servidor: mudou o tipo de visão. Servidor → cliente: visão salva, ao entrar. */
  View: 'view',
  /** Cliente → servidor: usa um item consumível do inventário. */
  UseItem: 'item:use',
  /** Cliente → servidor: convida para a equipe o jogador na mira ({ yaw, pitch }). */
  PartyInvite: 'party:invite',
  /** Cliente → servidor: responde ao convite ({ accept }). */
  PartyAnswer: 'party:answer',
  /** Cliente → servidor: sai da equipe. */
  PartyLeave: 'party:leave',
  /** Servidor → cliente: alguém convidou você. */
  PartyInvited: 'party:invited',
  /** Servidor → cliente: aviso de texto sobre a equipe. */
  PartyInfo: 'party:info',
  /** Cliente → servidor: teletransporte de administrador ({ x, z }); ignorado para quem não é admin. */
  Teleport: 'admin:teleport',
} as const;

/** Valida um pedido de teletransporte. Retorna null se inválido. */
export function parseTeleport(raw: unknown): { x: number; z: number } | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const r = raw as Record<string, unknown>;
  if (typeof r.x !== 'number' || !Number.isFinite(r.x)) return null;
  if (typeof r.z !== 'number' || !Number.isFinite(r.z)) return null;
  return { x: r.x, z: r.z };
}

export interface ThrowInput {
  yaw: number;
  pitch: number;
}

export interface ProjSpawnEvent {
  id: number;
  /** Sessão de quem arremessou (para os outros verem o arremesso no personagem dele). */
  owner: string;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
}

export interface ProjImpactEvent {
  id: number;
  x: number;
  y: number;
  z: number;
  /** Acertou um jogador ou criatura. */
  hit: boolean;
}

export interface TreeHitEvent {
  x: number;
  z: number;
}

export interface TreeFelledEvent {
  x: number;
  z: number;
  /** Direção (rad) para onde a árvore tomba. */
  yaw: number;
}

export interface TreeSyncEvent {
  felled: { x: number; z: number }[];
}

/** Valida um arremesso vindo da rede. Retorna null se inválido. */
export function parseThrow(raw: unknown): ThrowInput | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const r = raw as Record<string, unknown>;
  if (typeof r.yaw !== 'number' || !Number.isFinite(r.yaw)) return null;
  if (typeof r.pitch !== 'number' || !Number.isFinite(r.pitch)) return null;
  return { yaw: r.yaw, pitch: r.pitch };
}

/** Um passo de input. O cliente envia apenas isto; quem calcula a posição é o servidor. */
export interface PlayerInput {
  /** Número sequencial crescente, usado na reconciliação. */
  seq: number;
  /** -1 (trás) a 1 (frente). */
  forward: number;
  /** -1 (esquerda) a 1 (direita). */
  right: number;
  jump: boolean;
  sprint: boolean;
  /** Segurando a tecla de agachar. */
  crouch?: boolean;
  /** Rotação horizontal em radianos. */
  yaw: number;
  /** Rotação vertical em radianos. */
  pitch: number;
  /** Duração do passo em segundos. */
  dt: number;
}

/** Opções enviadas ao entrar na sala. */
export interface JoinOptions {
  /** Só vale para convidados (ALLOW_GUESTS no servidor); com token, o nome vem da conta. */
  name: string;
  /** Token da conta (recebido no login). */
  token?: string;
  layerId: number;
  playerClass: PlayerClass;
  /** Camada de onde o jogador veio por um portal: ele nasce ao lado do portal que leva de volta. */
  fromLayer?: number;
}

/** Ataque com a arma da classe. O servidor decide corpo a corpo ou tiro a partir da classe do jogador. */
export interface AttackInput {
  /** 'weapon' = arma da classe; 'axe' = machado (também derruba árvores). */
  tool: 'weapon' | 'axe';
  yaw: number;
  pitch: number;
  /** Último ping medido pelo cliente (ms), usado para compensação de lag. */
  rttMs: number;
}

/** Conjuração de uma magia (slot 1 a 4, ver SPELLS em spells.ts). */
export interface SpellInput {
  slot: 1 | 2 | 3 | 4;
  yaw: number;
  pitch: number;
  rttMs: number;
}

/**
 * Efeito de uma magia, enviado a todos. A origem é a mão do conjurador; o ponto final é onde o tiro
 * para, onde a bola explode ou, na Nova, o próprio chão ao redor do conjurador.
 */
export interface SpellFxEvent {
  spell: SpellId;
  casterId: string;
  ox: number;
  oy: number;
  oz: number;
  ex: number;
  ey: number;
  ez: number;
}

/** Aviso de abate transmitido a todos os clientes. */
export interface KillEvent {
  killerId: string;
  killerName: string;
  victimId: string;
  victimName: string;
}

/** Confirmação de acerto para quem atacou: onde o alvo estava, quanto dano e se foi o golpe final. */
export interface HitEvent {
  x: number;
  y: number;
  z: number;
  amount: number;
  kill: boolean;
  creature: boolean;
}

/** Aviso para quem levou dano: de onde veio o ataque (posição do atacante). */
export interface HurtEvent {
  x: number;
  z: number;
  amount: number;
}

/** Saldo de Pepitas do jogador. */
export interface WalletState {
  pepitas: number;
}

/** Aviso de troca de camada ao entrar num portal. */
export interface LayerChangeEvent {
  targetLayer: number;
}

/** Um item à venda na loja do mercador. */
export interface ShopCatalogItem {
  key: string;
  name: string;
  description: string;
  buyPrice: number;
  sellPrice: number;
}

/** Um item que o jogador possui. */
export interface ShopInventoryItem {
  key: string;
  quantity: number;
}

/** Estado completo da loja, enviado ao abrir e após cada troca. */
export interface ShopState {
  pepitas: number;
  inventory: ShopInventoryItem[];
  catalog: ShopCatalogItem[];
  /** Mundo do jogador, se já comprou um. */
  world: WorldInfo | null;
  /** Amigos com entrada no mundo dele. */
  guests: WorldGuest[];
  /** Mundos de outros jogadores em que ele pode entrar. */
  visits: WorldInfo[];
  /** Cofre e defesas do mundo dele. */
  defense: WorldDefense | null;
  /** Mundos abertos que ele pode invadir agora. */
  targets: RaidTarget[];
  error?: string;
}

/** Pedido de compra ou venda de um item. */
export interface ShopTradeInput {
  itemKey: string;
  kind: 'buy' | 'sell';
  quantity: number;
}

export type WorldDefenseOp = 'open' | 'close' | 'collect' | 'guarda' | 'torre';
export function parseWorldDefense(raw: unknown): WorldDefenseOp | null {
  const op = (raw as { op?: unknown } | null)?.op;
  return op === 'open' || op === 'close' || op === 'collect' || op === 'guarda' || op === 'torre' ? op : null;
}

/** Pedido do dono sobre a lista de amigos. */
export interface WorldGuestInput {
  op: 'invite' | 'remove' | 'build';
  name: string;
  build: boolean;
}

export function parseWorldGuest(raw: unknown): WorldGuestInput | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const r = raw as Record<string, unknown>;
  const name = typeof r.name === 'string' ? r.name.trim() : '';
  if (!name || name.length > 32) return null;
  if (r.op !== 'invite' && r.op !== 'remove' && r.op !== 'build') return null;
  return { op: r.op, name, build: r.build === true };
}

/** Valida um pedido de troca vindo da rede. Retorna null se inválido. */
export function parseShopTrade(raw: unknown): ShopTradeInput | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const r = raw as Record<string, unknown>;
  if (typeof r.itemKey !== 'string' || !r.itemKey) return null;
  if (r.kind !== 'buy' && r.kind !== 'sell') return null;
  if (typeof r.quantity !== 'number' || !Number.isFinite(r.quantity) || r.quantity <= 0) return null;
  return { itemKey: r.itemKey, kind: r.kind, quantity: Math.min(99, Math.floor(r.quantity)) };
}

/** Valida e normaliza um input vindo da rede. Retorna null se inválido. */
export function parseInput(raw: unknown): PlayerInput | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const r = raw as Record<string, unknown>;
  const nums = ['seq', 'forward', 'right', 'yaw', 'pitch', 'dt'] as const;
  for (const k of nums) {
    if (typeof r[k] !== 'number' || !Number.isFinite(r[k])) return null;
  }
  return {
    seq: Math.floor(r.seq as number),
    forward: r.forward as number,
    right: r.right as number,
    jump: r.jump === true,
    sprint: r.sprint === true,
    crouch: r.crouch === true,
    yaw: r.yaw as number,
    pitch: r.pitch as number,
    dt: r.dt as number,
  };
}

/** Valida um ataque vindo da rede. Retorna null se inválido. */
export function parseAttack(raw: unknown): AttackInput | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const r = raw as Record<string, unknown>;
  const nums = ['yaw', 'pitch', 'rttMs'] as const;
  for (const k of nums) {
    if (typeof r[k] !== 'number' || !Number.isFinite(r[k])) return null;
  }
  return {
    tool: r.tool === 'axe' ? 'axe' : 'weapon',
    yaw: r.yaw as number,
    pitch: r.pitch as number,
    rttMs: Math.max(0, r.rttMs as number),
  };
}

/** Valida uma conjuração vinda da rede. Retorna null se inválida. */
export function parseSpell(raw: unknown): SpellInput | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const r = raw as Record<string, unknown>;
  if (r.slot !== 1 && r.slot !== 2 && r.slot !== 3 && r.slot !== 4) return null;
  const nums = ['yaw', 'pitch', 'rttMs'] as const;
  for (const k of nums) {
    if (typeof r[k] !== 'number' || !Number.isFinite(r[k])) return null;
  }
  return {
    slot: r.slot,
    yaw: r.yaw as number,
    pitch: r.pitch as number,
    rttMs: Math.max(0, r.rttMs as number),
  };
}

/** Um item do inventário, com o nome para exibir. */
export interface InventoryEntry {
  key: string;
  name: string;
  quantity: number;
}

/** Inventário do jogador, enviado pelo servidor (dono do inventário) ao pedir e a cada mudança. */
export interface InventoryState {
  /** Itens na ordem do catálogo (`ITEMS`), um por tipo; a grade divide em pilhas. */
  items: InventoryEntry[];
  /** Saldo da carteira (moeda, fora da grade). */
  pepitas: number;
}
