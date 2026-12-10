// Mundos dos jogadores no servidor: carrega o mapa do banco quando alguém precisa dele, guarda os convidados, decide
// quem entra e quem mexe, e conta para quem está dentro o que foi construído.
import {
  WORLD_MAX_GUESTS,
  isWorldLayer,
  setLayerCustom,
  type WorldEdit,
  type WorldGuest,
  type WorldInfo,
} from '@ambar/shared';
import { deleteWorldGuest, getAccount, getWorld, loadLayerCustom, loadWorldGuests, saveWorldGuest } from './db.ts';

/** Edições guardadas por mundo: quem ainda está carregando a página busca o que perdeu; além disso, recarrega. */
const EDIT_LOG = 1500;

interface World {
  info: WorldInfo;
  guests: WorldGuest[];
  /** Número da última edição. Começa na hora da carga: depois de um reinício, um número antigo não se confunde. */
  rev: number;
  edits: WorldEdit[];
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
      setLayerCustom(layerId, (await loadLayerCustom(layerId)) ?? {});
      loaded.set(layerId, { info, guests, rev: Date.now(), edits: [] });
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

/** Quem entra num mundo: o dono e os convidados. */
export function canEnterWorld(info: WorldInfo, playerName: string): boolean {
  return info.owner === playerName || guestOf(info, playerName) !== undefined;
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
