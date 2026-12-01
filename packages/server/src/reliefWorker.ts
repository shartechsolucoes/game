// Thread do relevo da Camada 1: faz a conta pesada (pinceladas, mar, vales, lagos e rios; 0,5 a 2 s) fora da thread
// das salas, que seguem rodando. Recebe os dados do editor e devolve o resultado (ver relief.ts).
import { parentPort } from 'node:worker_threads';
import {
  adoptLayer1Relief,
  buildLayout,
  computeLayer1Relief,
  setLayer1Custom,
  waterFlow,
  type LayerCustomData,
} from '@ambar/shared';

parentPort!.on('message', (msg: { id: number; custom: Partial<LayerCustomData> }) => {
  setLayer1Custom(msg.custom);
  const r = computeLayer1Relief(msg.custom);
  adoptLayer1Relief(r);
  // Rios e correnteza: a física os pede na primeira consulta à água (~0,3 s), então já vão prontos.
  const flow = waterFlow(buildLayout(1));
  // Vetores grandes vão como Float64Array transferido (sem cópia); a thread principal volta para number[].
  const data = Float64Array.from(r.data);
  const baseData = r.baseData ? Float64Array.from(r.baseData) : undefined;
  const transfer: ArrayBuffer[] = [data.buffer, ...(baseData ? [baseData.buffer] : [])];
  parentPort!.postMessage({ id: msg.id, relief: { ...r, data, baseData }, flow }, transfer);
});
