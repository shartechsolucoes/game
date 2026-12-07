// Relevo da Camada 1 calculado numa thread separada (reliefWorker.ts). Antes a conta rodava na thread das salas e
// cada edição de relevo ou água parava o jogo para todos (ping alto) por até 1,5 s.
import { Worker } from 'node:worker_threads';
import {
  adoptLayer1Relief,
  buildLayout,
  getLayerCustom,
  layer1WaterPending,
  primeWaterFlow,
  type Layer1Relief,
  type WaterFlow,
} from '@ambar/shared';

type Result = { relief: Layer1Relief; flow: WaterFlow | undefined };

/** Sem pedidos por este tempo, a thread é encerrada: ela guarda uma cópia do mapa inteiro (~200 MB). */
const IDLE_MS = 60_000;

let worker: Worker | undefined;
let idleTimer: ReturnType<typeof setTimeout> | undefined;
let nextId = 1;
let running: Promise<void> | undefined;
let again = false;
const waiting = new Map<number, { resolve: (r: Result) => void; reject: (e: Error) => void }>();

function getWorker(): Worker {
  if (idleTimer) clearTimeout(idleTimer);
  idleTimer = undefined;
  if (worker) return worker;
  // Em dev (tsx) roda o .ts; no build o esbuild gera dist/reliefWorker.js ao lado do index.js.
  // A thread não herda o carregador do tsx (nem com --import no execArgv): o Node recusava o .ts, a thread morria e a
  // água nunca era recalculada depois de uma edição. Em dev ela registra o tsx antes de abrir o arquivo.
  const w = import.meta.url.endsWith('.ts')
    ? new Worker(
        `import('tsx/esm/api').then((m) => { m.register(); return import(${JSON.stringify(new URL('./reliefWorker.ts', import.meta.url).href)}); });`,
        { eval: true },
      )
    : new Worker(new URL('./reliefWorker.js', import.meta.url));
  type Msg = { id: number; relief: Layer1Relief & { data: Float64Array; baseData?: Float64Array }; flow?: WaterFlow };
  w.on('message', ({ id, relief, flow }: Msg) => {
    waiting.get(id)?.resolve({
      relief: {
        ...relief,
        data: Array.from(relief.data),
        baseData: relief.baseData ? Array.from(relief.baseData) : undefined,
      },
      flow,
    });
    waiting.delete(id);
  });
  w.on('error', (err) => console.error('[relevo] erro na thread do relevo', err));
  w.on('exit', () => {
    if (worker === w) worker = undefined;
    // Pedidos sem resposta: a próxima edição pede de novo.
    for (const p of waiting.values()) p.reject(new Error('thread do relevo encerrada'));
    waiting.clear();
  });
  w.unref();
  worker = w;
  return w;
}

function compute(): Promise<Result> {
  const id = nextId++;
  return new Promise((resolve, reject) => {
    const w = getWorker();
    waiting.set(id, { resolve, reject });
    w.postMessage({ id, custom: getLayerCustom(1) });
  });
}

/**
 * Recalcula o relevo da Camada 1 com os dados atuais do editor e passa a usá-lo (adoptLayer1Relief). Pedidos durante
 * uma conta em andamento viram uma conta só, feita logo depois com os dados mais novos. Resolve quando termina.
 */
export function refreshLayer1Relief(): Promise<void> {
  if (running) {
    again = true;
    return running;
  }
  running = (async () => {
    do {
      again = false;
      const t0 = performance.now();
      try {
        const { relief, flow } = await compute();
        adoptLayer1Relief(relief);
        // Rios já calculados na thread: a física não refaz a conta na primeira consulta à água.
        const level = buildLayout(1, { deferRelief: true });
        if (flow && !layer1WaterPending()) primeWaterFlow(level, flow);
        console.log(`[relevo] Camada 1 recalculada na thread (${Math.round(performance.now() - t0)} ms)`);
      } catch (err) {
        console.error('[relevo] falha ao recalcular', err);
        break;
      }
    } while (again);
  })().finally(() => {
    running = undefined;
    if (idleTimer) clearTimeout(idleTimer);
    idleTimer = setTimeout(() => void worker?.terminate(), IDLE_MS);
    idleTimer.unref();
  });
  return running;
}
