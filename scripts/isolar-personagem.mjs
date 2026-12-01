// Tira de um GLB do Meshy as peças soltas ao lado do personagem (arco, aljava, armas mostradas à parte), para o
// rigging automático só enxergar o corpo. Separa a malha em pedaços ligados (vértices na mesma posição contam como
// ligados, mesmo com costura de UV) e mantém só os que têm o centro dentro da caixa do maior pedaço (em x/z).
// Uso: node scripts/isolar-personagem.mjs <entrada.glb> <saida.glb>

import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { compactPrimitive, prune } from '@gltf-transform/functions';

const [entrada, saida] = process.argv.slice(2);
if (!entrada || !saida) {
  console.error('Uso: node scripts/isolar-personagem.mjs <entrada.glb> <saida.glb>');
  process.exit(1);
}

const io = new NodeIO().registerExtensions(ALL_EXTENSIONS);
const doc = await io.read(entrada);

for (const mesh of doc.getRoot().listMeshes()) {
  for (const prim of mesh.listPrimitives()) {
    const pos = prim.getAttribute('POSITION');
    const idx = prim.getIndices();
    if (!pos || !idx) continue;
    const n = pos.getCount();
    // União por posição: vértices duplicados na costura viram um só.
    const pai = new Int32Array(n).map((_, i) => i);
    const raiz = (i) => {
      while (pai[i] !== i) i = pai[i] = pai[pai[i]];
      return i;
    };
    const unir = (a, b) => {
      a = raiz(a);
      b = raiz(b);
      if (a !== b) pai[a] = b;
    };
    const porPosicao = new Map();
    const v = [0, 0, 0];
    for (let i = 0; i < n; i++) {
      pos.getElement(i, v);
      const chave = v.map((c) => Math.round(c * 1e5)).join(',');
      const j = porPosicao.get(chave);
      if (j === undefined) porPosicao.set(chave, i);
      else unir(i, j);
    }
    const tri = idx.getArray();
    for (let t = 0; t < tri.length; t += 3) {
      unir(tri[t], tri[t + 1]);
      unir(tri[t + 1], tri[t + 2]);
    }
    // Caixa e tamanho de cada pedaço.
    const pedacos = new Map();
    for (let i = 0; i < n; i++) {
      pos.getElement(i, v);
      const r = raiz(i);
      let p = pedacos.get(r);
      if (!p) pedacos.set(r, (p = { min: [...v], max: [...v], vertices: 0 }));
      p.vertices++;
      for (let k = 0; k < 3; k++) {
        p.min[k] = Math.min(p.min[k], v[k]);
        p.max[k] = Math.max(p.max[k], v[k]);
      }
    }
    const lista = [...pedacos.entries()].sort((a, b) => b[1].vertices - a[1].vertices);
    const corpo = lista[0][1];
    // Peça segura na mão (arco ao lado do corpo) encosta na caixa, mas o centro dela fica fora.
    const encosta = (p) =>
      [0, 2].every((k) => {
        const c = (p.min[k] + p.max[k]) / 2;
        return c >= corpo.min[k] && c <= corpo.max[k];
      });
    const manter = new Set(lista.filter(([, p]) => encosta(p)).map(([r]) => r));
    for (const [r, p] of lista) {
      const f = (a) => a.map((c) => c.toFixed(2)).join(' ');
      console.log(`${manter.has(r) ? 'fica ' : 'sai  '} ${p.vertices} vértices  [${f(p.min)}] → [${f(p.max)}]`);
    }
    const novos = [];
    for (let t = 0; t < tri.length; t += 3) {
      if (manter.has(raiz(tri[t]))) novos.push(tri[t], tri[t + 1], tri[t + 2]);
    }
    idx.setArray(n > 65535 ? new Uint32Array(novos) : new Uint16Array(novos));
    compactPrimitive(prim); // descarta os vértices que sobraram sem triângulo
  }
}

await doc.transform(prune());
await io.write(saida, doc);
console.log(`Gravado: ${saida}`);
