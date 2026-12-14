import { Client, type Room } from '@colyseus/sdk';
import {
  LAYER_ROOM,
  MSG,
  type JoinOptions,
  type HitEvent,
  type HurtEvent,
  type KillEvent,
  type LayerChangeEvent,
  type InventoryState,
  type PartyInfoEvent,
  type PartyInviteEvent,
  type PickupEvent,
  type PlayerInput,
  type QuestState,
  type XpState,
  type ProjImpactEvent,
  type ProjSpawnEvent,
  type TreeFelledEvent,
  type TreeHitEvent,
  type TreeSyncEvent,
  type WaterSyncEvent,
  type ShopState,
  type RaidEvent,
  type WorldDefenseOp,
  type SkillsState,
  type SpellId,
  type WorldGuestInput,
  type SpellFxEvent,
  type WalletState,
} from '@ambar/shared';

/** Estado de um jogador como chega do servidor. */
export interface NetPlayer {
  name: string;
  playerClass: string;
  x: number;
  y: number;
  z: number;
  vy: number;
  grounded: boolean;
  crouching: boolean;
  yaw: number;
  pitch: number;
  hp: number;
  maxHp: number;
  energy: number;
  maxEnergy: number;
  lastSeq: number;
  alive: boolean;
  respawnAt: number;
  attackReadyAt: number;
  spell1ReadyAt: number;
  spell2ReadyAt: number;
  spell3ReadyAt: number;
  spell4ReadyAt: number;
  partyId: string;
  /** Está invadindo este mundo. */
  invader: boolean;
}

/** Estado de uma criatura do mapa como chega do servidor. */
export interface NetCreature {
  kind: string;
  x: number;
  y: number;
  z: number;
  yaw: number;
  hp: number;
  maxHp: number;
  alive: boolean;
  aggro: boolean;
  attackedAt: number;
  /** Congelada (Trovão) até este instante (ms, relógio do servidor). */
  frozenUntil: number;
  scale: number;
}

/** Coletável do mapa como chega do servidor. */
export interface NetPickup {
  x: number;
  y: number;
  z: number;
  kind: string;
  /** Tamanho no mapa (pequeno, medio, grande): multiplica a quantidade entregue. */
  size?: string;
  active: boolean;
}

export interface NetState {
  layerId: number;
  pickups?: {
    forEach(cb: (p: NetPickup, key: string) => void): void;
  };
  players: {
    forEach(cb: (p: NetPlayer, id: string) => void): void;
    get(id: string): NetPlayer | undefined;
    size: number;
  };
  creatures?: {
    forEach(cb: (c: NetCreature, id: string) => void): void;
  };
}

/** Token de login guardado no navegador (vazio sem sessão). */
export function authToken(): string {
  try {
    return localStorage.getItem('ambar.token') ?? '';
  } catch {
    return '';
  }
}

/** Cabeçalho de autorização para as chamadas HTTP ao servidor. */
export function authHeaders(): Record<string, string> {
  const token = authToken();
  return token ? { Authorization: `Bearer ${token}` } : {};
}

/** Endereço do servidor de jogo: VITE_SERVER_URL no build, ou a porta 2567 do mesmo host em dev. */
export function serverUrl(): string {
  const fromEnv = import.meta.env.VITE_SERVER_URL as string | undefined;
  if (fromEnv) return fromEnv;
  return `${location.protocol}//${location.hostname}:2567`;
}

export class Network {
  private client = new Client(serverUrl());
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  room?: Room<any, NetState>;
  private lastPingMs = 50;
  private pinging = false;

  get sessionId(): string {
    return this.room?.sessionId ?? '';
  }

  async join(options: JoinOptions): Promise<void> {
    this.room = await this.client.joinOrCreate<NetState>(LAYER_ROOM, options);
  }

  onState(cb: (state: NetState) => void) {
    this.room?.onStateChange(cb);
  }

  onLeave(cb: (code: number) => void) {
    this.room?.onLeave(cb);
  }

  onKill(cb: (evt: KillEvent) => void) {
    this.room?.onMessage(MSG.Kill, cb);
  }

  /** O servidor confirmou um acerto seu (marca na mira). */
  onHit(cb: (e: HitEvent) => void) {
    this.room?.onMessage(MSG.Hit, cb);
  }

  /** Você levou dano de outro jogador (de onde veio). */
  onHurt(cb: (e: HurtEvent) => void) {
    this.room?.onMessage(MSG.Hurt, cb);
  }

  onWallet(cb: (w: WalletState) => void) {
    this.room?.onMessage(MSG.Wallet, cb);
  }

  onShopState(cb: (state: ShopState) => void) {
    this.room?.onMessage(MSG.ShopState, cb);
  }

  onNotice(cb: (e: { text: string }) => void) {
    this.room?.onMessage(MSG.Notice, cb);
  }

  buyWorld() {
    this.room?.send(MSG.WorldBuy, {});
  }

  /** Sem `layerId`, vai ao próprio mundo; com ele, ao de um amigo. */
  enterWorld(layerId?: number) {
    this.room?.send(MSG.WorldEnter, { layerId });
  }

  sendWorldGuest(input: WorldGuestInput) {
    this.room?.send(MSG.WorldGuest, input);
  }

  sendWorldDefense(op: WorldDefenseOp) {
    this.room?.send(MSG.WorldDefense, { op });
  }

  invadeWorld(layerId: number) {
    this.room?.send(MSG.WorldInvade, { layerId });
  }

  onRaid(cb: (e: RaidEvent) => void) {
    this.room?.onMessage(MSG.Raid, cb);
  }

  onWorldChanged(cb: () => void) {
    this.room?.onMessage(MSG.WorldChanged, cb);
  }

  onLayerChange(cb: (evt: LayerChangeEvent) => void) {
    this.room?.onMessage(MSG.LayerChange, cb);
  }

  onProjSpawn(cb: (e: ProjSpawnEvent) => void) {
    this.room?.onMessage(MSG.ProjSpawn, cb);
  }

  onProjImpact(cb: (e: ProjImpactEvent) => void) {
    this.room?.onMessage(MSG.ProjImpact, cb);
  }

  onTreeHit(cb: (e: TreeHitEvent) => void) {
    this.room?.onMessage(MSG.TreeHit, cb);
  }

  onTreeFelled(cb: (e: TreeFelledEvent) => void) {
    this.room?.onMessage(MSG.TreeFelled, cb);
  }

  onTreeGrown(cb: (e: TreeHitEvent) => void) {
    this.room?.onMessage(MSG.TreeGrown, cb);
  }

  onTreeSync(cb: (e: TreeSyncEvent) => void) {
    this.room?.onMessage(MSG.TreeSync, cb);
  }

  /** Água simulada da Camada 1 (ver shared/waterSim.ts). */
  onWaterSync(cb: (e: WaterSyncEvent) => void) {
    this.room?.onMessage(MSG.WaterSync, cb);
  }

  onInventory(cb: (s: InventoryState) => void) {
    this.room?.onMessage(MSG.Inventory, cb);
  }

  onPickup(cb: (e: PickupEvent) => void) {
    this.room?.onMessage(MSG.PickupGot, cb);
  }

  onView(cb: (e: { view: 'first' | 'third' }) => void) {
    this.room?.onMessage(MSG.View, cb);
  }

  onPartyInvited(cb: (e: PartyInviteEvent) => void) {
    this.room?.onMessage(MSG.PartyInvited, cb);
  }

  onPartyInfo(cb: (e: PartyInfoEvent) => void) {
    this.room?.onMessage(MSG.PartyInfo, cb);
  }

  /** Convida para a equipe o jogador na mira. */
  partyInvite(yaw: number, pitch: number) {
    this.room?.send(MSG.PartyInvite, { yaw, pitch });
  }

  partyAnswer(accept: boolean) {
    this.room?.send(MSG.PartyAnswer, { accept });
  }

  partyLeave() {
    this.room?.send(MSG.PartyLeave, {});
  }

  useItem(item: string) {
    this.room?.send(MSG.UseItem, { item });
  }

  sendView(thirdPerson: boolean) {
    this.room?.send(MSG.View, { view: thirdPerson ? 'third' : 'first' });
  }

  getInventory() {
    this.room?.send(MSG.InventoryGet, {});
  }

  /** Pega o coletável `key` com a tecla E (o servidor confere a distância). */
  takePickup(key: string) {
    this.room?.send(MSG.PickupTake, { key });
  }

  onQuest(cb: (q: QuestState) => void) {
    this.room?.onMessage(MSG.Quest, cb);
  }

  onSkills(cb: (s: SkillsState) => void) {
    this.room?.onMessage(MSG.Skills, cb);
  }

  sendSkillUpgrade(spell: SpellId) {
    this.room?.send(MSG.SkillUpgrade, { spell });
  }

  onXp(cb: (x: XpState) => void) {
    this.room?.onMessage(MSG.Xp, cb);
  }

  sendThrow(yaw: number, pitch: number) {
    this.room?.send(MSG.Throw, { yaw, pitch });
  }

  openShop() {
    this.room?.send(MSG.ShopOpen, {});
  }

  /** Teletransporte de administrador (o servidor ignora quem não é admin). */
  teleport(x: number, z: number) {
    this.room?.send(MSG.Teleport, { x, z });
  }

  sendTrade(itemKey: string, kind: 'buy' | 'sell', quantity: number) {
    this.room?.send(MSG.ShopTrade, { itemKey, kind, quantity });
  }

  sendInput(input: PlayerInput) {
    this.room?.send(MSG.Input, input);
  }

  sendAttack(yaw: number, pitch: number, tool: 'weapon' | 'axe' = 'weapon') {
    this.room?.send(MSG.Attack, { tool, yaw, pitch, rttMs: this.lastPingMs });
  }

  sendSpell(slot: 1 | 2 | 3 | 4, yaw: number, pitch: number) {
    this.room?.send(MSG.Spell, { slot, yaw, pitch, rttMs: this.lastPingMs });
  }

  /** Efeito de magia de qualquer jogador da sala (inclusive o próprio). */
  onSpellFx(cb: (e: SpellFxEvent) => void) {
    this.room?.onMessage(MSG.SpellFx, cb);
  }

  /** Mede o ping a cada 2 s. */
  startPing(cb: (ms: number) => void) {
    if (this.pinging) return; // numa reconexão o intervalo anterior já mede a sala nova
    this.pinging = true;
    const measure = () =>
      this.room?.ping((ms) => {
        this.lastPingMs = ms;
        cb(ms);
      });
    measure();
    setInterval(measure, 2000);
  }
}
