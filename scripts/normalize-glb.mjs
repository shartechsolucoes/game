// Deixa um GLB pronto para o catálogo de cenário: centro em x/z, base em y = 0 e altura de exatamente 1 m (o
// catálogo em shared/props.ts dá a altura real com `baseScale`). Uso:
//   node scripts/normalize-glb.mjs <arquivo.glb> [...]      (sobrescreve cada arquivo)
// Também exportado como função para scripts/meshy-generate.mjs.
//
// O ajuste vai direto para os vértices (os nós ficam sem transformação): o jogo cria instâncias das malhas, e uma
// instância não herda a transformação dos nós-pai do arquivo. Com o ajuste num nó, o modelo aparecia meio enterrado.

import { NodeIO, getBounds } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { clearNodeTransform, flatten } from '@gltf-transform/functions';
import { fileURLToPath } from 'node:url';

export async function normalizeGlb(path) {
  const io = new NodeIO().registerExtensions(ALL_EXTENSIONS);
  const doc = await io.read(path);
  const scene = doc.getRoot().getDefaultScene() ?? doc.getRoot().listScenes()[0];
  const { min, max } = getBounds(scene);
  const height = max[1] - min[1] || 1;
  const s = 1 / height;
  // Um nó-pai leva tudo para a base em y = 0 e 1 m de altura...
  const pivot = doc.createNode('normalizado');
  pivot.setScale([s, s, s]);
  pivot.setTranslation([-((min[0] + max[0]) / 2) * s, -min[1] * s, -((min[2] + max[2]) / 2) * s]);
  for (const child of scene.listChildren()) {
    scene.removeChild(child);
    pivot.addChild(child);
  }
  scene.addChild(pivot);
  // Com esqueleto (skin) o ajuste fica no nó-pai: assar nos vértices e apagar nós vazios quebraria os ossos.
  if (doc.getRoot().listSkins().length === 0) {
    // ...e depois a transformação de todos os nós é assada nos vértices das malhas.
    await doc.transform(flatten());
    for (const node of doc.getRoot().listNodes()) clearNodeTransform(node);
    for (const node of doc.getRoot().listNodes()) {
      if (!node.getMesh() && node.listChildren().length === 0) node.dispose(); // nós vazios que sobraram
    }
  }
  await io.write(path, doc);
  return { height, width: (max[0] - min[0]) * s, depth: (max[2] - min[2]) * s };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  for (const file of process.argv.slice(2)) {
    const r = await normalizeGlb(file);
    console.log(`${file}: 1 m de altura, largura ${r.width.toFixed(2)}, profundidade ${r.depth.toFixed(2)}`);
  }
}
