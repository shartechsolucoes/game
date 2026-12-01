// Muda o matiz das texturas de cor de um GLB (ex.: cristais rosa do Meshy -> âmbar). Uso:
//   node scripts/recolor-glb.mjs <arquivo.glb> <graus de matiz> [saturação=1] [brilho=1]
// Sobrescreve o arquivo. Mexe só nas texturas de cor base (baseColorTexture).
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import sharp from 'sharp';

const [file, hue, saturation = '1', brightness = '1'] = process.argv.slice(2);
if (!file || hue === undefined) {
  console.error('Uso: node scripts/recolor-glb.mjs <arquivo.glb> <graus> [saturação] [brilho]');
  process.exit(1);
}
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS);
const doc = await io.read(file);
const done = new Set();
for (const mat of doc.getRoot().listMaterials()) {
  const tex = mat.getBaseColorTexture();
  if (!tex || done.has(tex)) continue;
  done.add(tex);
  const out = await sharp(Buffer.from(tex.getImage()))
    .modulate({ hue: Number(hue), saturation: Number(saturation), brightness: Number(brightness) })
    .webp({ quality: 90 })
    .toBuffer();
  tex.setImage(new Uint8Array(out)).setMimeType('image/webp');
}
await io.write(file, doc);
console.log(`${file}: ${done.size} textura(s) recolorida(s)`);
