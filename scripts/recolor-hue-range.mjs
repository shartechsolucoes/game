// Troca só uma faixa de cor da textura de um GLB, sem mexer no resto (ex.: cristais azuis -> âmbar, pedra intacta).
// Uso: node scripts/recolor-hue-range.mjs <arquivo.glb> <matiz de> <matiz até> <matiz novo> [saturação mínima=0.2]
// Matizes em graus (0-360). Pixels nessa faixa e com saturação mínima ganham o matiz novo (saturação e brilho
// mantidos, um pouco mais quentes). Sobrescreve o arquivo; mexe só nas texturas de cor base.
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import sharp from 'sharp';

const [file, fromArg, toArg, newArg, minSatArg = '0.2'] = process.argv.slice(2);
if (!file || newArg === undefined) {
  console.error('Uso: node scripts/recolor-hue-range.mjs <arquivo.glb> <de> <até> <novo> [saturação mínima]');
  process.exit(1);
}
const [from, to, target, minSat] = [fromArg, toArg, newArg, minSatArg].map(Number);

function rgbToHsl(r, g, b) {
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  if (max === min) return [0, 0, l];
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h = max === r ? (g - b) / d + (g < b ? 6 : 0) : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return [h * 60, s, l];
}

function hslToRgb(h, s, l) {
  const k = (n) => (n + h / 30) % 12;
  const a = s * Math.min(l, 1 - l);
  const f = (n) => l - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)));
  return [f(0), f(8), f(4)];
}

const io = new NodeIO().registerExtensions(ALL_EXTENSIONS);
const doc = await io.read(file);
let changed = 0;
const seen = new Set();
for (const mat of doc.getRoot().listMaterials()) {
  const tex = mat.getBaseColorTexture();
  if (!tex || seen.has(tex)) continue;
  seen.add(tex);
  const { data, info } = await sharp(Buffer.from(tex.getImage()))
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  for (let p = 0; p < data.length; p += 4) {
    const [h, s, l] = rgbToHsl(data[p] / 255, data[p + 1] / 255, data[p + 2] / 255);
    if (s < minSat || h < from || h > to) continue;
    const [r, g, b] = hslToRgb(target, Math.min(1, s * 1.1), Math.min(0.92, l * 1.05));
    data[p] = Math.round(r * 255);
    data[p + 1] = Math.round(g * 255);
    data[p + 2] = Math.round(b * 255);
    changed++;
  }
  const out = await sharp(data, { raw: { width: info.width, height: info.height, channels: 4 } })
    .webp({ quality: 90 })
    .toBuffer();
  tex.setImage(new Uint8Array(out)).setMimeType('image/webp');
}
await io.write(file, doc);
console.log(`${file}: ${changed} pixels recoloridos`);
