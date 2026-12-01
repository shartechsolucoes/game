// Tira a "laje" de chão que alguns modelos do Meshy trazem colada embaixo (ex.: disco de grama sob a árvore), para o
// modelo assentar no nosso relevo. Remove os triângulos inteiramente abaixo de `altura` (fração da altura do modelo,
// que deve estar normalizado: base em 0 e 1 de altura) e mais longe que `raio` do centro (o tronco fica).
// Uso: node scripts/strip-base.mjs <arquivo.glb> [altura=0.04] [raio=0.09]   (sobrescreve o arquivo)

import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { prune } from '@gltf-transform/functions';

const [file, hArg = '0.04', rArg = '0.09'] = process.argv.slice(2);
if (!file) {
  console.error('Uso: node scripts/strip-base.mjs <arquivo.glb> [altura] [raio]');
  process.exit(1);
}
const maxY = Number(hArg);
const minR = Number(rArg);
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS);
const doc = await io.read(file);
let removed = 0;
let kept = 0;
for (const mesh of doc.getRoot().listMeshes()) {
  for (const prim of mesh.listPrimitives()) {
    const pos = prim.getAttribute('POSITION');
    const idx = prim.getIndices();
    if (!pos || !idx) continue;
    const v = [0, 0, 0];
    const low = (i) => {
      pos.getElement(i, v);
      return v[1] < maxY && Math.hypot(v[0], v[2]) > minR;
    };
    const src = idx.getArray();
    const out = [];
    for (let t = 0; t < src.length; t += 3) {
      if (low(src[t]) && low(src[t + 1]) && low(src[t + 2])) {
        removed++;
        continue;
      }
      out.push(src[t], src[t + 1], src[t + 2]);
      kept++;
    }
    idx.setArray(src.length > 65535 || out.some((i) => i > 65535) ? new Uint32Array(out) : new Uint16Array(out));
  }
}
await doc.transform(prune());
await io.write(file, doc);
console.log(`${file}: ${removed} triângulos da base removidos, ${kept} mantidos`);
