// Ajudantes dos testes de mundos (teste-mundos.ts e teste-invasao.ts): contas, conexão, andar e conversar com a loja.
import { config } from 'dotenv';
import { fileURLToPath } from 'node:url';
import { Client, type Room } from '@colyseus/sdk';
import { LAYER_ROOM, MSG, type LayerChangeEvent, type RaidEvent, type ShopState } from '@ambar/shared';

config({ path: fileURLToPath(new URL('../../../.env', import.meta.url)), quiet: true });
export const URL_ = process.env.SERVER_URL ?? 'http://127.0.0.1:2567';
export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
let fails = 0;
/** Mostra o resultado e encerra o processo. */
export function finish(): never {
  console.log(fails ? `${fails} falha(s).` : 'Tudo certo.');
  process.exit(fails ? 1 : 0);
}
export const check = (name: string, ok: boolean, detail: unknown = '') => {
  if (!ok) fails++;
  console.log(`${ok ? 'OK   ' : 'FALHA'} ${name}${detail === '' ? '' : ` (${String(detail)})`}`);
};

export async function account(prefix: string) {
  const username = `${prefix}${Date.now().toString(36).slice(-7)}`;
  const res = await fetch(`${URL_}/api/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username, password: `teste-${Math.random().toString(36).slice(2)}` }),
  });
  return (await res.json()) as { name: string; token: string };
}
export type Account = Awaited<ReturnType<typeof account>>;

export interface Session {
  room: Room;
  shop?: ShopState;
  change?: LayerChangeEvent;
  notices: string[];
  changed: number;
  raid?: RaidEvent;
  left?: number;
}
export async function join(a: Account, layerId: unknown, fromLayer?: number): Promise<Session> {
  const room = await new Client(URL_).joinOrCreate(LAYER_ROOM, {
    name: a.name,
    token: a.token,
    layerId,
    playerClass: 'vanguard',
    fromLayer,
  });
  const s: Session = { room, notices: [], changed: 0 };
  room.onLeave((code) => (s.left = code));
  room.onMessage('*', (type, msg) => {
    if (type === MSG.ShopState) s.shop = msg as ShopState;
    if (type === MSG.LayerChange) s.change = msg as LayerChangeEvent;
    if (type === MSG.WorldChanged) s.changed++;
    if (type === MSG.Raid) s.raid = msg as RaidEvent;
    if (type === MSG.Notice) s.notices.push((msg as { text: string }).text);
  });
  await sleep(700);
  return s;
}
export interface Me {
  x: number;
  y: number;
  z: number;
}
export const me = (s: Session) =>
  (s.room.state as unknown as { players: Map<string, Me> }).players.get(s.room.sessionId) as Me;

let seq = 1;
/** Anda até `reach` m do ponto. Devolve a distância final. */
export async function walkTo(s: Session, to: { x: number; z: number }, reach: number): Promise<number> {
  let d = Infinity;
  for (let n = 0; n < 1200; n++) {
    const p = me(s);
    d = Math.hypot(to.x - p.x, to.z - p.z);
    if (d <= reach || s.change) break;
    const yaw = Math.atan2(to.x - p.x, to.z - p.z);
    s.room.send(MSG.Input, { seq: seq++, forward: 1, right: 0, jump: false, sprint: false, yaw, pitch: 0, dt: 1 / 60 });
    await sleep(16);
  }
  return d;
}
export async function ask(s: Session, msg: string, body: object = {}): Promise<ShopState | undefined> {
  s.shop = undefined;
  s.room.send(msg, body);
  for (let n = 0; n < 40 && !s.shop; n++) await sleep(50);
  return s.shop as ShopState | undefined;
}
export const item = (a: Account, layerId: number, body: object) =>
  fetch(`${URL_}/dev/layer-item/${layerId}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${a.token}` },
    body: JSON.stringify(body),
  }).then((r) => r.status);
export const refused = async (a: Account, layerId: unknown) => {
  try {
    const s = await join(a, layerId);
    await s.room.leave();
    return false;
  } catch {
    return true;
  }
};
