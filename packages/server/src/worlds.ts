// Mundos dos jogadores no servidor: carrega o mapa do banco quando alguém precisa dele, guarda os convidados, decide
// quem entra e quem mexe, e conta para quem está dentro o que foi construído.
import {
  DEFENSES,
  RAID_SHARE,
  RAID_TIME_MS,
  SHIELD_HELD_MS,
  SHIELD_ROBBED_MS,
  VAULT_MIN_RAID,
  WORLD_MAX_GUESTS,
  isWorldLayer,
  setLayerCustom,
  vaultAt,
  type WorldDefense,
  type WorldDefenseOp,
  type WorldEdit,
  type WorldGuest,
  type WorldInfo,
} from '@ambar/shared';
import {
  changeWorldRaid,
  deleteWorldGuest,
  getAccount,
  getWorld,
  loadLayerCustom,
  loadWorldGuests,
  loadWorldRaid,
  saveWorldGuest,
  type WorldRaidRow,
} from './db.ts';

/** Tempo para o invasor chegar depois de escolher o mundo no mercador. */
const RAID_JOIN_MS = 90_000;

/** Edições guardadas por mundo: quem ainda está carregando a página busca o que perdeu; além disso, recarrega. */
const EDIT_LOG = 1500;

interface World {
  info: WorldInfo;
  guests: WorldGuest[];
  /** Número da última edição. Começa na hora da carga: depois de um reinício, um número antigo não se confunde. */
  rev: number;
  edits: WorldEdit[];
  /** Cópia do que está em player_world_raid. */
  raid: WorldRaidRow;
  /** Invasão em andamento (uma por vez). */
  invasion: Invasion | null;
}

interface Invasion {
  name: string;
  joined: boolean;
  /** Até quando vale: para chegar e, depois de chegar, para terminar. */
  until: number;
  /** Já está sendo encerrada (roubo em andamento no banco). */
  ending: boolean;
}

export type WorldEvent =
  /** Construíram algo, ou as permissões mudaram: quem está no mundo busca a novidade. */
  | { type: 'changed'; layerId: number }
  /** Aviso para um jogador, em qualquer sala. */
  | { type: 'notice'; to: string; text: string }
  /** Perdeu a entrada: sai do mundo. */
  | { type: 'kick'; layerId: number; name: string };

const listeners = new Set<(e: WorldEvent) => void>();
export function onWorldEvent(cb: (e: WorldEvent) => void): () => void {
  listeners.add(cb);
  return () => listeners.delete(cb);
}
const emit = (e: WorldEvent) => listeners.forEach((cb) => cb(e));

const loaded = new Map<number, World>();
const loading = new Map<number, Promise<WorldInfo | null>>();

/**
 * Garante o mundo na memória e devolve os dados dele; null se não existe. Lança erro com o banco fora: abrir vazio
 * faria a próxima edição gravar um mapa vazio por cima do salvo.
 */
export function ensureWorld(layerId: number): Promise<WorldInfo | null> {
  if (!isWorldLayer(layerId)) return Promise.resolve(null);
  let p = loading.get(layerId);
  if (!p) {
    p = (async () => {
      const info = await getWorld(layerId);
      if (!info) return null;
      const guests = await loadWorldGuests(layerId);
      const raid = await loadWorldRaid(layerId);
      setLayerCustom(layerId, (await loadLayerCustom(layerId)) ?? {});
      loaded.set(layerId, { info, guests, rev: Date.now(), edits: [], raid, invasion: null });
      return info;
    })();
    loading.set(layerId, p);
    // Só o sucesso fica guardado: mundo inexistente pode ser comprado depois, e o banco pode voltar.
    p.then(
      (info) => info ?? loading.delete(layerId),
      () => loading.delete(layerId),
    );
  }
  return p;
}

const guestOf = (info: WorldInfo, name: string) => loaded.get(info.layerId)?.guests.find((g) => g.name === name);

/** Dono ou convidado (o invasor não é). */
export function isResident(info: WorldInfo, playerName: string): boolean {
  return info.owner === playerName || guestOf(info, playerName) !== undefined;
}

/** Quem entra num mundo: o dono, os convidados e o invasor da vez. */
export function canEnterWorld(info: WorldInfo, playerName: string): boolean {
  return isResident(info, playerName) || invaderOf(info.layerId) === playerName;
}

/** Quem constrói: o dono e os convidados que ele autorizou (nem administradores). */
export function canBuildWorld(info: WorldInfo, playerName: string): boolean {
  return info.owner === playerName || guestOf(info, playerName)?.build === true;
}

export function worldGuests(layerId: number): WorldGuest[] {
  return loaded.get(layerId)?.guests ?? [];
}

export function worldRev(layerId: number): number {
  return loaded.get(layerId)?.rev ?? 0;
}

/** Registra uma edição já salva e avisa quem está no mundo. */
export function recordEdit(layerId: number, edit: Omit<WorldEdit, 'rev'>): void {
  const w = loaded.get(layerId);
  if (!w) return;
  w.rev++;
  w.edits.push({ ...edit, rev: w.rev });
  if (w.edits.length > EDIT_LOG) w.edits.splice(0, w.edits.length - EDIT_LOG);
  emit({ type: 'changed', layerId });
}

/** Edições depois de `since`; null se parte delas já saiu da memória (quem pediu recarrega o mundo). */
export function editsSince(layerId: number, since: number): WorldEdit[] | null {
  const w = loaded.get(layerId);
  if (!w || since > w.rev || since < w.rev - w.edits.length) return null;
  return w.edits.slice(w.edits.length - (w.rev - since));
}

/** Convida uma conta. Devolve o erro para mostrar ao dono, ou null se deu certo. */
export async function inviteGuest(layerId: number, name: string): Promise<string | null> {
  const w = loaded.get(layerId);
  if (!w) return 'Mundo indisponível no momento.';
  const account = await getAccount(name);
  if (!account) return `Não há nenhum jogador chamado "${name}".`;
  if (account.username === w.info.owner) return 'Esse é você: o mundo já é seu.';
  if (w.guests.some((g) => g.name === account.username)) return `${account.username} já está na lista.`;
  if (w.guests.length >= WORLD_MAX_GUESTS) return `O limite é de ${WORLD_MAX_GUESTS} amigos.`;
  await saveWorldGuest(layerId, account.username, false);
  if (!w.guests.some((g) => g.name === account.username)) w.guests.push({ name: account.username, build: false });
  emit({
    type: 'notice',
    to: account.username,
    text: `${w.info.owner} convidou você: o mundo está aberto para você no mercador.`,
  });
  return null;
}

export async function setGuestBuild(layerId: number, name: string, build: boolean): Promise<void> {
  const g = loaded.get(layerId)?.guests.find((q) => q.name === name);
  if (!g || g.build === build) return;
  await saveWorldGuest(layerId, name, build);
  g.build = build;
  const owner = loaded.get(layerId)!.info.owner;
  emit({
    type: 'notice',
    to: name,
    text: build ? `Você já pode construir no mundo de ${owner} (F2).` : `Você não constrói mais no mundo de ${owner}.`,
  });
  emit({ type: 'changed', layerId });
}

export async function removeGuest(layerId: number, name: string): Promise<void> {
  const w = loaded.get(layerId);
  if (!w?.guests.some((g) => g.name === name)) return;
  await deleteWorldGuest(layerId, name);
  w.guests = w.guests.filter((g) => g.name !== name);
  emit({ type: 'notice', to: name, text: `Você saiu da lista de amigos do mundo de ${w.info.owner}.` });
  emit({ type: 'kick', layerId, name });
}

const queues = new Map<number, Promise<unknown>>();

/**
 * Uma edição por vez em cada camada: cada uma lê o mapa, grava no banco e só então troca o da memória. Com duas
 * pessoas construindo, a segunda leria o mapa de antes da primeira e a apagaria.
 */
export function inOrder<T>(layerId: number, work: () => Promise<T>): Promise<T> {
  const run = (queues.get(layerId) ?? Promise.resolve()).catch(() => undefined).then(work);
  queues.set(layerId, run);
  const done = () => {
    if (queues.get(layerId) === run) queues.delete(layerId);
  };
  run.then(done, done);
  return run;
}

// --- Invasão e defesa ---

function invasionOf(layerId: number): Invasion | null {
  const w = loaded.get(layerId);
  // Quem escolheu invadir e não chegou a tempo perde a vez (sem escudo para o mundo).
  if (w?.invasion && !w.invasion.joined && Date.now() > w.invasion.until) w.invasion = null;
  return w?.invasion ?? null;
}

/** Nome do invasor da vez, ou null. */
export function invaderOf(layerId: number): string | null {
  return invasionOf(layerId)?.name ?? null;
}

/** Quanto falta (ms) para a invasão acabar. */
export function invasionMsLeft(layerId: number): number {
  return Math.max(0, (invasionOf(layerId)?.until ?? 0) - Date.now());
}

export function defenseOf(layerId: number): WorldDefense | null {
  const w = loaded.get(layerId);
  if (!w) return null;
  const now = Date.now();
  const { open, guarda, torre, shieldUntil, lastRaid } = w.raid;
  return {
    open,
    guarda,
    torre,
    lastRaid,
    vault: vaultAt(w.raid, now).vault,
    shieldMs: Math.max(0, shieldUntil - now),
    invader: invaderOf(layerId),
  };
}

/** Pedido do dono no mercador. Devolve o erro para mostrar, ou null. */
export async function changeDefense(layerId: number, op: WorldDefenseOp): Promise<string | null> {
  const w = loaded.get(layerId);
  if (!w) return 'Mundo indisponível no momento.';
  if (invaderOf(layerId) && (op === 'close' || op === 'collect')) return 'Há um invasor no seu mundo: vá defender!';
  const result = await changeWorldRaid(layerId, w.info.owner, (row, now) => {
    if (op === 'open' || op === 'close') return { row: { ...row, at: now, open: op === 'open' }, pepitas: 0 };
    if (op === 'collect') {
      if (row.vault <= 0) return { error: 'O cofre está vazio.' };
      return { row: { ...row, vault: 0 }, pepitas: row.vault };
    }
    const d = DEFENSES[op];
    if (row[op] >= d.max) return { error: `O limite é de ${d.max} ${d.plural.toLowerCase()} por mundo.` };
    return { row: { ...row, [op]: row[op] + 1 }, pepitas: -d.price, log: `defense:${op}` };
  });
  if ('error' in result) return result.error;
  w.raid = result.row;
  return null;
}

/** Reserva a vez de invadir. Devolve o erro para mostrar, ou null (pode ir para lá). */
export function startInvasion(layerId: number, name: string): string | null {
  const w = loaded.get(layerId);
  if (!w) return 'Esse mundo não existe.';
  const now = Date.now();
  if (isResident(w.info, name)) return 'Você já pode entrar nesse mundo como amigo.';
  if (!w.raid.open) return 'Esse mundo fechou.';
  if (w.raid.shieldUntil > now) return 'Esse mundo está com escudo.';
  if (vaultAt(w.raid, now).vault < VAULT_MIN_RAID) return 'O cofre desse mundo está quase vazio.';
  const other = invaderOf(layerId);
  if (other && other !== name) return 'Já há alguém invadindo esse mundo.';
  w.invasion = { name, joined: false, until: now + RAID_JOIN_MS, ending: false };
  return null;
}

/** O invasor chegou: começa o relógio e o dono é avisado. */
export function invaderArrived(layerId: number): void {
  const w = loaded.get(layerId);
  if (!w?.invasion || w.invasion.joined) return;
  w.invasion.joined = true;
  w.invasion.until = Date.now() + RAID_TIME_MS;
  emit({
    type: 'notice',
    to: w.info.owner,
    text: `${w.invasion.name} está invadindo o seu mundo! Corra para defender.`,
  });
}

export type RaidOutcome = 'robbed' | 'killed' | 'left' | 'timeout';

/** Acaba a invasão: paga o roubo (se houve), liga o escudo e avisa o dono. Devolve quanto foi roubado; null se já tinha acabado. */
export async function endInvasion(layerId: number, outcome: RaidOutcome): Promise<number | null> {
  const w = loaded.get(layerId);
  const inv = w?.invasion;
  if (!w || !inv || inv.ending) return null;
  inv.ending = true;
  let stolen = 0;
  try {
    const result = await changeWorldRaid(layerId, inv.name, (row, now) => {
      stolen = outcome === 'robbed' ? Math.floor(row.vault * RAID_SHARE) : 0;
      const how = {
        robbed: `roubou ${stolen} pepitas do seu cofre`,
        killed: 'tentou invadir e foi derrotado',
        left: 'tentou invadir e fugiu',
        timeout: 'tentou invadir e o tempo acabou',
      }[outcome];
      return {
        row: {
          ...row,
          vault: row.vault - stolen,
          shieldUntil: now + (outcome === 'robbed' ? SHIELD_ROBBED_MS : SHIELD_HELD_MS),
          lastRaid: `${inv.name} ${how}.`,
        },
        pepitas: stolen,
        log: 'raid',
      };
    });
    if (!('error' in result)) w.raid = result.row;
  } catch (err) {
    console.error('[mundos] falha ao encerrar a invasão', err);
    stolen = 0;
    // Sem banco não há roubo, mas o escudo vale na memória para ninguém repetir na sequência.
    w.raid = { ...w.raid, shieldUntil: Date.now() + SHIELD_HELD_MS };
  }
  w.invasion = null;
  emit({ type: 'notice', to: w.info.owner, text: `Seu mundo: ${w.raid.lastRaid}` });
  return stolen;
}
