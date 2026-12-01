// Leva as cores dos modelos do Meshy para a paleta do jogo (a mesma do terreno em client/src/game/Level2.ts):
// verdes puxados para o verde da grama, pedras cinza/azuladas para o bege quente da rocha, madeiras e terras para o
// mesmo marrom, e um acabamento comum (sombra um pouco mais clara e tom quente). Cores de destaque (âmbar, rosa,
// vermelho do telhado) ficam como estão. Sempre parte do original, então pode rodar de novo sem acumular.
//
// Uso: node scripts/harmonize-palette.mjs [nomes...]
//   lê  assets-src/meshy/originais/<nome>.glb  (cópia guardada do modelo gerado)
//   grava packages/client/public/assets/meshy/<nome>.glb

import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { existsSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const SRC = join(ROOT, 'assets-src', 'meshy', 'originais');
const OUT = join(ROOT, 'packages', 'client', 'public', 'assets', 'meshy');

/** Paleta do jogo (graus de matiz). */
const GRASS_HUE = 91;
const ROCK_HUE = 37;
const WOOD_HUE = 28;

/** Modelos cujo azul é a identidade deles (gelo): pedras frias não viram bege. */
const KEEP_COOL = new Set(['aranha-gelo']);

function rgbToHsl(r, g, b) {
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  if (max === min) return [0, 0, l];
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  const h = max === r ? (g - b) / d + (g < b ? 6 : 0) : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return [h * 60, s, l];
}

function hslToRgb(h, s, l) {
  const k = (n) => (n + h / 30) % 12;
  const a = s * Math.min(l, 1 - l);
  const f = (n) => l - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)));
  return [f(0), f(8), f(4)];
}

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
/** Aproxima o matiz `h` de `target` em `k` (0 = não mexe, 1 = vira o alvo), pelo caminho mais curto. */
const pull = (h, target, k) => {
  let d = ((target - h + 540) % 360) - 180;
  return (h + d * k + 360) % 360;
};

function harmonizePixel(r, g, b, keepCool) {
  let [h, s, l] = rgbToHsl(r, g, b);
  const cool = h >= 175 && h <= 265;
  if (h >= 55 && h < 175 && s > 0.12) {
    // Verdes: o verde-limão da grama, um pouco mais vivos.
    h = pull(h, GRASS_HUE, 0.65);
    s = clamp(s * 1.15, 0.2, 0.75);
    l = clamp(l * 1.04, 0, 0.85);
  } else if (!keepCool && (s < 0.22 || (cool && s < 0.5))) {
    // Pedras cinza ou azuladas: o bege quente da rocha do terreno.
    h = ROCK_HUE;
    s = clamp(0.1 + s * 0.45, 0.1, 0.28);
  } else if (h >= 8 && h < 55 && s < 0.6) {
    // Madeiras e terras: o mesmo marrom quente (o âmbar, mais saturado, fica de fora).
    h = pull(h, WOOD_HUE, 0.5);
    s = clamp(s * 0.95, 0, 0.6);
  }
  // Acabamento comum: sombras levantadas (luz suave do jogo) e um toque quente.
  l = l * 0.92 + 0.05;
  const [nr, ng, nb] = hslToRgb(h, s, l);
  return [clamp(nr * 1.02, 0, 1), ng, clamp(nb * 0.96, 0, 1)];
}

const names = process.argv.slice(2).length
  ? process.argv.slice(2)
  : readdirSync(SRC)
      .filter((f) => f.endsWith('.glb'))
      .map((f) => f.slice(0, -4));
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS);
for (const name of names) {
  const src = join(SRC, `${name}.glb`);
  if (!existsSync(src)) {
    console.error(`sem original: ${src}`);
    continue;
  }
  const doc = await io.read(src);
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
      const [r, g, b] = harmonizePixel(data[p] / 255, data[p + 1] / 255, data[p + 2] / 255, KEEP_COOL.has(name));
      data[p] = Math.round(r * 255);
      data[p + 1] = Math.round(g * 255);
      data[p + 2] = Math.round(b * 255);
    }
    const out = await sharp(data, { raw: { width: info.width, height: info.height, channels: 4 } })
      .webp({ quality: 90 })
      .toBuffer();
    tex.setImage(new Uint8Array(out)).setMimeType('image/webp');
  }
  await io.write(join(OUT, `${name}.glb`), doc);
  console.log(`OK ${name}`);
}
