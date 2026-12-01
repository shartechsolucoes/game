// Gera modelos 3D a partir de imagens com a API do Meshy (image-to-3D), otimiza e registra cada um.
//
// 1. Ponha MESHY_API_KEY no .env (chave em https://www.meshy.ai/developers/keys; a API exige plano pago).
// 2. Salve as imagens de referência em assets-src/meshy/<nome>.png (ou .jpg/.webp). O nome vira o arquivo do jogo.
// 3. node scripts/meshy-generate.mjs            gera tudo o que ainda não existe
//    node scripts/meshy-generate.mjs aguia totem  só esses
//
// Cada modelo texturizado custa ~30 créditos. O script guarda o id de cada tarefa em assets-src/meshy/tasks.json:
// se cair no meio, rodar de novo retoma a mesma tarefa em vez de pagar outra. O Meshy apaga o resultado em 3 dias,
// então o GLB é baixado na hora. Saída: packages/client/public/assets/meshy/<nome>.glb (texturas WebP 1024 px).

import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync } from 'node:fs';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, extname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { normalizeGlb } from './normalize-glb.mjs';

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const SRC = join(ROOT, 'assets-src', 'meshy');
const OUT = join(ROOT, 'packages', 'client', 'public', 'assets', 'meshy');
const TASKS = join(SRC, 'tasks.json');
const REGISTRY = join(ROOT, 'assets-licenses.json');
const CLI = join(ROOT, 'node_modules', '@gltf-transform', 'cli', 'bin', 'cli.js');
const API = 'https://api.meshy.ai/openapi/v1/image-to-3d';
const LICENSE = 'Meshy-Generated';
/** Tarefas ao mesmo tempo (o plano Pro permite 10). */
const PARALLEL = 3;
const MIME = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp' };

async function readKey() {
  if (process.env.MESHY_API_KEY) return process.env.MESHY_API_KEY;
  const env = existsSync(join(ROOT, '.env')) ? await readFile(join(ROOT, '.env'), 'utf8') : '';
  return env
    .match(/^MESHY_API_KEY=(.+)$/m)?.[1]
    .trim()
    .replace(/^["']|["']$/g, '');
}

const key = await readKey();
if (!key) {
  console.error('Falta MESHY_API_KEY no .env (crie em https://www.meshy.ai/developers/keys).');
  process.exit(1);
}
const headers = { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' };

await mkdir(SRC, { recursive: true });
await mkdir(OUT, { recursive: true });
const wanted = new Set(process.argv.slice(2));
// Com assets-src/meshy/plan.json, gera só o que o plano lista (nome no jogo -> imagem e opções); sem ele, cada
// imagem da pasta vira um modelo com o mesmo nome.
const PLAN = join(SRC, 'plan.json');
const plan = existsSync(PLAN) ? JSON.parse(await readFile(PLAN, 'utf8')) : null;
const images = (
  plan
    ? Object.entries(plan)
        .filter(([name]) => !name.startsWith('_'))
        .map(([name, opt]) => ({ name, file: join(SRC, opt.image), mime: MIME[extname(opt.image).toLowerCase()], opt }))
    : readdirSync(SRC)
        .filter((f) => MIME[extname(f).toLowerCase()])
        .map((f) => ({
          name: f.slice(0, -extname(f).length),
          file: join(SRC, f),
          mime: MIME[extname(f).toLowerCase()],
          opt: {},
        }))
).filter((i) => (wanted.size ? wanted.has(i.name) : !existsSync(join(OUT, `${i.name}.glb`))));
const missing = images.filter((i) => !i.mime || !existsSync(i.file));
if (missing.length) {
  console.error(`Imagem não encontrada: ${missing.map((i) => i.file).join(', ')}`);
  process.exit(1);
}
if (!images.length) {
  console.log(`Nada a gerar. Ponha imagens em ${SRC} (ou passe nomes que já existem para refazer).`);
  process.exit(0);
}
const tasks = existsSync(TASKS) ? JSON.parse(await readFile(TASKS, 'utf8')) : {};
const saveTasks = () => writeFile(TASKS, JSON.stringify(tasks, null, 2) + '\n');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function create(image) {
  const data = (await readFile(image.file)).toString('base64');
  const res = await fetch(API, {
    method: 'POST',
    headers,
    body: JSON.stringify({
      image_url: `data:${image.mime};base64,${data}`,
      ai_model: 'latest',
      should_texture: true,
      enable_pbr: false, // estilo de brinquedo: cor lisa basta, e o arquivo fica leve
      should_remesh: true,
      topology: 'triangle',
      target_polycount: image.opt.polycount ?? 20000,
      ...(image.opt.texture_prompt ? { texture_prompt: image.opt.texture_prompt } : {}),
      target_formats: ['glb'],
    }),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`HTTP ${res.status}: ${body.message ?? JSON.stringify(body)}`);
  return body.result;
}

async function wait(id, name) {
  for (;;) {
    const res = await fetch(`${API}/${id}`, { headers });
    if (res.status === 429) {
      await sleep(Number(res.headers.get('retry-after') ?? 5) * 1000);
      continue;
    }
    const task = await res.json();
    if (task.status === 'SUCCEEDED') return task;
    if (task.status === 'FAILED' || task.status === 'CANCELED') {
      throw new Error(`tarefa ${task.status}: ${task.task_error?.message ?? 'sem detalhe'}`);
    }
    process.stdout.write(`  ${name}: ${task.status} ${task.progress ?? 0}%\r`);
    await sleep(8000);
  }
}

async function run(image) {
  let id = tasks[image.name];
  if (!id) {
    id = await create(image);
    tasks[image.name] = id;
    await saveTasks();
    console.log(`${image.name}: tarefa ${id} criada`);
  } else console.log(`${image.name}: retomando tarefa ${id}`);
  const task = await wait(id, image.name);
  const raw = join(tmpdir(), `meshy-${image.name}-${Date.now()}.glb`);
  const res = await fetch(task.model_urls.glb);
  if (!res.ok) throw new Error(`download HTTP ${res.status}`);
  await writeFile(raw, Buffer.from(await res.arrayBuffer()));
  // Sem Meshopt/Draco (o decodificador viria de uma CDN externa); texturas WebP de até 1024 px.
  execFileSync(
    process.execPath,
    [
      CLI,
      'optimize',
      raw,
      join(OUT, `${image.name}.glb`),
      '--compress',
      'false',
      '--texture-compress',
      'webp',
      '--texture-size',
      '1024',
    ],
    { stdio: 'inherit' },
  );
  await rm(raw, { force: true });
  await normalizeGlb(join(OUT, `${image.name}.glb`)); // base no chão e 1 m de altura (o catálogo dá a altura real)
  delete tasks[image.name];
  await saveTasks();
  return { name: image.name, id, credits: task.consumed_credits };
}

const registry = JSON.parse(await readFile(REGISTRY, 'utf8'));
let failures = 0;
for (let i = 0; i < images.length; i += PARALLEL) {
  const batch = await Promise.allSettled(images.slice(i, i + PARALLEL).map(run));
  batch.forEach((r, k) => {
    const name = images[i + k].name;
    if (r.status === 'fulfilled') {
      registry.assets[`meshy/${name}.glb`] = {
        license: LICENSE,
        source: `Meshy image-to-3D (tarefa ${r.value.id}), imagem assets-src/meshy/${name}`,
        author: 'Gerado com Meshy pela conta do projeto',
        retrieved: new Date().toISOString().slice(0, 10),
      };
      console.log(`OK ${name} (${r.value.credits ?? '?'} créditos)`);
    } else {
      failures++;
      console.error(`FALHOU ${name}: ${r.reason.message}`);
    }
  });
  await writeFile(REGISTRY, JSON.stringify(registry, null, 2) + '\n');
}
process.exit(failures ? 1 : 0);
