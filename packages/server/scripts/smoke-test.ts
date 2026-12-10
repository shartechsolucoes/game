// Teste rápido de fumaça: dois jogadores entram, se movem e o servidor rejeita trapaça.
// Uso: com o servidor rodando, `npm run test:smoke` (raiz).

import { Client, type Room } from '@colyseus/sdk';
import {
  CLASS_DEFS,
  LAYER_ROOM,
  MSG,
  WALK_SPEED,
  buildLayer1,
  cellKey,
  worldToCell,
  type HitEvent,
  type HurtEvent,
  type PlayerInput,
  type SpellFxEvent,
} from '@ambar/shared';

const URL = process.env.SERVER_URL ?? 'http://127.0.0.1:2567';
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

let failures = 0;
function check(label: string, ok: boolean, detail = '') {
  console.log(`${ok ? 'OK  ' : 'FALHA'} ${label}${detail ? ` (${detail})` : ''}`);
  if (!ok) failures++;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyRoom = Room<any, any>;
const me = (room: AnyRoom) => room.state.players.get(room.sessionId);

async function walk(room: AnyRoom, seconds: number, opts: Partial<PlayerInput> = {}, dt = 1 / 60) {
  let seq = (me(room)?.lastSeq ?? 0) + 1;
  const steps = Math.round(seconds / dt);
  for (let i = 0; i < steps; i++) {
    const input: PlayerInput = {
      seq: seq++,
      forward: 1,
      right: 0,
      jump: false,
      sprint: false,
      yaw: 0,
      pitch: 0,
      dt,
      ...opts,
    };
    room.send(MSG.Input, input);
    await sleep(dt * 1000);
  }
  await sleep(250);
}

// Nomes novos a cada execução: posições salvas de execuções anteriores não podem interferir.
// Seis dígitos: com três, as contas de teste antigas no banco já esbarravam no mesmo nome ("usuário já existe").
const run = Math.floor(Math.random() * 900000 + 100000);
const nameA = `Ana${run}`;
const nameB = `Beto${run}`;
const client = new Client(URL);

/** Cria uma conta de teste e devolve o token de login. */
async function register(username: string): Promise<string> {
  const res = await fetch(`${URL}/api/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username, password: 'senha-de-teste-123' }),
  });
  const data = (await res.json()) as { token?: string; error?: string };
  if (!data.token) throw new Error(`não consegui criar a conta ${username}: ${data.error ?? res.status}`);
  return data.token;
}

// Entrar sem token tem que ser recusado.
let guestRejected = false;
await client.joinOrCreate(LAYER_ROOM, { name: `Intruso${run}`, layerId: 1, playerClass: 'vanguard' }).catch(() => {
  guestRejected = true;
});
check('entrar sem login é recusado', guestRejected);

const a = await client.joinOrCreate(LAYER_ROOM, {
  name: nameA,
  token: await register(nameA),
  layerId: 1,
  playerClass: 'vanguard',
});
const b = await client.joinOrCreate(LAYER_ROOM, {
  name: nameB,
  token: await register(nameB),
  layerId: 1,
  playerClass: 'tracker',
});
await sleep(300);

check('os dois jogadores estão na mesma sala', a.roomId === b.roomId);
// Pelos ids, e não pela conta: pode haver gente jogando na mesma sala.
check(
  'A vê os 2 jogadores',
  [a, b].every((r) => a.state.players.has(r.sessionId)),
  `viu ${a.state.players.size}`,
);
check('B vê o nome de A', b.state.players.get(a.sessionId)?.name === nameA);

// Movimento normal: 1 s andando para a frente ≈ WALK_SPEED metros
const z0 = me(a).z;
await walk(a, 1);
const moved = me(a).z - z0;
check('A andou cerca de 5 m em 1 s', moved > WALK_SPEED * 0.7 && moved <= WALK_SPEED * 1.05, `${moved.toFixed(2)} m`);
check(
  'estado sem NaN (y, vy, pitch)',
  [me(a).y, me(a).vy, me(a).pitch].every(Number.isFinite),
  `y=${me(a).y} pitch=${me(a).pitch}`,
);
check('B vê A se mover', Math.abs(b.state.players.get(a.sessionId).z - me(a).z) < 0.01);

// Trapaça 1: dt gigante num único input
const z1 = me(a).z;
a.send(MSG.Input, {
  seq: me(a).lastSeq + 1,
  forward: 1,
  right: 0,
  jump: false,
  sprint: false,
  yaw: 0,
  pitch: 0,
  dt: 10,
});
await sleep(300);
const jump1 = me(a).z - z1;
check('dt de 10 s não teleporta', jump1 < 0.5, `${jump1.toFixed(2)} m`);

// Trapaça 2: rajada de inputs (speed hack) — 200 inputs de 1/60 s de uma vez
const z2 = me(a).z;
let seq = me(a).lastSeq + 1;
for (let i = 0; i < 200; i++) {
  a.send(MSG.Input, { seq: seq++, forward: 1, right: 0, jump: false, sprint: false, yaw: 0, pitch: 0, dt: 1 / 60 });
}
await sleep(300);
const burst = me(a).z - z2;
check(
  'rajada de 200 inputs é limitada pelo tempo real',
  burst < WALK_SPEED * 0.6,
  `${burst.toFixed(2)} m (sem limite seria ${((200 / 60) * WALK_SPEED).toFixed(1)} m)`,
);

// Trapaça 3: input malformado
a.send(MSG.Input, { seq: 'x', forward: NaN });
await sleep(150);
check('input malformado é ignorado', Number.isFinite(me(a).z));

// Limite do mapa. A Camada 1 é o mapa do mundo.glb (grade de alturas com bordas), não um círculo: onde a borda
// fica depende do ponto de nascimento, então o teste confere se o jogador terminou num bloco aberto do mapa real,
// e não a distância até a origem.
await walk(a, 10, { sprint: true }, 1 / 30);
const [endCx, endCz] = worldToCell(me(a).x, me(a).z);
check(
  'limite do mapa segura o jogador',
  buildLayer1().openCells.has(cellKey(endCx, endCz)),
  `posição (${me(a).x.toFixed(1)}, ${me(a).z.toFixed(1)}), bloco ${endCx},${endCz}`,
);

// Combate: depois de toda a caminhada acima, A e B estão bem distantes um do outro.
// Ataque corpo a corpo de A (Vanguarda) fora de alcance não deve causar dano em B.
const bHpBefore = me(b).hp;
a.send(MSG.Attack, { yaw: me(a).yaw, pitch: 0, rttMs: 20 });
await sleep(200);
const bHpAfterOne = me(b).hp;
check(
  'ataque corpo a corpo fora de alcance não causa dano',
  bHpAfterOne === bHpBefore,
  `${bHpBefore} -> ${bHpAfterOne}`,
);

// Ataques não têm recarga: a arma não fica em recarga depois de um golpe (cooldownMs 0).
const vanguardCooldown = CLASS_DEFS.vanguard.weapon.cooldownMs;
check('golpe da arma não tem recarga', vanguardCooldown === 0, `cooldown ${vanguardCooldown} ms`);
a.send(MSG.Attack, { yaw: me(a).yaw, pitch: 0, rttMs: 20 });
await sleep(50);
check('depois de um golpe a arma continua pronta', me(a).attackReadyAt <= Date.now() + 20);

// Magias (Q, R, Z, X): a Faísca gasta energia, entra em recarga e chega a B pelo efeito compartilhado.
let fxSeen = false;
b.onMessage(MSG.SpellFx, (ev: { casterId: string }) => {
  if (ev.casterId === a.sessionId) fxSeen = true;
});
const energyBeforeSpell = me(a).energy;
a.send(MSG.Spell, { slot: 1, yaw: me(a).yaw, pitch: 0, rttMs: 20 });
await sleep(150);
check(
  'magia 1 (Faísca) consome energia e entra em recarga',
  me(a).energy < energyBeforeSpell && me(a).spell1ReadyAt > Date.now(),
  `energia ${energyBeforeSpell} -> ${me(a).energy}`,
);
check('B recebe o efeito da magia de A', fxSeen);

// Conjurar de novo durante a recarga é ignorado.
const readyBefore = me(a).spell1ReadyAt;
a.send(MSG.Spell, { slot: 1, yaw: me(a).yaw, pitch: 0, rttMs: 20 });
await sleep(100);
check('magia em recarga é ignorada', me(a).spell1ReadyAt === readyBefore);

// Confirmação de acerto: A vai para junto de B (teletransporte de administrador; em dev, sem ADMIN_USERS, vale para toda
// conta) e golpeia. A recebe a marca de acerto, com o dano que B perdeu de verdade, e B recebe de onde veio.
let hit: HitEvent | null = null;
let hurt: HurtEvent | null = null;
a.onMessage(MSG.Hit, (ev: HitEvent) => (hit = ev));
b.onMessage(MSG.Hurt, (ev: HurtEvent) => (hurt = ev));
a.send(MSG.Teleport, { x: me(b).x, z: me(b).z - 1.5 });
await sleep(500);
if (Math.hypot(me(a).x - me(b).x, me(a).z - me(b).z) < 2) {
  const before = me(b).hp;
  a.send(MSG.Attack, { yaw: 0, pitch: 0, rttMs: 20 });
  await sleep(250);
  const lost = before - me(b).hp;
  const got = hit as HitEvent | null;
  check(
    'quem acerta recebe a confirmação com o dano certo',
    lost > 0 && got?.amount === lost,
    `B perdeu ${lost}, aviso ${got?.amount}`,
  );
  check('quem leva o golpe recebe de onde veio', (hurt as HurtEvent | null)?.amount === lost);

  // Bola de Fogo: explode em quem está no caminho (antes passava direto e estourava 22 m à frente) e segue a mira.
  const castFireball = async (pitch: number) => {
    a.send(MSG.Teleport, { x: me(b).x, z: me(b).z - 7 });
    await sleep(400);
    const dx = me(b).x - me(a).x;
    const dz = me(b).z - me(a).z;
    const down = Math.atan2(me(a).y + 1.6 - (me(b).y + 0.9), Math.hypot(dx, dz));
    const hp = me(b).hp;
    blast = null;
    a.send(MSG.Spell, { slot: 2, yaw: Math.atan2(dx, dz), pitch: down + pitch, rttMs: 20 });
    await sleep(900);
    const ev = blast as SpellFxEvent | null;
    return { lost: hp - me(b).hp, miss: ev ? Math.hypot(ev.ex - me(b).x, ev.ez - me(b).z) : NaN };
  };
  let blast: SpellFxEvent | null = null;
  a.onMessage(MSG.SpellFx, (ev: SpellFxEvent) => (blast = ev));
  const direct = await castFireball(0);
  check(
    'Bola de Fogo explode no alvo e causa dano',
    direct.lost > 0 && direct.miss < 1.5,
    `B perdeu ${direct.lost}, explosão a ${direct.miss.toFixed(1)} m dele`,
  );
  await sleep(3600); // recarga
  const high = await castFireball(-0.9);
  check('Bola de Fogo mirada para o alto não acerta quem está no chão', high.lost <= 0 && high.miss > 3);
} else console.log('PULA  confirmação de acerto (a conta de teste não é administradora)');

await a.leave();
await sleep(1000); // a saída passa pelo servidor (que salva o jogador) antes de chegar a B
check('B vê A sair', !b.state.players.has(a.sessionId));
await b.leave();

console.log(failures ? `\n${failures} falha(s).` : '\nTudo certo.');
process.exit(failures ? 1 : 0);
