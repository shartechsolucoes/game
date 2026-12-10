// Teste dos mundos dos jogadores, com o servidor rodando (SERVER_URL) e o mesmo banco: o mercador recusa quem não tem
// pepitas, cobra uma vez só, o portal leva ao mundo, o dono constrói e o outro jogador não entra nem constrói.
// Cria duas contas de teste (Dono… e Vizinho…) no banco. Rode com: npx tsx scripts/teste-mundos.ts
import { config } from 'dotenv';
import { fileURLToPath } from 'node:url';
import { Client, type Room } from '@colyseus/sdk';
import {
  LAYER_ROOM,
  MERCHANT_SPOT,
  MSG,
  OWN_WORLD_PORTAL,
  WORLD_EXIT_PORTAL,
  WORLD_PRICE,
  type LayerChangeEvent,
  type ShopState,
} from '@ambar/shared';
import { addPepitas, initDatabase } from '../src/db.ts';

config({ path: fileURLToPath(new URL('../../../.env', import.meta.url)), quiet: true });
const URL_ = process.env.SERVER_URL ?? 'http://127.0.0.1:2567';
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
let fails = 0;
const check = (name: string, ok: boolean, detail: unknown = '') => {
  if (!ok) fails++;
  console.log(`${ok ? 'OK   ' : 'FALHA'} ${name}${detail === '' ? '' : ` (${String(detail)})`}`);
};

async function account(prefix: string) {
  const username = `${prefix}${Date.now().toString(36).slice(-7)}`;
  const res = await fetch(`${URL_}/api/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username, password: `teste-${Math.random().toString(36).slice(2)}` }),
  });
  return (await res.json()) as { name: string; token: string };
}
type Account = Awaited<ReturnType<typeof account>>;

interface Session {
  room: Room;
  shop?: ShopState;
  change?: LayerChangeEvent;
  notices: string[];
  changed: number;
  left?: number;
}
async function join(a: Account, layerId: unknown, fromLayer?: number): Promise<Session> {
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
    if (type === MSG.Notice) s.notices.push((msg as { text: string }).text);
  });
  await sleep(700);
  return s;
}
interface Me {
  x: number;
  y: number;
  z: number;
}
const me = (s: Session) =>
  (s.room.state as unknown as { players: Map<string, Me> }).players.get(s.room.sessionId) as Me;

let seq = 1;
/** Anda até `reach` m do ponto. Devolve a distância final. */
async function walkTo(s: Session, to: { x: number; z: number }, reach: number): Promise<number> {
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
async function ask(s: Session, msg: string, body: object = {}): Promise<ShopState | undefined> {
  s.shop = undefined;
  s.room.send(msg, body);
  for (let n = 0; n < 40 && !s.shop; n++) await sleep(50);
  return s.shop as ShopState | undefined;
}
const item = (a: Account, layerId: number, body: object) =>
  fetch(`${URL_}/dev/layer-item/${layerId}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${a.token}` },
    body: JSON.stringify(body),
  }).then((r) => r.status);
const refused = async (a: Account, layerId: unknown) => {
  try {
    const s = await join(a, layerId);
    await s.room.leave();
    return false;
  } catch {
    return true;
  }
};

await initDatabase();
const owner = await account('Dono');
const other = await account('Vizinho');

let s = await join(owner, 1);
check('longe do mercador a compra é ignorada', (await ask(s, MSG.WorldBuy)) === undefined);
check('chega ao mercador andando', (await walkTo(s, MERCHANT_SPOT, 2.5)) <= 2.6);
let shop = await ask(s, MSG.ShopOpen);
check('a loja abre e diz que ainda não há mundo', shop?.world === null, `${shop?.pepitas} pepitas`);
shop = await ask(s, MSG.WorldBuy);
check('sem pepitas a compra é recusada', shop?.world === null && /insuficientes/.test(shop?.error ?? ''), shop?.error);

// Sem mundo, o portal só avisa.
await walkTo(s, OWN_WORLD_PORTAL, 1.5);
await sleep(400);
check('sem mundo, o portal avisa e não leva a lugar nenhum', s.notices.length === 1 && !s.change, s.notices[0]);

const start = (await addPepitas(owner.name, WORLD_PRICE)) as number;
await walkTo(s, MERCHANT_SPOT, 2.5);
// Dois cliques seguidos: cobra uma vez.
s.room.send(MSG.WorldBuy, {});
await ask(s, MSG.WorldBuy);
await sleep(600);
shop = await ask(s, MSG.ShopOpen);
const world = shop?.world?.layerId ?? 0;
check('compra o mundo', world > 10_000, `${shop?.world?.name}, camada ${world}`);
check('dois cliques cobram uma vez só', shop?.pepitas === start - WORLD_PRICE, `${start} → ${shop?.pepitas}`);

await walkTo(s, OWN_WORLD_PORTAL, 1);
await sleep(300);
check('com mundo, o portal leva para ele', s.change?.targetLayer === world, s.change?.targetLayer);
await s.room.leave();

check('camada como texto é recusada', await refused(owner, String(world)));
check('mundo que não existe é recusado', await refused(owner, world + 5000));
check('o vizinho não entra', await refused(other, world));

s = await join(owner, world, 1);
const p = me(s);
check('o dono entra e chega na frente do portal', Math.hypot(p.x - WORLD_EXIT_PORTAL.x, p.z - WORLD_EXIT_PORTAL.z) < 8);
check('chega com os pés no chão', Math.abs(p.y) < 1, p.y.toFixed(2));
check('a sala do dono continua fechada para o vizinho', await refused(other, world));

const rock = { op: 'add', tool: 'rock', item: { x: 5, z: 5, radius: 1, height: 1.2, kind: 'boulder' } };
check('o dono constrói', (await item(owner, world, rock)) === 200);
check(
  'o dono cava',
  (await item(owner, world, { op: 'add', tool: 'dig', item: { x: 20, z: 0, y: 0, radius: 2 } })) === 200,
);
check('o vizinho não constrói', (await item(other, world, rock)) === 403);
check('coletável é recusado', (await item(owner, world, { ...rock, tool: 'pickup' })) === 400);
check('monstro é recusado', (await item(owner, world, { ...rock, tool: 'creature' })) === 400);
check(
  'água pintada é recusada',
  (await item(owner, world, { ...rock, tool: 'paintGrass', item: { x: 1, z: 1, radius: 2, kind: 'w' } })) === 400,
);
check('fora da área é recusado', (await item(owner, world, { ...rock, item: { x: 900, z: 0 } })) === 400);
check('mundo que não existe não aceita item', (await item(owner, world + 5000, rock)) === 403);
const get = (a: Account, path: string) =>
  fetch(`${URL_}/api/${path}`, { headers: { Authorization: `Bearer ${a.token}` } });
interface Map_ {
  rocks: unknown[];
  dug: unknown[];
}
const world0 = (await (await get(owner, `world/${world}`)).json()) as { custom: Map_; rev: number };
const saved = world0.custom;
check('o vizinho não lê o mapa', (await get(other, `world/${world}`)).status === 403);
check('a rota pública não mostra o mapa', (await get(other, `layer-custom/${world}`)).status === 403);
check('o que foi feito ficou salvo', saved.rocks.length === 1 && saved.dug.length === 1);

await walkTo(s, WORLD_EXIT_PORTAL, 1);
await sleep(300);
check('o portal do mundo volta para a ilha', s.change?.targetLayer === 1, s.change?.targetLayer);
await s.room.leave();
s = await join(owner, 1, world);
const b = me(s);
check('volta ao lado do portal "Meu mundo"', Math.hypot(b.x - OWN_WORLD_PORTAL.x, b.z - OWN_WORLD_PORTAL.z) < 8);

// Convites.
let v = await join(other, 1);
await walkTo(v, MERCHANT_SPOT, 2.5);
const guest = (op: string, name: string, build = false) => ask(s, MSG.WorldGuest, { op, name, build });
check('longe do mercador não convida', (await guest('invite', other.name)) === undefined);
await walkTo(s, MERCHANT_SPOT, 2.5);
shop = await guest('invite', 'NomeQueNaoExiste');
check('convidar quem não existe avisa', /Não há/.test(shop?.error ?? '') && shop?.guests.length === 0, shop?.error);
check('convidar a si mesmo avisa', !!(await guest('invite', owner.name))?.error);
shop = await guest('invite', other.name.toUpperCase());
check(
  'convida (sem ligar para maiúsculas)',
  shop?.guests[0]?.name === other.name && !shop.guests[0].build,
  shop?.error,
);
check('convidar de novo avisa', !!(await guest('invite', other.name))?.error);
await sleep(300);
check(
  'o convidado é avisado',
  v.notices.some((n) => n.includes(owner.name)),
  v.notices[0],
);
shop = await ask(v, MSG.ShopOpen);
check('o mundo aparece no mercador do convidado', shop?.visits[0]?.layerId === world && shop.world === null);
v.room.send(MSG.WorldEnter, { layerId: world });
await sleep(500);
check('o convidado entra pelo mercador', v.change?.targetLayer === world);
await v.room.leave();
v = await join(other, world, 1);
check('convidado sem permissão não constrói', (await item(other, world, rock)) === 403);
shop = await guest('build', other.name, true);
check('o dono libera a construção', shop?.guests[0]?.build === true);
await sleep(200);
check('quem está no mundo é avisado da mudança', v.changed === 1, v.changed);
check('o convidado constrói', (await item(other, world, { ...rock, item: { ...rock.item, x: 9 } })) === 200);
// Os dois ao mesmo tempo: nenhuma edição apaga a outra.
const both = await Promise.all(
  Array.from({ length: 20 }, (_, n) =>
    item(n % 2 ? owner : other, world, { ...rock, item: { ...rock.item, x: n, z: 30 } }),
  ),
);
const after = (await (await get(other, `world/${world}`)).json()) as { custom: Map_; rev: number; canBuild: boolean };
check('20 construções juntas ficam todas', both.every((c) => c === 200) && after.custom.rocks.length === 22);
const news = (await (await get(other, `world-edits/${world}?since=${world0.rev}`)).json()) as { edits: unknown[] };
check('as novidades trazem as 21 edições', news.edits.length === 21 && after.canBuild, news.edits.length);
const old = (await (await get(other, `world-edits/${world}?since=1`)).json()) as { edits: unknown };
check('número antigo demais manda recarregar', old.edits === null);
await guest('remove', other.name);
await sleep(500);
check('tirado da lista, sai do mundo', v.left === 4100, v.left);
check('e não entra nem constrói mais', (await refused(other, world)) && (await item(other, world, rock)) === 403);
await s.room.leave();

console.log(fails ? `${fails} falha(s).` : 'Tudo certo.');
process.exit(fails ? 1 : 0);
