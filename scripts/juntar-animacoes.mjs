// Junta animações de vários GLB do mesmo esqueleto num só (o primeiro arquivo é a base: malha, ossos e clipes).
// Os canais são ligados pelo nome do osso. Cada extra vira um clipe com o nome dado depois de `=`.
// Uso: node scripts/juntar-animacoes.mjs <saida.glb> <base.glb> [<extra.glb>=<NomeDoClipe> ...]
// Ex.: node scripts/juntar-animacoes.mjs arqueiro.glb arqueiro-acoes.glb arqueiro-walking.glb=Walking

import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';

const [saida, base, ...extras] = process.argv.slice(2);
if (!saida || !base) {
  console.error('Uso: node scripts/juntar-animacoes.mjs <saida.glb> <base.glb> [<extra.glb>=<Nome> ...]');
  process.exit(1);
}

const io = new NodeIO().registerExtensions(ALL_EXTENSIONS);
const doc = await io.read(base);
const root = doc.getRoot();
const buffer = root.listBuffers()[0];
const nos = new Map(root.listNodes().map((n) => [n.getName(), n]));

const copiar = (a) =>
  doc
    .createAccessor()
    .setType(a.getType())
    .setArray(a.getArray().slice())
    .setNormalized(a.getNormalized())
    .setBuffer(buffer);

for (const extra of extras) {
  const [arquivo, nome] = extra.split('=');
  const outro = await io.read(arquivo);
  const anims = outro.getRoot().listAnimations();
  anims.forEach((origem, i) => {
    const clipe = doc.createAnimation(anims.length > 1 ? `${nome}_${i}` : nome);
    let ligados = 0;
    for (const canal of origem.listChannels()) {
      const alvo = nos.get(canal.getTargetNode()?.getName() ?? '');
      const amostra = canal.getSampler();
      if (!alvo || !amostra) continue;
      const s = doc
        .createAnimationSampler()
        .setInterpolation(amostra.getInterpolation())
        .setInput(copiar(amostra.getInput()))
        .setOutput(copiar(amostra.getOutput()));
      clipe
        .addSampler(s)
        .addChannel(
          doc.createAnimationChannel().setTargetNode(alvo).setTargetPath(canal.getTargetPath()).setSampler(s),
        );
      ligados++;
    }
    console.log(`${clipe.getName()}: ${ligados} canais de ${origem.listChannels().length}`);
  });
}

await io.write(saida, doc);
console.log(
  `Gravado: ${saida} (${root
    .listAnimations()
    .map((a) => a.getName())
    .join(', ')})`,
);
