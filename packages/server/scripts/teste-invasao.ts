// Teste da invasão e das defesas, com o servidor rodando (SERVER_URL) e o mesmo banco: abrir o mundo, comprar e pôr
// guardas e torres, invadir, roubar o cofre, escudo, paz entre amigos e derrota do invasor.
// Cria três contas de teste no banco. Rode com: npx tsx scripts/teste-invasao.ts
import { MERCHANT_SPOT, MSG, WORLD_PRICE, WORLD_VAULT, type ShopState } from '@ambar/shared';
import { addPepitas, changeWorldRaid, initDatabase, loadWorldRaid } from '../src/db.ts';
import { account, ask, check, finish, item, join, me, refused, sleep, walkTo, type Session } from './mundos-util.ts';

await initDatabase();
const owner = await account('Dono');
const raider = await account('Invasor');
const friend = await account('Amigo');
await addPepitas(owner.name, WORLD_PRICE + 400);

type P = { hp: number; maxHp: number; alive: boolean; invader: boolean; x: number; z: number };
const p = (s: Session) => me(s) as unknown as P;
/** Muda o cofre direto no banco; uma ação do dono no mercador faz o servidor reler. */
const setRow = (layer: number, patch: object) =>
  changeWorldRaid(layer, owner.name, (row) => ({ row: { ...row, ...patch }, pepitas: 0 }));

let o = await join(owner, 1);
await walkTo(o, MERCHANT_SPOT, 2.5);
let shop: ShopState | undefined = await ask(o, MSG.WorldBuy);
const world = shop?.world?.layerId ?? 0;
check('mundo novo nasce fechado e sem defesas', shop?.defense?.open === false && shop.defense.guarda === 0);
await ask(o, MSG.WorldGuest, { op: 'invite', name: friend.name });
const rich = shop!.pepitas;
shop = await ask(o, MSG.WorldDefense, { op: 'guarda' });
check('compra um guarda', shop?.defense?.guarda === 1 && shop.pepitas === rich - 120, shop?.error);

const def = (kind: string, x: number, z: number) => ({ op: 'add', tool: 'creature', item: { x, z, kind, scale: 9 } });
check('monstro comum é recusado', (await item(owner, world, def('golem-pedra', 40, 0))) === 400);
check('torre não comprada é recusada', (await item(owner, world, def('torre', 40, 0))) === 400);
check('defesa em cima do portal é recusada', (await item(owner, world, def('guarda', 3, 12))) === 400);
check('põe o guarda', (await item(owner, world, def('guarda', 45, 0))) === 200);
check('o segundo guarda é recusado', (await item(owner, world, def('guarda', 50, 0))) === 400);
const rock = (x: number, z: number) => ({ op: 'add', tool: 'rock', item: { x, z, radius: 1, height: 1.2 } });
check('não dá para tapar o cofre', (await item(owner, world, rock(WORLD_VAULT.x + 3, WORLD_VAULT.z))) === 400);

let r = await join(raider, 1);
await walkTo(r, MERCHANT_SPOT, 2.5);
await ask(r, MSG.WorldInvade, { layerId: world });
check('mundo fechado não pode ser invadido', /fechou/.test(r.shop?.error ?? ''), r.shop?.error);
await setRow(world, { vault: 100 });
shop = await ask(o, MSG.WorldDefense, { op: 'open' });
check('o dono abre o mundo', shop?.defense?.open === true && shop.defense.vault === 100);
shop = await ask(o, MSG.WorldDefense, { op: 'torre' });
check('compra uma torre', shop?.defense?.torre === 1, shop?.error);
check('põe a torre', (await item(owner, world, def('torre', 12, -18))) === 200);
check('antes de invadir não entra', await refused(raider, world));
r.room.send(MSG.WorldInvade, { layerId: world });
await sleep(600);
check('o invasor é mandado para o mundo', r.change?.targetLayer === world);
await r.room.leave();

await o.room.leave();
o = await join(owner, world, 1);
const f = await join(friend, world, 1);
r = await join(raider, world, 1);
check('entra marcado como invasor; dono e amigo não', p(r).invader && !p(o).invader && !p(f).invader);
check(
  'o dono é avisado',
  o.notices.some((n) => n.includes('invadindo')),
  o.notices.at(-1),
);
await sleep(700);
check('todos veem a invasão', o.raid?.invader === raider.name && r.raid?.you === true);
check('durante a invasão ninguém constrói', (await item(owner, world, rock(30, 30))) === 409);

// Paz: o dono bate no amigo e não fere.
const hit = (s: Session, at: P) => {
  const a = p(s);
  s.room.send(MSG.Attack, { yaw: Math.atan2(at.x - a.x, at.z - a.z), pitch: 0, rttMs: 0 });
};
// (Todos chegam no mesmo ponto: com distância zero o golpe não tem direção, então um deles se afasta antes.)
await walkTo(f, { x: 6, z: 4 }, 0.5);
await walkTo(o, p(f), 1.5);
const gap = Math.hypot(p(o).x - p(f).x, p(o).z - p(f).z);
check('o dono está ao alcance do amigo', gap > 0.5 && gap < 2.4, gap.toFixed(2));
hit(o, p(f));
await sleep(200);
check('dono e amigo não se ferem', p(f).hp === p(f).maxHp);

await walkTo(r, WORLD_VAULT, 2);
await sleep(3000);
check('o roubo avança perto do cofre', (r.raid?.progress ?? 0) > 0, r.raid?.progress?.toFixed(2));
check('a torre atira no invasor', p(r).hp < p(r).maxHp, p(r).hp);
check('as defesas ignoram quem mora', p(o).hp === p(o).maxHp && p(f).hp === p(f).maxHp);
for (let n = 0; n < 60 && !r.change; n++) await sleep(250);
check('rouba metade do cofre', /roubou 50 /.test(r.raid?.text ?? ''), r.raid?.text);
check('e é mandado para a ilha', r.change?.targetLayer === 1);
await r.room.leave();
const row = await loadWorldRaid(world);
check('o cofre ficou com a outra metade e o escudo ligou', row.vault === 50 && row.shieldUntil > Date.now() + 3.6e6);
check('fica registrado para o dono', row.lastRaid.includes(raider.name), row.lastRaid);
check('não entra de novo', await refused(raider, world));
r = await join(raider, 1);
await walkTo(r, MERCHANT_SPOT, 2.5);
shop = await ask(r, MSG.ShopOpen);
check('recebeu as pepitas', shop?.pepitas === 200, shop?.pepitas);
check('com escudo, o mundo some da lista', !shop?.targets.some((t) => t.layerId === world));
await ask(r, MSG.WorldInvade, { layerId: world });
check('com escudo, não invade', /escudo/.test(r.shop?.error ?? ''), r.shop?.error);

// Segunda invasão: o dono derrota o invasor.
await f.room.leave();
await o.room.leave();
await setRow(world, { shieldUntil: 0, vault: 200 });
o = await join(owner, 1);
await walkTo(o, MERCHANT_SPOT, 2.5);
await ask(o, MSG.WorldDefense, { op: 'open' });
await o.room.leave();
shop = await ask(r, MSG.ShopOpen);
check('sem escudo, aparece na lista', !!shop?.targets.some((t) => t.layerId === world && t.vault === 200));
r.room.send(MSG.WorldInvade, { layerId: world });
await sleep(600);
await r.room.leave();
o = await join(owner, world, 1);
r = await join(raider, world, 1);
await walkTo(r, { x: -6, z: 4 }, 0.5);
for (let n = 0; n < 200 && p(r).alive; n++) {
  await walkTo(o, p(r), 1.6);
  hit(o, p(r));
  await sleep(30);
}
await sleep(500);
check('o dono derrota o invasor', !p(r).alive && /derrotado/.test(o.raid?.text ?? ''), o.raid?.text);
for (let n = 0; n < 30 && !r.change; n++) await sleep(200);
check('derrotado, volta para a ilha', r.change?.targetLayer === 1);
check('o cofre fica intacto', (await loadWorldRaid(world)).vault === 200);
check('depois da invasão dá para construir', (await item(owner, world, rock(30, 30))) === 200);
await r.room.leave();
await o.room.leave();
o = await join(owner, 1);
await walkTo(o, MERCHANT_SPOT, 2.5);
const before = (await ask(o, MSG.ShopOpen))!.pepitas;
shop = await ask(o, MSG.WorldDefense, { op: 'collect' });
check('o dono recolhe o cofre', shop?.pepitas === before + 200 && shop.defense?.vault === 0, shop?.pepitas);
await o.room.leave();
finish();
