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

const mult = (a, b) => [
  a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1],
  a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0],
  a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3],
  a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2],
];
const inverso = (q) => [-q[0], -q[1], -q[2], q[3]];

/**
 * O quadril é filho da armadura, e o Meshy entrega uns arquivos com ela em pé e outros deitada (90° em X). Sem corrigir,
 * o personagem andava e corria deitado no chão. Passa os quadros do quadril para a armadura do arquivo base.
 */
function corrigirArmadura(valores, caminho, daBase, doExtra) {
  const giro = mult(inverso(daBase), doExtra);
  if (Math.abs(giro[3]) > 0.9999) return;
  const passo = caminho === 'rotation' ? 4 : caminho === 'translation' ? 3 : 0;
  for (let i = 0; passo && i < valores.length; i += passo) {
    const v = [...valores.subarray(i, i + passo)];
    valores.set(passo === 4 ? mult(giro, v) : mult(mult(giro, [...v, 0]), inverso(giro)).slice(0, 3), i);
  }
}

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
      const saidaDoCanal = copiar(amostra.getOutput());
      if (/Hips$/.test(alvo.getName())) {
        corrigirArmadura(
          saidaDoCanal.getArray(),
          canal.getTargetPath(),
          alvo.getParentNode()?.getRotation() ?? [0, 0, 0, 1],
          canal.getTargetNode().getParentNode()?.getRotation() ?? [0, 0, 0, 1],
        );
      }
      const s = doc
        .createAnimationSampler()
        .setInterpolation(amostra.getInterpolation())
        .setInput(copiar(amostra.getInput()))
        .setOutput(saidaDoCanal);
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
