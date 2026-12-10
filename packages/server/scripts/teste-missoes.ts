// Teste das missões com o servidor rodando (`npm run dev`): uma conta nova entra na Camada 1, recebe a primeira missão,
// e o progresso só anda quando o servidor vê o jogador no lugar. Conclui "Desembarque" (boca da caverna),
// "O Portal Fechado" (portal para a Subterra) e "Ecos da Subterra" (5 salões), confere que a recompensa chega e que,
// ao sair e entrar de novo, o progresso volta do banco. Antes, confere a conta dos lugares (questPlaceHits) sem rede.
// Usa o teletransporte de administrador: em dev, sem ADMIN_USERS no .env, toda conta logada pode.
// Rode com: npx tsx scripts/teste-missoes.ts (em packages/server)

import { Client, type Room } from '@colyseus/sdk';
import {
  LAYER_ROOM,
  MSG,
  QUESTS,
  QUEST_ORDER,
  SUBTERRA,
  SUBTERRA_LAYER,
  SUBTERRA_ORIGIN,
  caveDescentRoute,
  buildLayout,
  groundHeight,
  questMarker,
  questPlaceHits,
  type QuestState,
} from '@ambar/shared';

const URL = process.env.SERVER_URL ?? 'http://127.0.0.1:2567';
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

let failures = 0;
function check(label: string, ok: boolean, detail = '') {
  console.log(`${ok ? 'OK   ' : 'FALHA'} ${label}${detail ? ` (${detail})` : ''}`);
  if (!ok) failures++;
}

// ---------------------------------------------------------------------------------------------------------------
// Conta dos lugares, sem servidor

const caveMouth = QUESTS.desembarque.objectives[0].place;
if (caveMouth?.kind !== 'spot') throw new Error('Desembarque sem lugar');
check(
  'boca da caverna conta só na Camada 1',
  questPlaceHits(QUESTS.desembarque, {}, 1, caveMouth.x, 50, caveMouth.z).length === 1 &&
    questPlaceHits(QUESTS.desembarque, {}, 2, caveMouth.x, 50, caveMouth.z).length === 0,
);
check(
  'longe da boca não conta',
  questPlaceHits(QUESTS.desembarque, {}, 1, caveMouth.x + 40, 50, caveMouth.z).length === 0,
);
const [h0, h1] = SUBTERRA.saloes;
const O = SUBTERRA_ORIGIN;
const hallHit = questPlaceHits(QUESTS.ecos, {}, 1, h1.x + O.x, h1.chao + O.y, h1.z + O.z);
check(
  'na ilha, em cima do salão, ele não conta',
  questPlaceHits(QUESTS.ecos, {}, 1, h1.x + O.x, 40, h1.z + O.z).length === 0,
);
check('salão conta com a marca dele', hallHit[0]?.mark === `hall:${h1.nome}`, JSON.stringify(hallHit));
check(
  'salão já visitado não conta de novo',
  questPlaceHits(QUESTS.ecos, { halls: 1, [`hall:${h1.nome}`]: 1 }, 1, h1.x + O.x, h1.chao + O.y, h1.z + O.z).length ===
    0,
);
check(
  'bússola aponta o salão mais perto que falta',
  questMarker(QUESTS.ecos, { halls: 1, [`hall:${h0.nome}`]: 1 }, 1, h0.x + O.x, h0.z + O.z, () => undefined, O.y)
    ?.label !== h0.nome,
);

// Abismo: só conta no fundo do poço (o ponto mais baixo do salão), não na beira.
{
  const sub = buildLayout(SUBTERRA_LAYER);
  const abyss = SUBTERRA.saloes.find((h) => h.nome === 'Salão do Abismo');
  if (!abyss) throw new Error('Subterra sem Salão do Abismo');
  let low = { y: Infinity, x: 0, z: 0 };
  for (let dx = -abyss.r * 1.2; dx <= abyss.r * 1.2; dx += 1)
    for (let dz = -abyss.r * 1.2; dz <= abyss.r * 1.2; dz += 1) {
      if (Math.hypot(dx, dz) > abyss.r * 1.2) continue;
      const y = groundHeight(sub, abyss.x + dx, abyss.z + dz);
      if (y < low.y) low = { y, x: abyss.x + dx, z: abyss.z + dz };
    }
  check(
    'fundo do abismo conta',
    questPlaceHits(QUESTS.abismo, {}, 1, low.x + O.x, low.y + O.y, low.z + O.z).some((h) => h.key === 'abyss'),
    `fundo ${(abyss.chao - low.y).toFixed(1)} m abaixo do salão`,
  );
  check(
    'beira do abismo não conta',
    !questPlaceHits(QUESTS.abismo, {}, 1, low.x + O.x, abyss.chao + O.y, low.z + O.z).some((h) => h.key === 'abyss'),
  );
}

// Toda missão da sequência existe e tem objetivo.
check(
  'sequência só com missões que existem',
  QUEST_ORDER.every((id) => QUESTS[id]?.objectives.length),
);

// ---------------------------------------------------------------------------------------------------------------
// Com o servidor

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyRoom = Room<any, any>;
const run = Math.floor(Math.random() * 900000 + 100000);
const name = `Missao${run}`;
const client = new Client(URL);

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

/** Entra numa camada e guarda a última missão e os eventos que o servidor mandar. */
async function join(layerId: number, fromLayer?: number) {
  const room: AnyRoom = await client.joinOrCreate(LAYER_ROOM, { token, layerId, fromLayer, playerClass: 'vanguard' });
  const seen = { quest: null as QuestState | null, pepitas: -1, layerChange: -1 };
  room.onMessage(MSG.Quest, (q: QuestState) => (seen.quest = q));
  room.onMessage(MSG.Wallet, (w: { pepitas: number }) => (seen.pepitas = w.pepitas));
  room.onMessage(MSG.LayerChange, (e: { targetLayer: number }) => (seen.layerChange = e.targetLayer));
  // Ouvintes que este teste não usa (o servidor manda ao entrar).
  for (const m of Object.values(MSG))
    if (![MSG.Quest, MSG.Wallet, MSG.LayerChange].includes(m)) room.onMessage(m, () => {});
  return { room, seen };
}

/** Espera até a condição valer (ou o prazo acabar). */
async function until(cond: () => boolean, ms: number) {
  const end = Date.now() + ms;
  while (!cond() && Date.now() < end) await sleep(100);
  return cond();
}

const teleport = (room: AnyRoom, x: number, z: number, y?: number) => room.send(MSG.Teleport, { x, z, y });
const progressText = (q: QuestState | null) =>
  q ? `${q.id}: ${q.objectives.map((o) => `${o.current}/${o.target}`).join(', ')}${q.done ? ' (concluída)' : ''}` : '—';

const token = await register(name);

// Camada 1: primeira missão
let s = await join(1);
await until(() => s.seen.quest !== null, 5000);
check('recebe a primeira missão ao entrar', s.seen.quest?.id === 'desembarque', progressText(s.seen.quest));
await sleep(1200);
check('no nascimento a missão não anda', s.seen.quest?.objectives[0].current === 0, progressText(s.seen.quest));

// O cliente não tem como dizer "completei": mensagem inventada é ignorada.
s.room.send('quest:complete', { id: 'desembarque' });
s.room.send(MSG.Quest, { id: 'desembarque', done: true });
await sleep(800);
check('mensagem do cliente não conclui missão', s.seen.quest?.done === false, progressText(s.seen.quest));
// O servidor derruba quem manda mensagem que não existe: entra de novo e confere que nada foi salvo.
if (s.room.connection.isOpen) await s.room.leave();
s = await join(1);
await until(() => s.seen.quest !== null, 5000);
check('depois de entrar de novo, segue sem concluir', s.seen.quest?.done === false, progressText(s.seen.quest));

// Chega à boca da caverna
s.seen.pepitas = -1;
teleport(s.room, caveMouth.x, caveMouth.z);
await until(() => s.seen.quest?.done === true, 4000);
check('chegar à boca da caverna conclui o Desembarque', s.seen.quest?.done === true, progressText(s.seen.quest));
await until(() => s.seen.pepitas >= 0, 3000);
check('recompensa em Pepitas chega', s.seen.pepitas >= QUESTS.desembarque.reward, `saldo ${s.seen.pepitas}`);
await until(() => s.seen.quest?.id === 'portal_antigo', 6000);
check('a próxima missão começa', s.seen.quest?.id === 'portal_antigo', progressText(s.seen.quest));

// Chega ao pé da descida, na mesma sala: não há troca de camada.
const end = caveDescentRoute(buildLayout(1).cave!).at(-1)!;
teleport(s.room, end.x, end.z, end.y);
await until(() => s.seen.quest?.done === true, 4000);
check('chegar à Subterra a pé conclui A Descida', s.seen.quest?.done === true, progressText(s.seen.quest));
check('sem trocar de camada', s.seen.layerChange === -1);
await until(() => s.seen.quest?.id === 'ecos', 6000);

// O Salão da Chegada e mais quatro completam "Ecos da Subterra".
teleport(s.room, O.x, O.z, O.y);
await until(() => s.seen.quest?.id === 'ecos' && s.seen.quest.objectives[0].current >= 1, 6000);
check('na Subterra a missão é Ecos, com a chegada contada', s.seen.quest?.id === 'ecos', progressText(s.seen.quest));
const others = SUBTERRA.saloes.filter((h) => h.nome !== 'Salão da Chegada').slice(0, 4);
for (const h of others) {
  teleport(s.room, h.x + O.x, h.z + O.z, h.chao + O.y);
  await sleep(900);
}
await until(() => s.seen.quest?.done === true, 3000);
check('cinco salões concluem Ecos da Subterra', s.seen.quest?.done === true, progressText(s.seen.quest));
check(
  'o aviso diz o salão visitado',
  s.seen.quest?.justMarked === `hall:${others[others.length - 1].nome}`,
  s.seen.quest?.justMarked ?? '—',
);
await s.room.leave();
await sleep(500);

// Entrar de novo: o progresso volta do banco.
s = await join(1);
await until(() => s.seen.quest !== null, 6000);
check(
  'ao voltar, a missão ativa é a seguinte (salva no banco)',
  s.seen.quest?.id === 'coletor',
  progressText(s.seen.quest),
);
await s.room.leave();

console.log(failures ? `\n${failures} falha(s).` : '\nTudo certo.');
process.exit(failures ? 1 : 0);
