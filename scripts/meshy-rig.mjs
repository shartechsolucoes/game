// Põe esqueleto e animações num personagem pela API do Meshy (rigging automático + biblioteca de animações).
// Uso: node scripts/meshy-rig.mjs <nome> <modelo.glb> <action_id,action_id,...> [altura em m, padrão 1.8]
//
// O modelo precisa ser um humanoide texturizado, de frente para +Z, sem peças soltas ao lado (use antes
// scripts/isolar-personagem.mjs). Custo: 5 créditos o rigging + 3 por animação (até 10 numa tarefa).
// Os ids das tarefas ficam em assets-src/meshy/tasks.json (`rig:<nome>`, `anim:<nome>`): rodar de novo retoma a
// mesma tarefa em vez de pagar outra. Ids das animações: GET /openapi/v1/animations/library?search=... (grátis).
//
// Saída em assets-src/meshy/personagens/: <nome>-rig.glb (personagem com esqueleto), <nome>-walking.glb,
// <nome>-running.glb (animações básicas do rigging) e <nome>-acoes.glb (uma animação por id pedido).
// Para juntar tudo num GLB só: scripts/juntar-animacoes.mjs.

import { existsSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const OUT = join(ROOT, 'assets-src', 'meshy', 'personagens');
const TASKS = join(ROOT, 'assets-src', 'meshy', 'tasks.json');
const API = 'https://api.meshy.ai/openapi/v1';

const [nome, modelo, acoesArg, alturaArg = '1.8'] = process.argv.slice(2);
if (!nome || !modelo || !acoesArg) {
  console.error('Uso: node scripts/meshy-rig.mjs <nome> <modelo.glb> <action_id,...> [altura]');
  process.exit(1);
}
const acoes = acoesArg.split(',').map(Number);
if (acoes.length > 10 || acoes.some((n) => !Number.isInteger(n))) {
  console.error('Até 10 ids inteiros, separados por vírgula.');
  process.exit(1);
}

const env = existsSync(join(ROOT, '.env')) ? await readFile(join(ROOT, '.env'), 'utf8') : '';
const key =
  process.env.MESHY_API_KEY ??
  env
    .match(/^MESHY_API_KEY=(.+)$/m)?.[1]
    .trim()
    .replace(/^["']|["']$/g, '');
if (!key) {
  console.error('Falta MESHY_API_KEY no .env.');
  process.exit(1);
}
const headers = { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' };

const tasks = existsSync(TASKS) ? JSON.parse(await readFile(TASKS, 'utf8')) : {};
const salvarTarefas = () => writeFile(TASKS, JSON.stringify(tasks, null, 2) + '\n');

async function api(method, path, body) {
  const res = await fetch(`${API}${path}`, { method, headers, body: body ? JSON.stringify(body) : undefined });
  const texto = await res.text();
  if (!res.ok) throw new Error(`${method} ${path}: ${res.status} ${texto.slice(0, 400)}`);
  return JSON.parse(texto);
}

/** Espera a tarefa terminar e devolve o resultado. */
async function esperar(tipo, id) {
  for (;;) {
    const t = await api('GET', `/${tipo}/${id}`);
    if (t.status === 'SUCCEEDED') return t;
    if (t.status === 'FAILED' || t.status === 'CANCELED') {
      throw new Error(`${tipo} ${id}: ${t.status} ${JSON.stringify(t.task_error)}`);
    }
    process.stdout.write(`\r${tipo}: ${t.status} ${t.progress ?? 0}%   `);
    await new Promise((r) => setTimeout(r, 5000));
  }
}

async function baixar(url, arquivo) {
  if (!url) return;
  const res = await fetch(url);
  if (!res.ok) throw new Error(`download ${arquivo}: ${res.status}`);
  await writeFile(join(OUT, arquivo), Buffer.from(await res.arrayBuffer()));
  console.log(`\nBaixado: ${arquivo}`);
}

await mkdir(OUT, { recursive: true });

// 1. Rigging (retoma a tarefa salva, se houver).
const chaveRig = `rig:${nome}`;
if (!tasks[chaveRig]) {
  const glb = await readFile(modelo);
  const { result } = await api('POST', '/rigging', {
    model_url: `data:application/octet-stream;base64,${glb.toString('base64')}`,
    height_meters: Number(alturaArg),
    skeleton_template: 'mixamo', // ossos mixamorig:* (o jogo trava o deslocamento do osso Hips)
  });
  tasks[chaveRig] = result;
  await salvarTarefas();
}
const rig = await esperar('rigging', tasks[chaveRig]);
console.log(`\nRigging pronto (${rig.consumed_credits ?? '?'} créditos).`);
await baixar(rig.result.rigged_character_glb_url, `${nome}-rig.glb`);
await baixar(rig.result.basic_animations?.walking_glb_url, `${nome}-walking.glb`);
await baixar(rig.result.basic_animations?.running_glb_url, `${nome}-running.glb`);

// 2. Animações da biblioteca, todas numa tarefa (um clipe por id, na ordem pedida).
const chaveAnim = `anim:${nome}:${acoes.join(',')}`;
if (!tasks[chaveAnim]) {
  const { result } = await api('POST', '/animations', { rig_task_id: tasks[chaveRig], action_ids: acoes });
  tasks[chaveAnim] = result;
  await salvarTarefas();
}
const anim = await esperar('animations', tasks[chaveAnim]);
console.log(`\nAnimações prontas (${anim.consumed_credits ?? '?'} créditos).`);
await baixar(anim.result.animation_glb_url, `${nome}-acoes.glb`);
