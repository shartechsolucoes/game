import { BOW_WEAPON } from '@ambar/shared';
import { emptySkillLevels, parseSkillUpgrade, skillDamageMult, skillPoints, type SkillLevels, type SkillsState } from '@ambar/shared';
import { markLag } from '../lag.ts';
import {
  WaterSim,
  buildWaterSimGrid,
  waterSimGridStale,
  encodeWaterSync,
  setLiveWater,
  type WaterSyncEvent,
  type WaterSyncMemory,
} from '@ambar/shared';
import { refreshLayer1Relief } from '../relief.ts';

/** Acima disto não há chão de verdade: é o topo das faixas de rocha "sem fim" (teto da Subterra, paredes). */
const MAX_STAND_Y = 1e3;
import { Room, type Client } from '@colyseus/core';
import {
  AXE_WEAPON,
  CLASS_DEFS,
  CREATURE_LAYERS,
  ENERGY_REGEN_PER_SEC,
  LAYER_CEILING,
  TONIC_COOLDOWN_MS,
  TONIC_ENERGY,
  THROW_BLAST_RADIUS,
  THROW_COOLDOWN_MS,
  THROW_DAMAGE,
  THROW_ENERGY_COST,
  THROW_GRAVITY,
  THROW_MAX_LIFE_MS,
  THROW_RADIUS,
  THROW_SPEED,
  TREE_CUT_RANGE,
  TREE_HITS_TO_FELL,
  TREE_RESPAWN_MS,
  cellKey,
  parseThrow,
  stepProjectile,
  worldToCell,
  INTERPOLATION_DELAY_MS,
  LAG_COMPENSATION_MAX_MS,
  MAIN_QUEST,
  QUEST_ORDER,
  existingLayer,
  isWorldLayer,
  OWN_WORLD,
  portalFloor,
  QUESTS,
  QUEST_PLACE_CHECK_MS,
  buildQuestState,
  questPlaceHits,
  buildXpState,
  levelForXp,
  XP_REWARDS,
  type XpReason,
  MAX_CLIENTS_PER_LAYER,
  MAX_INPUT_BUDGET,
  MAX_INPUTS_PER_SECOND,
  MAX_NAME_LENGTH,
  LAVA_DAMAGE_PER_SEC,
  MAX_PITCH,
  MERCHANT_INTERACT_RADIUS,
  MSG,
  PARTY_INVITE_RANGE,
  PICKUPS,
  PLAYER_HEIGHT,
  POSITION_HISTORY_MS,
  RESPAWN_MS,
  SPAWN_RADIUS,
  TICK_MS,
  applyInput,
  fallDamage,
  bodyHeight,
  eyeHeight,
  buildLayout,
  onLayerCustomChange,
  layer1WaterPending,
  LAYER1_WATER_DEFER_MS,
  forwardVector,
  groundHeight,
  lavaAt,
  isBlockedGround,
  isUnderground,
  pointSolid,
  walkFloor,
  waterSurfaceAt,
  SEA_WADE_DEPTH,
  isPlayerClass,
  parseAttack,
  parseInput,
  parseShopTrade,
  parseWorldDefense,
  parseWorldGuest,
  RAID_RADIUS,
  RAID_STEAL_MS,
  WORLD_VAULT,
  type RaidEvent,
  parseTeleport,
  solidSpans,
  parseSpell,
  PLAYER_HIT_RADIUS,
  bodyDistance,
  creatureBody,
  rayBodyHit,
  raySceneHit,
  spellFlightMs,
  type Body,
  type Vec3,
  SPELLS,
  type SpellDef,
  type SpellFxEvent,
  type HitEvent,
  type HurtEvent,
  resolveCollisions,
  withinMeleeArc,
  type JoinOptions,
  type InventoryState,
  type KillEvent,
  type LayerChangeEvent,
  type LevelLayout,
  type MoveState,
  type PartyInfoEvent,
  type PartyInviteEvent,
  type PickupEvent,
  type PlayerClass,
  type ShopState,
  type WeaponDef,
  pickupAmount,
  ITEMS,
  itemName,
} from '@ambar/shared';
import {
  addItem,
  addPepitas,
  addXp,
  getXp,
  getSkillLevels,
  upgradeSkill,
  consumeItem,
  ensureWallet,
  loadQuest,
  saveQuest,
  getCatalog,
  getInventory,
  getShopState,
  listRaidTargets,
  buyWorld,
  getWorldOf,
  loadPosition,
  savePosition,
  trade,
} from '../db.ts';
import {
  canEnterWorld,
  changeDefense,
  defenseOf,
  endInvasion,
  ensureWorld,
  invaderArrived,
  invaderOf,
  invasionMsLeft,
  inviteGuest,
  onWorldEvent,
  removeGuest,
  setGuestBuild,
  startInvasion,
  worldGuests,
  type RaidOutcome,
  type WorldEvent,
} from '../worlds.ts';
import { isAdmin, verifyToken } from '../auth.ts';
import { Creatures } from '../Creatures.ts';
import { parties, type PartyEvent } from '../Parties.ts';
import { Pickups } from '../Pickups.ts';

/** Envio da água simulada: o que mudou a cada WATER_SYNC_SECONDS e tudo a cada WATER_FULL_SYNC_SECONDS (s). */
const WATER_SYNC_SECONDS = 0.25;
const WATER_FULL_SYNC_SECONDS = 4;
import type { CreatureState } from '../schema/CreatureState.ts';
import { LayerState } from '../schema/LayerState.ts';
import { PlayerState } from '../schema/PlayerState.ts';

interface PositionSample {
  t: number;
  x: number;
  y: number;
  z: number;
}

/** Dados do jogador que só o servidor conhece (não vão para os clientes). */
interface PlayerRuntime {
  /** Tempo de simulação disponível (s). Impede acelerar o jogo enviando inputs demais. */
  budget: number;
  /** Inputs recebidos na janela de 1 s atual. */
  inputsThisSecond: number;
  /** Posições recentes, para compensação de lag ao validar ataques. */
  history: PositionSample[];
  /** Quando o próximo arremesso de pedra fica liberado (ms). */
  throwReadyAt: number;
  /** Progresso da missão principal (salvo no banco por nome). */
  quest: { progress: Record<string, number>; done: boolean };
  /** Qual missão da sequência está ativa. */
  questId: string;
  /** O progresso salvo já chegou do banco: antes disso nada conta (senão contaria de novo missão já paga). */
  questLoaded: boolean;
  /** Quando o servidor confere de novo os lugares de missão (ms). */
  questPlaceAt: number;
  /** Evita reenviar o aviso de troca de camada a cada tick enquanto o jogador está no portal. */
  portalSent: boolean;
  /** Mundo do jogador (camada), ou 0 se ainda não comprou: é para onde leva o portal "Meu mundo". */
  worldLayer: number;
  /** Quando o portal pode avisar de novo que falta comprar o mundo (ms). */
  portalHintAt: number;
  /** Há um pedido da lista de amigos em andamento. */
  guestBusy: boolean;
  /** Níveis das habilidades do jogador (ver shared/skills.ts). */
  skills: SkillLevels;
  /** Há um pedido de subir habilidade em andamento. */
  skillBusy: boolean;
  /** O jogador tem o arco de pedra no inventário (cache do inventário). */
  hasBow: boolean;
  /** Tipo de visão do jogador, salvo junto com a posição. */
  view: 'first' | 'third';
  /** Quando o próximo item consumível pode ser usado (ms). */
  itemReadyAt: number;
}

/** Pedra arremessada em voo (só o servidor decide onde ela bate). */
interface Projectile {
  id: number;
  owner: string;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  bornAt: number;
}

/**
 * Água simulada de cada camada quando a sala fecha (o último jogador saiu, ou um F5 de quem estava sozinho): a sala
 * seguinte continua dela. Sem isso o lago secava a cada recarga e levava minutos para encher de novo. Só some quando o
 * servidor reinicia.
 */
const keptWater = new Map<number, WaterSim>();

/** Uma instância de camada do mundo. Cada camada roda como sala própria. */
export class LayerRoom extends Room<{ state: LayerState }> {
  maxClients = MAX_CLIENTS_PER_LAYER;
  state = new LayerState();

  private level!: LevelLayout;
  private stopCustomWatch?: () => void;
  private waterTimer?: ReturnType<typeof setTimeout>;
  /** Água simulada da Camada 1 (nascentes, rios e lagos), e o que já foi mandado aos clientes. */
  private waterSim?: WaterSim;
  private waterMemory: WaterSyncMemory = { sig: '', mm: new Uint16Array(0) };
  private waterSyncIn = 0;
  private waterFullIn = 0;

  private stopParties?: () => void;
  private stopWorlds?: () => void;
  /** Há quanto tempo (ms) o invasor está junto do cofre. */
  private stealMs = 0;
  private raidSentAt = 0;

  onDispose() {
    if (this.waterSim) {
      keptWater.set(this.state.layerId, this.waterSim);
      setLiveWater(undefined);
    }
    this.stopCustomWatch?.();
    if (this.waterTimer) clearTimeout(this.waterTimer);
    this.stopParties?.();
    this.stopWorlds?.();
  }

  private runtime = new Map<string, PlayerRuntime>();
  /** Todas as árvores do mapa; `level.trees` só tem as que estão em pé (colisão). */
  private allTrees: NonNullable<LevelLayout['trees']> = [];
  private treeHits = new Map<string, number>();
  private felledTrees = new Set<string>();
  private projectiles: Projectile[] = [];
  private nextProjId = 1;
  private creatures?: Creatures;
  private pickups!: Pickups;

  /** Pede o relevo novo à thread (relief.ts) depois de `delay` ms e passa a usá-lo nesta sala quando ficar pronto. */
  private scheduleRelief(delay: number) {
    if (this.waterTimer) clearTimeout(this.waterTimer);
    this.waterTimer = setTimeout(() => {
      this.waterTimer = undefined;
      void refreshLayer1Relief().then(() => {
        markLag('aplicar o relevo da thread');
        const full = buildLayout(this.state.layerId, { deferRelief: true });
        if (full.heightmap) this.level.heightmap = full.heightmap;
        markLag('depois de aplicar o relevo da thread');
      });
    }, delay);
  }

  async onCreate(options: Partial<JoinOptions>) {
    const layerId = existingLayer(options.layerId);
    // Mundo de jogador: o mapa vem do banco na primeira vez que a sala abre.
    if (isWorldLayer(layerId) && !(await ensureWorld(layerId))) throw new Error('Esse mundo não existe.');
    this.state.layerId = layerId;
    // Sala nova com edições ainda sem relevo calculado: abre com o de antes e a thread entrega o novo.
    this.level = buildLayout(layerId, { deferRelief: true });
    if (layerId === 1 && layer1WaterPending()) this.scheduleRelief(0);
    this.setTrees(this.level.trees ?? []);
    this.pickups = new Pickups(this.level, this.state.pickups, this.state.players, (id, kind, size) =>
      this.collectPickup(id, kind, size),
    );
    this.pickups.sync(this.level.pickups ?? []);
    // Itens colocados no editor valem na hora: atualiza a colisão desta sala sem reiniciar.
    this.stopCustomWatch = onLayerCustomChange((changed) => {
      if (changed !== layerId) return;
      // Relevo ou água mudaram (corte, pincel de relevo, água pintada): o item vale na hora e o relevo de antes continua
      // até a thread do relevo (relief.ts) terminar a conta nova, pedida quando as edições param por
      // LAYER1_WATER_DEFER_MS. A sala não para enquanto isso.
      const fresh = buildLayout(layerId, { deferRelief: true });
      if (this.waterTimer) clearTimeout(this.waterTimer);
      this.waterTimer = undefined;
      if (layerId === 1 && layer1WaterPending()) this.scheduleRelief(LAYER1_WATER_DEFER_MS);
      this.level.rocks = fresh.rocks;
      this.level.pillars = fresh.pillars;
      this.setTrees(fresh.trees ?? []);
      this.level.mushrooms = fresh.mushrooms;
      this.level.solids = fresh.solids;
      this.level.terrain = fresh.terrain;
      if (fresh.heightmap) this.level.heightmap = fresh.heightmap;
      this.level.surfacePaint = fresh.surfacePaint; // pinceladas de Água são as nascentes da água simulada
      this.level.steps = fresh.steps;
      this.level.pieces = fresh.pieces;
      this.level.tunnels = fresh.tunnels;
      this.level.dug = fresh.dug; // cortes da Remover: a física passa a valer na hora, sem reiniciar
      this.level.sculpt = fresh.sculpt;
      this.level.pickups = fresh.pickups;
      this.level.portals = fresh.portals;
      this.pickups.sync(fresh.pickups ?? []);
      // Monstros escolhidos no editor: recria todos com a lista nova.
      // Só quando a lista mudou: refazer a cada pedra posta curaria todos eles.
      const same = JSON.stringify(this.level.creatures) === JSON.stringify(fresh.creatures);
      this.level.creatures = fresh.creatures;
      if (same) return;
      if (this.creatures) this.creatures.respawnAll();
      else if (fresh.creatures?.length) this.startCreatures();
    });

    if (CREATURE_LAYERS.includes(layerId) || this.level.creatures?.length) this.startCreatures();

    this.setPatchRate(TICK_MS);
    this.setSimulationInterval((deltaMs) => this.tick(deltaMs), TICK_MS);
    // Salva as posições a cada 10 s, para sobreviver a quedas do servidor.
    this.clock.setInterval(() => this.state.players.forEach((p, id) => this.persistPosition(id, p)), 10_000);

    // Zera o contador de mensagens a cada segundo.
    this.clock.setInterval(() => {
      for (const rt of this.runtime.values()) rt.inputsThisSecond = 0;
    }, 1000);

    this.onMessage(MSG.Input, (client, raw) => this.handleInput(client, raw));
    this.onMessage(MSG.Attack, (client, raw) => this.handleAttack(client, raw));
    this.onMessage(MSG.Spell, (client, raw) => this.handleSpell(client, raw));
    this.onMessage(MSG.View, (client, raw) => {
      const rt = this.runtime.get(client.sessionId);
      const view = (raw as { view?: unknown } | null)?.view;
      if (rt && (view === 'first' || view === 'third')) rt.view = view;
    });
    this.stopWorlds = onWorldEvent((e) => this.onWorldEvent(e));
    this.stopParties = parties.subscribe((e) => this.onPartyEvent(e));
    this.onMessage(MSG.PartyInvite, (client, raw) => this.handlePartyInvite(client, raw));
    this.onMessage(MSG.PartyAnswer, (client, raw) => {
      const player = this.state.players.get(client.sessionId);
      if (player) parties.answer(player.name, (raw as { accept?: unknown } | null)?.accept === true);
    });
    this.onMessage(MSG.PartyLeave, (client) => {
      const player = this.state.players.get(client.sessionId);
      if (player) parties.leave(player.name);
    });
    this.onMessage(MSG.UseItem, (client, raw) => void this.handleUseItem(client, raw));
    this.onMessage(MSG.InventoryGet, (client) => void this.sendInventory(client.sessionId));
    this.onMessage(MSG.Throw, (client, raw) => this.handleThrow(client, raw));
    this.onMessage(MSG.PickupTake, (client, raw) => {
      const key = typeof (raw as { key?: unknown })?.key === 'string' ? (raw as { key: string }).key : '';
      this.pickups.take(client.sessionId, key, Date.now());
    });
    this.onMessage(MSG.ShopOpen, (client) => void this.handleShopOpen(client));
    this.onMessage(MSG.ShopTrade, (client, raw) => void this.handleShopTrade(client, raw));
    this.onMessage(MSG.WorldBuy, (client) => void this.handleWorldBuy(client));
    this.onMessage(MSG.WorldEnter, (client, raw) => void this.handleWorldEnter(client, raw));
    this.onMessage(MSG.WorldGuest, (client, raw) => void this.handleWorldGuest(client, raw));
    this.onMessage(MSG.WorldDefense, (client, raw) => void this.handleWorldDefense(client, raw));
    this.onMessage(MSG.SkillUpgrade, (client, raw) => void this.handleSkillUpgrade(client, raw));
    this.onMessage(MSG.WorldInvade, (client, raw) => void this.handleWorldInvade(client, raw));
    this.onMessage(MSG.Teleport, (client, raw) => this.handleTeleport(client, raw));
  }

  /** Teletransporte de administrador: move o jogador para (x, z) sobre o chão. Outros jogadores são ignorados. */
  private handleTeleport(client: Client, raw: unknown) {
    const player = this.state.players.get(client.sessionId);
    if (!player || !isAdmin(player.name)) return;
    const target = parseTeleport(raw);
    if (!target) return;
    // Chão mais alto com vão para o corpo: sobre o que o editor construiu (groundHeight ali é o relevo sem as
    // pinceladas). O teto da Subterra é uma faixa de rocha "sem fim" (até 10 km): o topo dela não é chão.
    const spans = solidSpans(this.level, target.x, target.z);
    let floor = spans.length ? NaN : groundHeight(this.level, target.x, target.z);
    // Com altura pedida (ex.: um salão da Subterra), o chão livre mais perto dela; sem altura, o mais alto.
    const near = Number((raw as { y?: unknown }).y ?? NaN);
    for (let n = spans.length - 1; n >= 0; n--) {
      if (spans[n].hi >= MAX_STAND_Y) continue;
      const above = n + 1 < spans.length ? spans[n + 1].lo : Infinity;
      if (above - spans[n].hi >= PLAYER_HEIGHT) {
        if (!Number.isFinite(near)) {
          floor = spans[n].hi;
          break;
        }
        if (!(Math.abs(floor - near) <= Math.abs(spans[n].hi - near))) floor = spans[n].hi;
      }
    }
    // Coluna toda de rocha (parede da caverna): não há onde pôr o boneco.
    if (!Number.isFinite(floor)) return;
    player.x = target.x;
    player.z = target.z;
    player.y = floor;
    player.vy = 0;
    player.grounded = true;
  }

  /** Só entra quem tem token de conta válido (convidados só com ALLOW_GUESTS=1, para testes). */
  async onAuth(_client: Client, options: Partial<JoinOptions>): Promise<{ name: string }> {
    // Camada removida (aba antiga pedindo a 2 ou a 3): sem isto, abria outra sala da Camada 1, separada das demais.
    // Comparação estrita: "1" (texto) abriria outra sala da mesma camada, separada das demais.
    if (existingLayer(options?.layerId) !== options?.layerId) throw new Error('Essa camada não existe mais.');
    const name =
      verifyToken(options?.token) ??
      (process.env.ALLOW_GUESTS === '1' ? sanitizeName(options?.name, this.clients.length) : null);
    if (!name) throw new Error('Faça login para entrar.');
    if (isWorldLayer(options.layerId)) {
      const world = await ensureWorld(options.layerId);
      if (!world || !canEnterWorld(world, name)) throw new Error('Esse mundo está fechado.');
    }
    return { name };
  }

  async onJoin(client: Client, options: Partial<JoinOptions>) {
    const playerClass = isPlayerClass(options?.playerClass) ? options.playerClass : 'tracker';
    const def = CLASS_DEFS[playerClass];

    const player = new PlayerState();
    player.name =
      (client.auth as { name?: string } | undefined)?.name ?? sanitizeName(options?.name, this.clients.length);
    // Uma conta, uma sessão: a conexão mais antiga com o mesmo nome é encerrada (ex.: queda de rede seguida de reconexão).
    this.state.players.forEach((other, otherId) => {
      if (other.name !== player.name) return;
      this.clients.find((c) => c.sessionId === otherId)?.leave(KICKED_CODE);
    });
    player.playerClass = playerClass;
    player.maxHp = def.maxHp;
    player.maxEnergy = def.maxEnergy;
    player.hp = def.maxHp;
    player.energy = def.maxEnergy;
    const angle = Math.random() * Math.PI * 2;
    player.x = Math.cos(angle) * SPAWN_RADIUS * Math.random();
    player.z = Math.sin(angle) * SPAWN_RADIUS * Math.random();
    player.yaw = Math.random() * Math.PI * 2;
    const spawnX = player.x;
    const spawnZ = player.z;
    const spawnY = this.spawnFloor(spawnX, spawnZ);
    if (!Number.isFinite(player.y) || player.y < spawnY) player.y = spawnY;

    // Veio por um portal: nasce ao lado do portal que leva de volta, olhando para dentro da gruta.
    const arrival = this.portalArrival(options?.fromLayer);
    if (arrival) {
      player.x = arrival.x;
      player.z = arrival.z;
      // portalFloor: na sala da caverna da Camada 1 o chão é o piso do túnel, debaixo do morro.
      player.y = portalFloor(this.level, arrival.x, arrival.z, arrival.y);
      player.yaw = arrival.yaw;
    }

    // Volta para onde o jogador parou, se foi nesta mesma camada (e não chegou por portal).
    const worldOf = getWorldOf(player.name).catch(() => null);
    const saved = await loadPosition(player.name).catch(() => null);
    const worldLayer = (await worldOf)?.layerId ?? 0;
    if (
      !arrival &&
      saved &&
      saved.layerId === this.state.layerId &&
      Math.hypot(saved.x, saved.z) <= this.level.radius &&
      // Em cima do teto "sem fim" da Subterra (teletransporte antigo punha lá): volta ao nascimento.
      saved.y < MAX_STAND_Y &&
      !isBlockedGround(this.level, saved.x, saved.z, saved.y) &&
      // Parou debaixo d'água funda (ex.: caiu num corte no fundo do lago): volta ao nascimento em vez de ficar preso.
      (isUnderground(this.level, saved.x, saved.z, saved.y) ||
        !(saved.y < (waterSurfaceAt(this.level, saved.x, saved.z) ?? -Infinity) - SEA_WADE_DEPTH))
    ) {
      player.x = saved.x;
      player.y = saved.y;
      player.z = saved.z;
      player.yaw = saved.yaw;
      // Parou com o corpo dentro da rocha (atravessou a montanha, corte refeito no editor): sobe para o topo do chão
      // da mesma coluna; se nem lá fica livre, volta ao nascimento.
      if (bodyInRock(this.level, player.x, player.y, player.z)) {
        const top = walkFloor(this.level, player.x, player.z, 1e4);
        // Coluna toda de rocha (parede da Subterra) dá topo "sem fim": não vale.
        if (Number.isFinite(top) && top < MAX_STAND_Y && !bodyInRock(this.level, player.x, top, player.z)) {
          player.y = top;
        } else {
          player.x = spawnX;
          player.y = spawnY;
          player.z = spawnZ;
        }
      }
    }

    player.partyId = parties.partyOf(player.name);
    if (isWorldLayer(this.state.layerId) && invaderOf(this.state.layerId) === player.name) {
      player.invader = true;
      this.stealMs = 0;
      invaderArrived(this.state.layerId);
    }
    this.state.players.set(client.sessionId, player);
    this.runtime.set(client.sessionId, {
      budget: 0,
      inputsThisSecond: 0,
      history: [],
      throwReadyAt: 0,
      quest: { progress: {}, done: false },
      questId: MAIN_QUEST,
      questLoaded: false,
      questPlaceAt: 0,
      portalSent: false,
      worldLayer,
      portalHintAt: 0,
      guestBusy: false,
      skills: emptySkillLevels(),
      skillBusy: false,
      hasBow: false,
      view: saved?.view ?? 'third',
      itemReadyAt: 0,
    });
    // O cliente só registra os ouvintes depois de entrar: manda a visão salva com um pequeno atraso.
    this.clock.setTimeout(
      () => client.send(MSG.View, { view: this.runtime.get(client.sessionId)?.view ?? 'third' }),
      1500,
    );
    console.log(`[camada ${this.state.layerId}] ${player.name} (${def.name}) entrou (${this.clients.length})`);

    // Árvores já derrubadas: o cliente só registra os ouvintes depois de entrar, então manda com um pequeno atraso.
    this.clock.setTimeout(() => {
      const felled = [...this.felledTrees].map((k) => {
        const [x, z] = k.split(',').map(Number);
        return { x, z };
      });
      if (felled.length) client.send(MSG.TreeSync, { felled });
      if (this.waterSim)
        client.send(MSG.WaterSync, {
          sig: this.waterSim.grid.sig,
          full: true,
          data: encodeWaterSync(this.waterSim, undefined, true),
        } satisfies WaterSyncEvent);
    }, 1500);

    // A missão ativa é a primeira da sequência ainda não concluída (todas concluídas: mostra a última).
    void (async () => {
      let active = {
        id: QUEST_ORDER[QUEST_ORDER.length - 1],
        quest: { progress: {} as Record<string, number>, done: true },
      };
      for (const id of QUEST_ORDER) {
        const q = await loadQuest(player.name, id).catch(() => null);
        if (!q?.done) {
          active = { id, quest: q ?? { progress: {}, done: false } };
          break;
        }
        active = { id, quest: q };
      }
      const rt = this.runtime.get(client.sessionId);
      if (!rt) return;
      rt.questId = active.id;
      rt.quest = active.quest;
      rt.questLoaded = true;
      this.clock.setTimeout(() => this.sendQuest(client.sessionId), 1500);
    })();

    // Nível e XP do jogador: o nível vai no estado (todos veem), a XP só para ele.
    void getXp(player.name)
      .then((xp) => {
        player.level = levelForXp(xp);
        client.send(MSG.Xp, buildXpState(xp));
      })
      .catch((err) => console.error('[xp] falha ao carregar', err));

    void ensureWallet(player.name).then((pepitas) => client.send(MSG.Wallet, { pepitas }));
    void this.sendSkills(client).catch((err) => console.error('[habilidades] falha ao carregar', err));
    void getShopState(player.name)
      .then((s) => {
        const rt = this.runtime.get(client.sessionId);
        if (rt) rt.hasBow = s.inventory.some((i) => i.key === 'arco_pedra' && i.quantity > 0);
      })
      .catch(() => undefined);
  }

  onLeave(client: Client, code?: number) {
    const player = this.state.players.get(client.sessionId);
    if (player) this.persistPosition(client.sessionId, player);
    if (player?.invader) void this.finishRaid(client.sessionId, 'left');
    this.state.players.delete(client.sessionId);
    this.runtime.delete(client.sessionId);
    console.log(
      `[camada ${this.state.layerId}] ${player?.name ?? '?'} saiu (${this.clients.length}) código ${code ?? '?'}`,
    );
  }

  /**
   * Camada 1: avança a água simulada e manda aos clientes o que mudou (4 vezes por segundo) e tudo de tempos em
   * tempos (quem acabou de montar a grade nova também acerta). Relevo ou nascentes novos trocam a grade sem perder a
   * água que já correu.
   */
  private updateWater(dt: number) {
    const box = this.level.heightmap?.water;
    if (!box) {
      if (this.waterSim) setLiveWater(undefined);
      this.waterSim = undefined;
      return;
    }
    // Sala nova (a anterior fechou quando o último jogador saiu): continua a água de antes em vez de começar seca.
    if (!this.waterSim && keptWater.has(this.state.layerId)) {
      this.waterSim = keptWater.get(this.state.layerId);
      setLiveWater(this.waterSim);
      this.waterFullIn = 0;
    }
    if (!this.waterSim || waterSimGridStale(this.waterSim.grid, this.level)) {
      const grid = buildWaterSimGrid(this.level);
      if (!grid) return;
      if (this.waterSim) this.waterSim.setGrid(grid);
      else this.waterSim = new WaterSim(grid);
      setLiveWater(this.waterSim);
      this.waterFullIn = 0;
    }
    const t0 = performance.now();
    this.waterSim.advance(dt);
    const spent = performance.now() - t0;
    if (spent > 25) markLag(`água simulada ${Math.round(spent)} ms`);
    this.waterSyncIn -= dt;
    this.waterFullIn -= dt;
    if (this.waterSyncIn > 0) return;
    this.waterSyncIn = WATER_SYNC_SECONDS;
    const full = this.waterFullIn <= 0;
    if (full) this.waterFullIn = WATER_FULL_SYNC_SECONDS;
    const data = encodeWaterSync(this.waterSim, this.waterMemory, full);
    if (!full && !data.length) return;
    this.broadcast(MSG.WaterSync, { sig: this.waterSim.grid.sig, full, data } satisfies WaterSyncEvent);
  }

  private tick(deltaMs: number) {
    const dt = deltaMs / 1000;
    const now = Date.now();
    const cutoff = now - POSITION_HISTORY_MS;
    this.creatures?.update(dt, now);
    this.pickups.update(now);
    this.updateProjectiles(dt, now);
    this.updateWater(dt);
    if (isWorldLayer(this.state.layerId)) this.updateRaid(deltaMs, now);

    this.state.players.forEach((player, id) => {
      const rt = this.runtime.get(id);
      if (!rt) return;
      rt.budget = Math.min(rt.budget + dt, MAX_INPUT_BUDGET);

      if (player.alive) {
        player.energy = Math.min(player.maxEnergy, player.energy + ENERGY_REGEN_PER_SEC * dt);
        // Lava da Camada 1: máscara do mapa (lavaAt), só com os pés no chão (até 0,4 m acima do relevo).
        const onLava =
          (isUnderground(this.level, player.x, player.z, player.y) &&
            this.level.lavaPools.some((pool) => Math.hypot(player.x - pool.x, player.z - pool.z) <= pool.radius)) ||
          (this.state.layerId === 1 &&
            lavaAt(player.x, player.z) > 0 &&
            !isUnderground(this.level, player.x, player.z, player.y) &&
            player.y - groundHeight(this.level, player.x, player.z) < 0.4);
        if (onLava) this.applyDamage(id, LAVA_DAMAGE_PER_SEC * dt, 'lava');
      } else if (player.respawnAt > 0 && now >= player.respawnAt) {
        this.respawnPlayer(player);
      }

      this.checkQuestPlaces(id, player, rt, now);
      rt.history.push({ t: now, x: player.x, y: player.y, z: player.z });
      while (rt.history.length > 1 && rt.history[0].t < cutoff) rt.history.shift();
    });

    for (const client of this.clients) {
      const player = this.state.players.get(client.sessionId);
      const rt = this.runtime.get(client.sessionId);
      if (!player || !rt || !player.alive || rt.portalSent) continue;
      for (const portal of this.level.portals) {
        if (Math.hypot(player.x - portal.x, player.z - portal.z) <= portal.radius) {
          // "Meu mundo" leva cada um para o seu; sem mundo, o portal só avisa onde comprar.
          const target = portal.targetLayer === OWN_WORLD ? rt.worldLayer : portal.targetLayer;
          if (!target) {
            if (now >= rt.portalHintAt) {
              rt.portalHintAt = now + 8000;
              client.send(MSG.Notice, { text: 'Você ainda não tem um mundo. Compre o seu no mercador.' });
            }
            break;
          }
          rt.portalSent = true;
          // Atravessar o portal conta aqui, onde o servidor viu o jogador dentro dele (não ao entrar na outra sala).
          this.questProgress(client.sessionId, `portal${portal.targetLayer}`);
          client.send(MSG.LayerChange, { targetLayer: target } satisfies LayerChangeEvent);
          break;
        }
      }
    }
  }

  private handleInput(client: Client, raw: unknown) {
    const player = this.state.players.get(client.sessionId);
    const rt = this.runtime.get(client.sessionId);
    if (!player || !rt || !player.alive) return;

    const input = parseInput(raw);
    if (!input || input.seq <= player.lastSeq) return;

    rt.inputsThisSecond++;
    if (rt.inputsThisSecond > MAX_INPUTS_PER_SECOND) return;

    // O servidor nunca simula mais tempo do que o jogador realmente teve.
    const dt = Math.min(Math.max(input.dt, 0), rt.budget);
    rt.budget -= dt;

    const s: MoveState = {
      x: player.x,
      y: player.y,
      z: player.z,
      vy: player.vy,
      grounded: player.grounded,
      yaw: player.yaw,
      pitch: player.pitch,
      crouching: player.crouching,
    };
    applyInput(s, input, dt, this.level);

    player.x = s.x;
    player.y = s.y;
    player.z = s.z;
    player.vy = s.vy;
    player.grounded = s.grounded;
    player.crouching = !!s.crouching;
    player.yaw = s.yaw;
    player.pitch = s.pitch;
    player.lastSeq = input.seq;
    // Dano de queda: o pouso vem da física do servidor, nunca do cliente. Quem cai é o próprio "atacante" (no feed
    // aparece "fulano caiu").
    if (s.landed) {
      const hurt = fallDamage(s.landed) * player.maxHp;
      if (hurt >= 1) this.applyDamage(client.sessionId, hurt, client.sessionId);
    }
  }

  private handleAttack(client: Client, raw: unknown) {
    const player = this.state.players.get(client.sessionId);
    if (!player || !player.alive) return;
    const input = parseAttack(raw);
    if (!input) return;

    const now = Date.now();
    if (now < player.attackReadyAt) return;
    const cls = CLASS_DEFS[player.playerClass as PlayerClass];
    if (!cls) return;

    const bow = !!this.runtime.get(client.sessionId)?.hasBow && player.playerClass === 'tracker';
    const weapon = input.tool === 'axe' ? AXE_WEAPON : bow ? BOW_WEAPON : cls.weapon;
    player.attackReadyAt = now + weapon.cooldownMs;
    player.yaw = input.yaw % (Math.PI * 2);
    player.pitch = Math.min(MAX_PITCH, Math.max(-MAX_PITCH, input.pitch));

    const targetTime = now - this.rewindMs(input.rttMs);
    if (weapon.kind === 'melee') {
      this.resolveMelee(client.sessionId, player, weapon, targetTime, input.tool === 'axe');
    } else {
      this.resolveHitscan(client.sessionId, player, weapon, targetTime, false);
    }
  }

  /** Conjura uma magia: mesma regra das habilidades (recarga, energia), igual para todas as classes. */
  private handleSpell(client: Client, raw: unknown) {
    const player = this.state.players.get(client.sessionId);
    if (!player || !player.alive) return;
    const input = parseSpell(raw);
    if (!input) return;

    const spell = SPELLS[input.slot - 1];
    const readyField = (['spell1ReadyAt', 'spell2ReadyAt', 'spell3ReadyAt', 'spell4ReadyAt'] as const)[input.slot - 1];

    const now = Date.now();
    if (now < player[readyField]) return;
    if (player.energy < spell.energyCost) return;

    player.yaw = input.yaw % (Math.PI * 2);
    player.pitch = Math.min(MAX_PITCH, Math.max(-MAX_PITCH, input.pitch));
    player.energy -= spell.energyCost;
    player[readyField] = now + spell.cooldownMs;

    // Habilidade da magia: mais dano conforme o nível (o cooldown e a energia não mudam).
    const level = this.runtime.get(client.sessionId)?.skills[spell.id] ?? 0;
    const mult = skillDamageMult(level);
    const boosted = mult > 1 ? { ...spell, damage: Math.round(spell.damage * mult) } : spell;
    this.resolveSpell(client.sessionId, player, boosted, this.rewindMs(input.rttMs));
  }

  /**
   * Aplica o dano da magia e manda o efeito para todos. Tiros usam a mesma checagem com rebobinagem
   * das armas; a Bola de Fogo causa dano só quando chega (depois do voo); a Nova atinge quem está perto.
   */
  private resolveSpell(id: string, player: PlayerState, spell: SpellDef, rewindMs: number) {
    const fwd = forwardVector(player.yaw, 0);
    // Mão do conjurador (visual): um pouco à frente e abaixo dos olhos.
    const ox = player.x + fwd.x * 0.5;
    const oy = player.y + eyeHeight(player) - 0.35;
    const oz = player.z + fwd.z * 0.5;
    const fx: SpellFxEvent = { spell: spell.id, casterId: id, ox, oy, oz, ex: ox, ey: oy, ez: oz };

    switch (spell.id) {
      case 'spark':
      case 'lightning': {
        // Tiro na linha de mira: para no primeiro alvo (ou no alcance). O Trovão é igual, mas de mais dano.
        const dir = forwardVector(player.yaw, player.pitch);
        const dist = this.resolveHitscan(
          id,
          player,
          { range: spell.range, damage: spell.damage, freezeMs: spell.freezeMs },
          Date.now() - rewindMs,
          false,
        );
        const len = dist ?? spell.range;
        const eye = { x: player.x, y: player.y + eyeHeight(player), z: player.z };
        fx.ex = eye.x + dir.x * len;
        fx.ey = eye.y + dir.y * len;
        fx.ez = eye.z + dir.z * len;
        break;
      }
      case 'fireball': {
        // Voa para onde a mira aponta e explode no primeiro inimigo, rocha ou chão do caminho (ou no fim do alcance).
        const dir = forwardVector(player.yaw, player.pitch);
        const eye = { x: player.x, y: player.y + eyeHeight(player), z: player.z };
        const target = this.targetsOnRay(id, eye, dir, spell.range, Date.now() - rewindMs)[0]?.dist;
        const scene = raySceneHit(this.level, eye, dir, target ?? spell.range);
        // Um pouco antes da parede ou do chão: a explosão não fica enterrada.
        const len = scene !== null ? Math.max(0, scene - 0.3) : (target ?? spell.range);
        const at = { x: eye.x + dir.x * len, y: eye.y + dir.y * len, z: eye.z + dir.z * len };
        fx.ex = at.x;
        fx.ey = at.y;
        fx.ez = at.z;
        const flight = spellFlightMs(spell, Math.hypot(fx.ex - ox, fx.ey - oy, fx.ez - oz));
        this.clock.setTimeout(() => this.explodeAt(id, at, spell.radius, spell.damage), flight);
        break;
      }
      case 'nova':
        // Pulso ao redor do conjurador: o efeito sai do chão onde ele está.
        fx.ox = fx.ex = player.x;
        fx.oy = fx.ey = player.y + 0.1;
        fx.oz = fx.ez = player.z;
        this.damageInRadius(id, player.x, player.z, spell.radius, spell.damage);
        this.pushInRadius(id, player.x, player.z, spell.radius, spell.knockback);
        break;
    }

    this.broadcast(MSG.SpellFx, fx);
  }

  /** Quanto rebobinar o histórico dos alvos (metade do ping + atraso de interpolação do cliente). */
  private rewindMs(rttMs: number): number {
    return Math.min(LAG_COMPENSATION_MAX_MS, Math.max(0, rttMs / 2 + INTERPOLATION_DELAY_MS));
  }

  private resolveMelee(
    attackerId: string,
    attacker: PlayerState,
    weapon: WeaponDef,
    targetTime: number,
    chop: boolean,
  ) {
    const halfAngle = (weapon.arcDeg * Math.PI) / 360;
    let bestId: string | null = null;
    let bestDist = Infinity;

    this.state.players.forEach((target, id) => {
      if (id === attackerId || !target.alive || this.isAlly(attackerId, id)) return;
      const pos = this.positionAt(id, targetTime);
      if (!pos) return;
      if (!withinMeleeArc(attacker.x, attacker.z, attacker.yaw, pos.x, pos.z, weapon.range, halfAngle)) return;
      const dist = Math.hypot(pos.x - attacker.x, pos.z - attacker.z);
      if (dist < bestDist) {
        bestDist = dist;
        bestId = id;
      }
    });

    // Criaturas também levam golpe (sem rebobinar o tempo: elas andam devagar).
    let bestCreature: string | null = null;
    let bestCreatureDist = bestDist;
    this.state.creatures.forEach((c, cid) => {
      if (!c.alive) return;
      if (!withinMeleeArc(attacker.x, attacker.z, attacker.yaw, c.x, c.z, weapon.range, halfAngle)) return;
      const dist = Math.hypot(c.x - attacker.x, c.z - attacker.z);
      if (dist < bestCreatureDist) {
        bestCreatureDist = dist;
        bestCreature = cid;
      }
    });

    if (bestCreature) this.hurtCreature(bestCreature, weapon.damage, attackerId);
    else if (bestId) this.applyDamage(bestId, weapon.damage, attackerId);
    else if (chop) this.cutTree(attackerId, attacker);
  }

  private treeKey(x: number, z: number) {
    return `${x},${z}`;
  }

  /** Atualiza a lista de árvores; as já derrubadas continuam sem colisão. */
  private setTrees(trees: NonNullable<LevelLayout['trees']>) {
    this.allTrees = trees;
    this.level.trees = trees.filter((t) => !this.felledTrees.has(this.treeKey(t.x, t.z)));
  }

  /** Golpe do jogador na árvore à frente (se nada mais foi atingido). Na quinta pancada ela cai. */
  private cutTree(attackerId: string, attacker: PlayerState) {
    let best: (typeof this.allTrees)[number] | null = null;
    let bestDist = Infinity;
    for (const t of this.level.trees ?? []) {
      const d = Math.hypot(t.x - attacker.x, t.z - attacker.z);
      if (d > t.radius + TREE_CUT_RANGE) continue;
      if (!withinMeleeArc(attacker.x, attacker.z, attacker.yaw, t.x, t.z, t.radius + TREE_CUT_RANGE, Math.PI / 3))
        continue;
      if (d < bestDist) {
        bestDist = d;
        best = t;
      }
    }
    if (!best) return;
    const key = this.treeKey(best.x, best.z);
    const hits = (this.treeHits.get(key) ?? 0) + 1;
    if (hits < TREE_HITS_TO_FELL) {
      this.treeHits.set(key, hits);
      this.broadcast(MSG.TreeHit, { x: best.x, z: best.z });
      return;
    }
    this.treeHits.delete(key);
    this.felledTrees.add(key);
    this.setTrees(this.allTrees);
    this.broadcast(MSG.TreeFelled, { x: best.x, z: best.z, yaw: Math.atan2(best.x - attacker.x, best.z - attacker.z) });
    this.questProgress(attackerId, 'trees');
    this.grantXp(attackerId, XP_REWARDS.tree, 'tree');
    // A madeira vai direto para o inventário de quem derrubou.
    void addItem(attacker.name, 'wood', 2)
      .then(() => this.sendInventory(attackerId))
      .catch((err) => console.error('[inventário] falha ao dar madeira', err));
    const { x, z } = best;
    this.clock.setTimeout(() => {
      this.felledTrees.delete(key);
      this.setTrees(this.allTrees);
      this.broadcast(MSG.TreeGrown, { x, z });
    }, TREE_RESPAWN_MS);
  }

  /** Os dois jogadores estão na mesma equipe (quem não é jogador, como a lava, nunca é aliado). */
  private isAlly(aId: string, bId: string): boolean {
    if (aId === bId) return false;
    const a = this.state.players.get(aId);
    const b = this.state.players.get(bId);
    // Num mundo de jogador há dois lados: quem mora (dono e amigos) e o invasor. A equipe não conta.
    if (isWorldLayer(this.state.layerId)) return !!a && !!b && a.invader === b.invader;
    return !!a && !!b && a.partyId !== '' && a.partyId === b.partyId;
  }

  private clientOf(sessionId: string): Client | undefined {
    return this.clients.find((c) => c.sessionId === sessionId);
  }

  private clientByName(name: string): Client | undefined {
    const id = [...this.state.players.entries()].find(([, p]) => p.name.toLowerCase() === name.toLowerCase())?.[0];
    return this.clients.find((c) => c.sessionId === id);
  }

  /** Eventos do registro de equipes: atualiza quem está nesta sala e entrega convites e avisos. */
  private onPartyEvent(e: PartyEvent) {
    if (e.type === 'changed') {
      this.state.players.forEach((p) => {
        if (e.names.some((n) => n.toLowerCase() === p.name.toLowerCase())) p.partyId = parties.partyOf(p.name);
      });
    } else if (e.type === 'invite') {
      this.clientByName(e.to)?.send(MSG.PartyInvited, { from: e.from } satisfies PartyInviteEvent);
    } else {
      this.clientByName(e.to)?.send(MSG.PartyInfo, { text: e.text } satisfies PartyInfoEvent);
    }
  }

  /** Convida o jogador na mira para a equipe. */
  private handlePartyInvite(client: Client, raw: unknown) {
    const player = this.state.players.get(client.sessionId);
    const input = parseThrow(raw); // mesma forma: { yaw, pitch }
    if (!player || !player.alive || !input) return;
    player.yaw = input.yaw % (Math.PI * 2);
    player.pitch = Math.min(MAX_PITCH, Math.max(-MAX_PITCH, input.pitch));
    const targetId = this.aimedPlayerId(client.sessionId, player, PARTY_INVITE_RANGE);
    const target = targetId ? this.state.players.get(targetId) : undefined;
    const reply = (text: string) => client.send(MSG.PartyInfo, { text } satisfies PartyInfoEvent);
    if (!target) return reply('Mire em um jogador (até 25 m) para convidar.');
    const error = parties.invite(player.name, target.name);
    reply(error ?? `Convite enviado a ${target.name}.`);
  }

  /** Usa um consumível do inventário (por ora, o Tônico de Energia). O servidor confere que o jogador o tem. */
  private async handleUseItem(client: Client, raw: unknown) {
    const player = this.state.players.get(client.sessionId);
    const rt = this.runtime.get(client.sessionId);
    const item = (raw as { item?: unknown } | null)?.item;
    if (!player || !rt || !player.alive || item !== 'energy_tonic') return;
    const now = Date.now();
    if (now < rt.itemReadyAt || player.energy >= player.maxEnergy) return;
    rt.itemReadyAt = now + TONIC_COOLDOWN_MS;
    if (!(await consumeItem(player.name, item).catch(() => false))) return;
    player.energy = Math.min(player.maxEnergy, player.energy + TONIC_ENERGY);
    await this.sendInventory(client.sessionId);
  }

  /** O jogador pegou um coletável: o item vai direto para o inventário. */
  private collectPickup(sessionId: string, kind: string, size: string) {
    const player = this.state.players.get(sessionId);
    const client = this.clients.find((c) => c.sessionId === sessionId);
    const def = PICKUPS[kind];
    if (!player || !client || !def) return;
    const quantity = pickupAmount(kind, size);
    client.send(MSG.PickupGot, { kind, label: def.label, quantity } satisfies PickupEvent);
    this.questProgress(sessionId, 'collect');
    this.questProgress(sessionId, `collect_${kind}`);
    this.grantXp(sessionId, XP_REWARDS.pickup, 'pickup');
    void addItem(player.name, kind, quantity)
      .then(() => this.sendInventory(sessionId))
      .catch((err) => console.error('[inventário] falha ao dar coletável', err));
  }

  private async sendInventory(sessionId: string) {
    const player = this.state.players.get(sessionId);
    const client = this.clients.find((c) => c.sessionId === sessionId);
    if (!player || !client) return;
    const [items, pepitas] = await Promise.all([
      getInventory(player.name).catch(() => []),
      ensureWallet(player.name).catch(() => 0),
    ]);
    // Ordem do catálogo; itens fora dele (chaves antigas) vão para o fim.
    const order = Object.keys(ITEMS);
    const rank = (key: string) => (order.includes(key) ? order.indexOf(key) : order.length);
    client.send(MSG.Inventory, {
      items: items
        .sort((a, b) => rank(a.key) - rank(b.key))
        .map((i) => ({ key: i.key, name: itemName(i.key), quantity: i.quantity })),
      pepitas,
    } satisfies InventoryState);
  }

  private sendQuest(sessionId: string, justMarked?: string) {
    const rt = this.runtime.get(sessionId);
    const client = this.clients.find((c) => c.sessionId === sessionId);
    if (!rt || !client) return;
    client.send(MSG.Quest, buildQuestState(QUESTS[rt.questId], rt.quest.progress, rt.quest.done, justMarked));
  }

  /**
   * Lugares de missão: a posição é a que o próprio servidor simulou, então o cliente não tem como dizer "cheguei".
   * Conferido a cada QUEST_PLACE_CHECK_MS por jogador vivo.
   */
  private checkQuestPlaces(sessionId: string, player: PlayerState, rt: PlayerRuntime, now: number) {
    if (now < rt.questPlaceAt || !rt.questLoaded || rt.quest.done || !player.alive) return;
    rt.questPlaceAt = now + QUEST_PLACE_CHECK_MS;
    const def = QUESTS[rt.questId];
    for (const hit of questPlaceHits(def, rt.quest.progress, this.state.layerId, player.x, player.y, player.z)) {
      if (this.questProgress(sessionId, hit.key, hit.mark)) this.grantXp(sessionId, XP_REWARDS.explore, 'explore');
    }
  }

  /**
   * Soma 1 ao objetivo da missão do jogador; ao completar todos, paga a recompensa. Devolve true se avançou.
   * `mark` (salão ou bioma visitado) conta uma vez só: fica no progresso salvo.
   */
  private questProgress(sessionId: string, key: string, mark?: string): boolean {
    const rt = this.runtime.get(sessionId);
    const player = this.state.players.get(sessionId);
    if (!rt || !player || !rt.questLoaded || rt.quest.done) return false;
    const questId = rt.questId;
    const def = QUESTS[questId];
    const obj = def.objectives.find((o) => o.key === key);
    if (!obj || (rt.quest.progress[key] ?? 0) >= obj.target) return false;
    if (mark) {
      if (rt.quest.progress[mark]) return false;
      rt.quest.progress[mark] = 1;
    }
    rt.quest.progress[key] = Math.min(obj.target, (rt.quest.progress[key] ?? 0) + 1);
    const complete = def.objectives.every((o) => (rt.quest.progress[o.key] ?? 0) >= o.target);
    if (complete) rt.quest.done = true;
    void saveQuest(player.name, questId, rt.quest.progress, rt.quest.done).catch((err) =>
      console.error('[missão] falha ao salvar', err),
    );
    this.sendQuest(sessionId, mark);
    if (complete) {
      const client = this.clients.find((c) => c.sessionId === sessionId);
      void addPepitas(player.name, def.reward).then((pepitas) => client?.send(MSG.Wallet, { pepitas }));
      this.grantXp(sessionId, def.xp, 'quest');
      // Depois de mostrar a conclusão, começa a próxima missão da sequência (se houver).
      const next = QUEST_ORDER[QUEST_ORDER.indexOf(questId) + 1];
      if (next) {
        this.clock.setTimeout(() => {
          const current = this.runtime.get(sessionId);
          if (!current || current.questId !== questId) return;
          current.questId = next;
          current.quest = { progress: {}, done: false };
          current.questPlaceAt = 0;
          this.sendQuest(sessionId);
        }, 4000);
      }
    }
    return true;
  }

  /** Dá XP ao jogador: soma no banco, atualiza o nível (visível a todos) e avisa o dono. */
  private grantXp(sessionId: string, amount: number, reason: XpReason) {
    const player = this.state.players.get(sessionId);
    if (!player || amount <= 0) return;
    const name = player.name;
    void addXp(name, amount)
      .then((xp) => {
        const current = this.state.players.get(sessionId);
        if (!current || current.name !== name) return; // saiu enquanto salvava
        current.level = levelForXp(xp);
        this.clients.find((c) => c.sessionId === sessionId)?.send(MSG.Xp, buildXpState(xp, amount, reason));
      })
      .catch((err) => console.error('[xp] falha ao salvar', err));
  }

  private handleThrow(client: Client, raw: unknown) {
    const player = this.state.players.get(client.sessionId);
    const rt = this.runtime.get(client.sessionId);
    if (!player || !rt || !player.alive) return;
    const input = parseThrow(raw);
    if (!input) return;
    const now = Date.now();
    if (now < rt.throwReadyAt || player.energy < THROW_ENERGY_COST) return;
    rt.throwReadyAt = now + THROW_COOLDOWN_MS;
    player.energy -= THROW_ENERGY_COST;
    player.yaw = input.yaw % (Math.PI * 2);
    player.pitch = Math.min(MAX_PITCH, Math.max(-MAX_PITCH, input.pitch));

    const dir = forwardVector(player.yaw, player.pitch);
    const p: Projectile = {
      id: this.nextProjId++,
      owner: client.sessionId,
      x: player.x + dir.x * 0.6,
      y: player.y + eyeHeight(player) - 0.2,
      z: player.z + dir.z * 0.6,
      vx: dir.x * THROW_SPEED,
      vy: dir.y * THROW_SPEED,
      vz: dir.z * THROW_SPEED,
      bornAt: now,
    };
    this.projectiles.push(p);
    this.broadcast(MSG.ProjSpawn, {
      id: p.id,
      owner: p.owner,
      x: p.x,
      y: p.y,
      z: p.z,
      vx: p.vx,
      vy: p.vy,
      vz: p.vz,
    });
  }

  /** Move as pedras em voo (em 4 subpassos, para não atravessar nada) e resolve as batidas. */
  private updateProjectiles(dt: number, now: number) {
    if (this.projectiles.length === 0) return;
    const ceiling = LAYER_CEILING;
    const alive: Projectile[] = [];
    for (const p of this.projectiles) {
      let hit: { id: string; creature: boolean } | null = null;
      let impact = now - p.bornAt > THROW_MAX_LIFE_MS;
      for (let i = 0; i < 4 && !impact; i++) {
        stepProjectile(p, dt / 4, THROW_GRAVITY);
        hit = this.projectileTarget(p);
        impact = hit !== null || this.projectileBlocked(p, ceiling);
      }
      if (!impact) {
        alive.push(p);
        continue;
      }
      this.explodeProjectile(p, hit);
    }
    this.projectiles = alive;
  }

  private projectileBlocked(p: Projectile, ceiling: number): boolean {
    if (p.y > ceiling) return true;
    // Debaixo do relevo: na caverna, na descida e na Subterra a pedra voa pelo vão e só para na rocha.
    if (p.y <= groundHeight(this.level, p.x, p.z)) return pointSolid(this.level, p.x, p.y, p.z);
    const [cx, cz] = worldToCell(p.x, p.z);
    if (!this.level.openCells.has(cellKey(cx, cz))) return true;
    const colliders = [...this.level.rocks, ...this.level.pillars, ...(this.level.trees ?? [])];
    for (const c of colliders) {
      if (Math.hypot(p.x - c.x, p.z - c.z) > c.radius + THROW_RADIUS) continue;
      const base = groundHeight(this.level, c.x, c.z) + (c.y ?? 0);
      if (p.y >= base && p.y <= base + c.height) return true;
    }
    return false;
  }

  private projectileTarget(p: Projectile): { id: string; creature: boolean } | null {
    let found: { id: string; creature: boolean } | null = null;
    this.state.players.forEach((t, id) => {
      if (found || id === p.owner || !t.alive || this.isAlly(p.owner, id)) return;
      if (bodyDistance(p, this.playerBody(t)) <= THROW_RADIUS) found = { id, creature: false };
    });
    this.state.creatures.forEach((c, cid) => {
      if (found || !c.alive) return;
      if (bodyDistance(p, this.creatureBody(c)) <= THROW_RADIUS) found = { id: cid, creature: true };
    });
    return found;
  }

  /** A pedra bateu: dano total em quem foi atingido e metade em quem está por perto. */
  private explodeProjectile(p: Projectile, direct: { id: string; creature: boolean } | null) {
    this.state.players.forEach((t, id) => {
      if (id === p.owner || !t.alive) return;
      const near = Math.hypot(p.x - t.x, p.y - (t.y + bodyHeight(t) / 2), p.z - t.z) <= THROW_BLAST_RADIUS;
      if (direct?.id === id && !direct.creature) this.applyDamage(id, THROW_DAMAGE, p.owner);
      else if (near) this.applyDamage(id, THROW_DAMAGE / 2, p.owner);
    });
    this.state.creatures.forEach((c, cid) => {
      if (!c.alive) return;
      const near =
        Math.hypot(p.x - c.x, p.y - (c.y + this.creatureBody(c).height / 2), p.z - c.z) <= THROW_BLAST_RADIUS;
      if (direct?.id === cid && direct.creature) {
        this.hurtCreature(cid, THROW_DAMAGE, p.owner);
        if (!isWorldLayer(this.state.layerId)) {
          this.questProgress(p.owner, 'rockHits');
          this.grantXp(p.owner, XP_REWARDS.rockHit, 'rockHit');
        }
      } else if (near) this.hurtCreature(cid, THROW_DAMAGE / 2, p.owner);
    });
    this.broadcast(MSG.ProjImpact, { id: p.id, x: p.x, y: p.y, z: p.z, hit: direct !== null });
  }

  /** Liga os monstros desta sala (os do editor, ou os sorteados). */
  private startCreatures() {
    const world = isWorldLayer(this.state.layerId);
    this.creatures = new Creatures(
      this.level,
      this.state.creatures,
      this.state.players,
      (id, dmg, by) => this.applyDamage(id, dmg, world ? 'defense' : by),
      (p) => !world || p.invader,
      (c, p) => this.towerShot(c, p),
    );
    this.creatures.spawn();
  }

  /** Tiro da torre no jogador: falso se há rocha, parede ou árvore no caminho. */
  private towerShot(c: CreatureState, p: PlayerState): boolean {
    const from = { x: c.x, y: c.y + this.creatureBody(c).height * 0.9, z: c.z };
    const to = { x: p.x, y: p.y + bodyHeight(p) * 0.6, z: p.z };
    const d = Math.hypot(to.x - from.x, to.y - from.y, to.z - from.z) || 1;
    const dir = { x: (to.x - from.x) / d, y: (to.y - from.y) / d, z: (to.z - from.z) / d };
    if (raySceneHit(this.level, from, dir, d) !== null) return false;
    this.broadcast(MSG.SpellFx, {
      spell: 'spark',
      casterId: '',
      ox: from.x,
      oy: from.y,
      oz: from.z,
      ex: to.x,
      ey: to.y,
      ez: to.z,
    } satisfies SpellFxEvent);
    return true;
  }

  private hurtCreature(creatureId: string, amount: number, attackerId: string) {
    const world = isWorldLayer(this.state.layerId);
    // Defesas do mundo: só o invasor as fere.
    if (world && !this.state.players.get(attackerId)?.invader) return;
    const c = this.state.creatures.get(creatureId);
    const wasAlive = !!c?.alive;
    const killed = this.creatures?.hurt(creatureId, amount, attackerId, Date.now()) ?? false;
    if (c && wasAlive && this.state.players.has(attackerId)) {
      this.sendHit(attackerId, {
        x: c.x,
        y: c.y + this.creatureBody(c).height / 2,
        z: c.z,
        amount: Math.round(amount),
        kill: killed,
        creature: true,
      });
    }
    // Quem deu o golpe final ganha a XP e o progresso de caça.
    // Nos mundos não: duas contas combinadas fariam XP sem fim.
    if (killed && !world && this.state.players.has(attackerId)) {
      this.questProgress(attackerId, 'creatureKills');
      this.grantXp(attackerId, XP_REWARDS.creature, 'creature');
    }
  }

  /** Corpo de um jogador para acertos (cilindro dos pés à cabeça); `pos` = posição rebobinada. */
  private playerBody(p: PlayerState, pos: Vec3 = p): Body {
    return { x: pos.x, y: pos.y, z: pos.z, radius: PLAYER_HIT_RADIUS, height: bodyHeight(p) };
  }

  /** Corpo de uma criatura para acertos: o tamanho do modelo que o jogador vê. */
  private creatureBody(c: { x: number; y: number; z: number; kind: string; scale: number }): Body {
    return { x: c.x, y: c.y, z: c.z, ...creatureBody(c.kind, c.scale) };
  }

  /** Inimigos e criaturas que um tiro atravessa, do mais perto ao mais longe. */
  private targetsOnRay(attackerId: string, origin: Vec3, dir: Vec3, range: number, targetTime: number) {
    const all: { id: string; dist: number; creature: boolean }[] = [];
    this.state.players.forEach((target, id) => {
      if (id === attackerId || !target.alive || this.isAlly(attackerId, id)) return;
      const pos = this.positionAt(id, targetTime);
      if (!pos) return;
      const dist = rayBodyHit(origin, dir, this.playerBody(target, pos), range);
      if (dist !== null) all.push({ id, dist, creature: false });
    });
    this.state.creatures.forEach((c, id) => {
      if (!c.alive) return;
      const dist = rayBodyHit(origin, dir, this.creatureBody(c), range);
      if (dist !== null) all.push({ id, dist, creature: true });
    });
    return all.sort((a, b) => a.dist - b.dist);
  }

  private resolveHitscan(
    attackerId: string,
    attacker: PlayerState,
    weapon: { range: number; damage: number; freezeMs?: number },
    targetTime: number,
    pierce: boolean,
  ): number | null {
    const origin = { x: attacker.x, y: attacker.y + eyeHeight(attacker), z: attacker.z };
    const dir = forwardVector(attacker.yaw, attacker.pitch);
    const all = this.targetsOnRay(attackerId, origin, dir, weapon.range, targetTime);
    if (all.length === 0) return null;
    const apply = (h: { id: string; creature: boolean }) => {
      if (h.creature) {
        this.hurtCreature(h.id, weapon.damage, attackerId);
        if (weapon.freezeMs) this.creatures?.freeze(h.id, Date.now() + weapon.freezeMs);
      } else {
        this.applyDamage(h.id, weapon.damage, attackerId);
      }
    };
    if (pierce) {
      for (const hit of all) apply(hit);
    } else {
      apply(all[0]);
    }
    return all[0].dist; // o mais próximo: onde o efeito visual para
  }

  /** Jogador mais próximo na linha de mira (dentro do alcance), ou null. */
  private aimedPlayerId(selfId: string, player: PlayerState, range: number): string | null {
    const origin = { x: player.x, y: player.y + eyeHeight(player), z: player.z };
    const dir = forwardVector(player.yaw, player.pitch);
    let bestId: string | null = null;
    let bestDist = Infinity;
    this.state.players.forEach((other, otherId) => {
      if (otherId === selfId || !other.alive || this.isAlly(selfId, otherId)) return;
      const dist = rayBodyHit(origin, dir, this.playerBody(other), range);
      if (dist !== null && dist < bestDist) {
        bestDist = dist;
        bestId = otherId;
      }
    });
    return bestId;
  }

  /** Dano em área (jogadores e criaturas, menos quem lançou). `onHit` roda para cada jogador atingido. */
  private damageInRadius(
    ownerId: string,
    x: number,
    z: number,
    radius: number,
    damage: number,
    onHit?: (target: PlayerState) => void,
  ) {
    this.state.players.forEach((other, otherId) => {
      if (otherId === ownerId || !other.alive || this.isAlly(ownerId, otherId)) return;
      if (Math.hypot(other.x - x, other.z - z) > radius) return;
      onHit?.(other);
      this.applyDamage(otherId, damage, ownerId);
    });
    this.state.creatures.forEach((c, cid) => {
      if (c.alive && Math.hypot(c.x - x, c.z - z) <= radius) this.hurtCreature(cid, damage, ownerId);
    });
  }

  /** Explosão num ponto: atinge quem tem o corpo a até `radius` m dele, contando a altura. */
  private explodeAt(ownerId: string, at: Vec3, radius: number, damage: number) {
    this.state.players.forEach((other, otherId) => {
      if (otherId === ownerId || !other.alive || this.isAlly(ownerId, otherId)) return;
      if (bodyDistance(at, this.playerBody(other)) <= radius) this.applyDamage(otherId, damage, ownerId);
    });
    this.state.creatures.forEach((c, cid) => {
      if (c.alive && bodyDistance(at, this.creatureBody(c)) <= radius) this.hurtCreature(cid, damage, ownerId);
    });
  }

  /**
   * Empurra para longe do ponto (x, z) os inimigos e as criaturas da área, sem causar dano.
   * O jogador empurrado é corrigido pelo servidor, como qualquer posição nova.
   */
  private pushInRadius(ownerId: string, x: number, z: number, radius: number, dist: number) {
    if (dist <= 0) return;
    this.state.players.forEach((other, otherId) => {
      if (otherId === ownerId || !other.alive || this.isAlly(ownerId, otherId)) return;
      const dx = other.x - x;
      const dz = other.z - z;
      const d = Math.hypot(dx, dz);
      if (d > radius) return;
      const ux = d > 0.01 ? dx / d : 1;
      const uz = d > 0.01 ? dz / d : 0;
      const tmp: MoveState = {
        x: other.x + ux * dist,
        y: other.y,
        z: other.z + uz * dist,
        vy: other.vy,
        grounded: other.grounded,
        yaw: other.yaw,
        pitch: other.pitch,
      };
      resolveCollisions(tmp, this.level);
      other.x = tmp.x;
      other.z = tmp.z;
    });
    this.state.creatures.forEach((c, cid) => {
      if (c.alive && Math.hypot(c.x - x, c.z - z) <= radius) this.creatures?.knockback(cid, x, z, dist);
    });
  }

  /** Posição interpolada de um jogador num instante passado, usando o histórico guardado no tick(). */
  private positionAt(id: string, t: number): { x: number; y: number; z: number } | null {
    const player = this.state.players.get(id);
    if (!player) return null;
    const history = this.runtime.get(id)?.history ?? [];
    if (history.length === 0) return { x: player.x, y: player.y, z: player.z };

    const first = history[0];
    if (t <= first.t) return first;
    const last = history[history.length - 1];
    if (t >= last.t) return { x: player.x, y: player.y, z: player.z };

    for (let i = 0; i < history.length - 1; i++) {
      const a = history[i];
      const b = history[i + 1];
      if (t >= a.t && t <= b.t) {
        const span = b.t - a.t;
        const k = span > 0 ? (t - a.t) / span : 0;
        return { x: a.x + (b.x - a.x) * k, y: a.y + (b.y - a.y) * k, z: a.z + (b.z - a.z) * k };
      }
    }
    return { x: player.x, y: player.y, z: player.z };
  }

  private applyDamage(targetId: string, amount: number, attackerId: string) {
    const target = this.state.players.get(targetId);
    if (!target || !target.alive) return;
    if (this.isAlly(attackerId, targetId)) return; // sem fogo amigo

    const now = Date.now();
    const dealt = Math.min(target.hp, Math.round(amount));
    target.hp = Math.max(0, target.hp - Math.round(amount));
    // Avisos visuais: marca de acerto para quem atacou e direção do ataque para quem levou.
    const source = attackerId !== targetId ? this.state.players.get(attackerId) : undefined;
    if (source && dealt > 0) {
      this.sendHit(attackerId, {
        x: target.x,
        y: target.y + bodyHeight(target) / 2,
        z: target.z,
        amount: dealt,
        kill: target.hp <= 0,
        creature: false,
      });
      this.clientOf(targetId)?.send(MSG.Hurt, { x: source.x, z: source.z, amount: dealt } satisfies HurtEvent);
    }
    if (target.hp <= 0) {
      target.alive = false;
      target.respawnAt = now + RESPAWN_MS;
      const attacker = this.state.players.get(attackerId);
      if (attacker && attackerId !== targetId && !isWorldLayer(this.state.layerId)) {
        this.questProgress(attackerId, 'playerKills');
        this.grantXp(attackerId, XP_REWARDS.player, 'player');
      }
      this.broadcast(MSG.Kill, {
        killerId: attackerId,
        killerName:
          attacker?.name ??
          (attackerId === 'lava'
            ? 'A lava'
            : attackerId === 'creature'
              ? 'Uma criatura'
              : attackerId === 'defense'
                ? 'Uma defesa'
                : '?'),
        victimId: targetId,
        victimName: target.name,
      } satisfies KillEvent);
    }
  }

  /** Confirma o acerto para quem atacou (só aviso visual: o dano já foi aplicado). */
  private sendHit(attackerId: string, ev: HitEvent) {
    this.clientOf(attackerId)?.send(MSG.Hit, ev);
  }

  /** Distância do jogador até o mercador mais próximo, ou Infinity se não houver nenhum na camada. */
  private distanceToMerchant(player: PlayerState): number {
    const room = this.level.rooms.find((c) => c.feature === 'merchant');
    if (!room) return Infinity;
    return Math.hypot(player.x - room.x, player.z - room.z);
  }

  private async handleShopOpen(client: Client) {
    const player = this.state.players.get(client.sessionId);
    if (!player || !player.alive) return;
    if (this.distanceToMerchant(player) > MERCHANT_INTERACT_RADIUS) return;

    await this.sendShop(client, player.name);
  }

  private async sendShop(client: Client, playerName: string, error?: string) {
    const state = await getShopState(playerName);
    const rtShop = this.runtime.get(client.sessionId);
    if (rtShop) rtShop.hasBow = state.inventory.some((i) => i.key === 'arco_pedra' && i.quantity > 0);
    if (state.world) await ensureWorld(state.world.layerId).catch(() => null);
    client.send(MSG.ShopState, {
      ...state,
      guests: state.world ? worldGuests(state.world.layerId) : [],
      defense: state.world ? defenseOf(state.world.layerId) : null,
      targets: await listRaidTargets(playerName).catch(() => []),
      catalog: getCatalog(),
      error,
    } satisfies ShopState);
  }

  private async handleWorldBuy(client: Client) {
    const player = this.state.players.get(client.sessionId);
    if (!player || !player.alive || this.distanceToMerchant(player) > MERCHANT_INTERACT_RADIUS) return;
    const result = await buyWorld(player.name);
    const rt = this.runtime.get(client.sessionId);
    if ('world' in result && rt) {
      rt.worldLayer = result.world.layerId;
      console.log(`[mundos] ${player.name} comprou o mundo ${result.world.layerId}`);
    }
    await this.sendShop(client, player.name, 'error' in result ? result.error : undefined);
  }

  /** Vai ao próprio mundo ou, com `layerId`, ao de um amigo que o convidou. */
  private async handleWorldEnter(client: Client, raw: unknown) {
    const player = this.state.players.get(client.sessionId);
    const rt = this.runtime.get(client.sessionId);
    if (!player?.alive || !rt || rt.portalSent) return;
    if (this.distanceToMerchant(player) > MERCHANT_INTERACT_RADIUS) return;
    const target = Number((raw as { layerId?: unknown } | null)?.layerId ?? rt.worldLayer);
    const world = await ensureWorld(target).catch(() => null);
    if (!world || !canEnterWorld(world, player.name)) return this.sendShop(client, player.name, 'Esse mundo fechou.');
    if (rt.portalSent) return;
    rt.portalSent = true;
    client.send(MSG.LayerChange, { targetLayer: target } satisfies LayerChangeEvent);
  }

  private async handleWorldGuest(client: Client, raw: unknown) {
    const player = this.state.players.get(client.sessionId);
    const rt = this.runtime.get(client.sessionId);
    const input = parseWorldGuest(raw);
    if (!player?.alive || !rt?.worldLayer || !input || rt.guestBusy) return;
    if (this.distanceToMerchant(player) > MERCHANT_INTERACT_RADIUS) return;
    rt.guestBusy = true;
    let error: string | null = null;
    try {
      await ensureWorld(rt.worldLayer);
      if (input.op === 'invite') error = await inviteGuest(rt.worldLayer, input.name);
      else if (input.op === 'build') await setGuestBuild(rt.worldLayer, input.name, input.build);
      else await removeGuest(rt.worldLayer, input.name);
    } catch (err) {
      console.error('[mundos] falha na lista de amigos', err);
      error = 'Não deu para mudar a lista agora. Tente de novo.';
    }
    rt.guestBusy = false;
    await this.sendShop(client, player.name, error ?? undefined);
  }

  /** Manda ao dono os pontos livres e os níveis das habilidades (só para ele). */
  private async sendSkills(client: Client) {
    const player = this.state.players.get(client.sessionId);
    const rt = this.runtime.get(client.sessionId);
    if (!player || !rt) return;
    const xp = await getXp(player.name);
    rt.skills = await getSkillLevels(player.name);
    client.send(MSG.Skills, { points: skillPoints(xp, rt.skills), levels: rt.skills } satisfies SkillsState);
  }

  private async handleSkillUpgrade(client: Client, raw: unknown) {
    const player = this.state.players.get(client.sessionId);
    const rt = this.runtime.get(client.sessionId);
    const spell = parseSkillUpgrade(raw);
    if (!player || !rt || !spell || rt.skillBusy) return;
    rt.skillBusy = true;
    try {
      const xp = await getXp(player.name);
      if (await upgradeSkill(player.name, spell, levelForXp(xp) - 1)) rt.skills = await getSkillLevels(player.name);
    } catch (err) {
      console.error('[habilidades] falha ao subir', err);
    }
    rt.skillBusy = false;
    await this.sendSkills(client);
  }

  private async handleWorldDefense(client: Client, raw: unknown) {
    const player = this.state.players.get(client.sessionId);
    const rt = this.runtime.get(client.sessionId);
    const op = parseWorldDefense(raw);
    if (!player?.alive || !rt?.worldLayer || !op || rt.guestBusy) return;
    if (this.distanceToMerchant(player) > MERCHANT_INTERACT_RADIUS) return;
    rt.guestBusy = true;
    let error: string | null;
    try {
      await ensureWorld(rt.worldLayer);
      error = await changeDefense(rt.worldLayer, op);
    } catch (err) {
      console.error('[mundos] falha nas defesas', err);
      error = 'Não deu para fazer isso agora. Tente de novo.';
    }
    rt.guestBusy = false;
    await this.sendShop(client, player.name, error ?? undefined);
  }

  private async handleWorldInvade(client: Client, raw: unknown) {
    const player = this.state.players.get(client.sessionId);
    const rt = this.runtime.get(client.sessionId);
    if (!player?.alive || !rt || rt.portalSent) return;
    if (this.distanceToMerchant(player) > MERCHANT_INTERACT_RADIUS) return;
    const target = Number((raw as { layerId?: unknown } | null)?.layerId);
    const world = await ensureWorld(target).catch(() => null);
    if (rt.portalSent) return;
    const error = world ? startInvasion(target, player.name) : 'Esse mundo não existe.';
    if (error) return this.sendShop(client, player.name, error);
    rt.portalSent = true;
    client.send(MSG.LayerChange, { targetLayer: target } satisfies LayerChangeEvent);
  }

  /** Invasão neste mundo: tempo, roubo do cofre, morte do invasor e o aviso para todos (2 vezes por segundo). */
  private updateRaid(deltaMs: number, now: number) {
    let found: [string, PlayerState] | undefined;
    this.state.players.forEach((p, id) => {
      if (p.invader) found = [id, p];
    });
    if (!found) return;
    const [id, p] = found;
    const rt = this.runtime.get(id);
    if (!rt || rt.portalSent) return;
    // A vez dele já acabou (ex.: a conexão antiga da mesma conta caiu depois desta): sai.
    if (invaderOf(this.state.layerId) !== p.name) return this.expel(id, 1000);
    const left = invasionMsLeft(this.state.layerId);
    if (!p.alive) return void this.finishRaid(id, 'killed');
    if (left <= 0) return void this.finishRaid(id, 'timeout');
    const near = Math.hypot(p.x - WORLD_VAULT.x, p.z - WORLD_VAULT.z) <= RAID_RADIUS;
    this.stealMs = near ? this.stealMs + deltaMs : 0;
    if (this.stealMs >= RAID_STEAL_MS) return void this.finishRaid(id, 'robbed');
    if (now < this.raidSentAt + 500) return;
    this.raidSentAt = now;
    const progress = this.stealMs / RAID_STEAL_MS;
    for (const c of this.clients)
      c.send(MSG.Raid, { invader: p.name, you: c.sessionId === id, msLeft: left, progress } satisfies RaidEvent);
  }

  private async finishRaid(id: string, outcome: RaidOutcome) {
    const name = this.state.players.get(id)?.name ?? '?';
    this.expel(id, outcome === 'killed' ? 3000 : 2500);
    this.stealMs = 0;
    const stolen = await endInvasion(this.state.layerId, outcome);
    if (stolen === null) return;
    const how = {
      robbed: `${name} roubou ${stolen} pepitas do cofre.`,
      killed: `${name} foi derrotado. O cofre está salvo!`,
      left: `${name} fugiu. O cofre está salvo!`,
      timeout: `O tempo de ${name} acabou. O cofre está salvo!`,
    }[outcome];
    const yours = {
      robbed: `Você roubou ${stolen} pepitas! Voltando para a ilha...`,
      killed: 'Você foi derrotado. Voltando para a ilha...',
      left: '',
      timeout: 'O tempo acabou. Voltando para a ilha...',
    }[outcome];
    for (const c of this.clients)
      c.send(MSG.Raid, { invader: null, text: c.sessionId === id ? yours : how } satisfies RaidEvent);
    // Guardas e torres voltam inteiros para a próxima.
    this.creatures?.respawnAll();
  }

  /** Manda o jogador de volta para a ilha; se o cliente não for, a conexão cai. */
  private expel(id: string, delayMs: number) {
    const rt = this.runtime.get(id);
    const client = this.clientOf(id);
    if (!rt || !client || rt.portalSent) return;
    rt.portalSent = true;
    this.clock.setTimeout(() => client.send(MSG.LayerChange, { targetLayer: 1 } satisfies LayerChangeEvent), delayMs);
    this.clock.setTimeout(() => {
      if (this.runtime.has(id)) client.leave(UNINVITED_CODE);
    }, delayMs + 6000);
  }

  private onWorldEvent(e: WorldEvent) {
    if (e.type === 'changed') {
      if (e.layerId === this.state.layerId) this.broadcast(MSG.WorldChanged, {});
      return;
    }
    if (e.type === 'kick' && e.layerId !== this.state.layerId) return;
    const name = e.type === 'notice' ? e.to : e.name;
    this.state.players.forEach((p, id) => {
      if (p.name !== name) return;
      const client = this.clientOf(id);
      if (e.type === 'notice') client?.send(MSG.Notice, { text: e.text });
      // O cliente tenta voltar, é recusado e vai para a ilha.
      else client?.leave(UNINVITED_CODE);
    });
  }

  private async handleShopTrade(client: Client, raw: unknown) {
    const player = this.state.players.get(client.sessionId);
    if (!player || !player.alive) return;
    const input = parseShopTrade(raw);
    if (!input) return;
    if (this.distanceToMerchant(player) > MERCHANT_INTERACT_RADIUS) return;
    if (input.itemKey === 'arco_pedra' && player.playerClass !== 'tracker')
      return void (await this.sendShop(client, player.name, 'O arco de pedra é só do Rastreador.'));

    const result = await trade(player.name, input.itemKey, input.kind, input.quantity);
    await this.sendShop(client, player.name, 'error' in result ? result.error : undefined);
  }

  /** Ponto ao lado do portal que leva de volta a `fromLayer`, fora do raio que dispara a troca de camada. */
  private portalArrival(fromLayer: unknown): { x: number; z: number; yaw: number; y?: number } | null {
    if (typeof fromLayer !== 'number') return null;
    const back = isWorldLayer(fromLayer) ? OWN_WORLD : fromLayer;
    const portal = this.level.portals.find((p) => p.targetLayer === back);
    if (!portal) return null;
    const yaw = portal.yaw ?? 0;
    // Tenta de longe para perto: o primeiro ponto livre (sem pedra/coluna/parede em cima) serve.
    for (const dist of [portal.radius + 3.6, portal.radius + 2.6, portal.radius + 1.6]) {
      const s: MoveState = {
        x: portal.x + Math.sin(yaw) * dist,
        y: portalFloor(this.level, portal.x + Math.sin(yaw) * dist, portal.z + Math.cos(yaw) * dist, portal.y),
        z: portal.z + Math.cos(yaw) * dist,
        vy: 0,
        grounded: true,
        yaw,
        pitch: 0,
      };
      const x0 = s.x;
      const z0 = s.z;
      resolveCollisions(s, this.level);
      if (Math.abs(s.x - x0) < 0.01 && Math.abs(s.z - z0) < 0.01) return { x: s.x, z: s.z, yaw, y: portal.y };
    }
    return {
      x: portal.x + Math.sin(yaw) * (portal.radius + 0.3),
      z: portal.z + Math.cos(yaw) * (portal.radius + 0.3),
      yaw,
      y: portal.y,
    };
  }

  /** Grava a posição atual; jogadores mortos não são salvos (voltariam no ponto da morte). */
  private persistPosition(sessionId: string, player: PlayerState) {
    if (!player.alive) return;
    void savePosition(player.name, {
      layerId: this.state.layerId,
      x: player.x,
      y: player.y,
      z: player.z,
      yaw: player.yaw,
      view: this.runtime.get(sessionId)?.view ?? 'third',
    }).catch(() => {});
  }

  /** Chão do nascimento: o relevo, ou o topo do que foi construído em cima dele (o dono pode erguer a praça). */
  private spawnFloor(x: number, z: number): number {
    const y = groundHeight(this.level, x, z);
    if (!bodyInRock(this.level, x, y, z)) return y;
    const top = walkFloor(this.level, x, z, 1e4);
    return Number.isFinite(top) && top < MAX_STAND_Y ? top : y;
  }

  private respawnPlayer(player: PlayerState) {
    const angle = Math.random() * Math.PI * 2;
    player.x = Math.cos(angle) * SPAWN_RADIUS * Math.random();
    player.z = Math.sin(angle) * SPAWN_RADIUS * Math.random();
    player.y = this.spawnFloor(player.x, player.z);
    player.vy = 0;
    player.grounded = true;
    player.crouching = false;
    player.hp = player.maxHp;
    player.energy = player.maxEnergy;
    player.alive = true;
    player.respawnAt = 0;
  }
}

/** Código de saída de quem foi derrubado por entrar com a mesma conta em outro lugar. */
const KICKED_CODE = 4000;
/** Código de saída de quem o dono tirou da lista de amigos enquanto estava no mundo. */
const UNINVITED_CODE = 4100;

/** Verdadeiro se o corpo do jogador (pés em `y`) está dentro da rocha: confere joelho, cintura e cabeça. */
function bodyInRock(level: LevelLayout, x: number, y: number, z: number): boolean {
  return [0.3, PLAYER_HEIGHT / 2, PLAYER_HEIGHT - 0.2].some((h) => pointSolid(level, x, y + h, z));
}

function sanitizeName(v: unknown, index: number): string {
  const name = typeof v === 'string' ? v.replace(/[^\p{L}\p{N} _-]/gu, '').trim() : '';
  return (name || `Explorador ${index}`).slice(0, MAX_NAME_LENGTH);
}
