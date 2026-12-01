// Temporário: amostra o relevo de uma área da Camada 1 (base e com edições) e salva PNG + resumo.
import { readFileSync, writeFileSync } from 'node:fs';
import sharp from 'sharp';
import { buildLayout, groundHeight, setLayerCustom, LAYER1_TERRAIN, solidSpans, type LevelLayout } from '@ambar/shared';

const [file, out, x0s, x1s, z0s, z1s, steps] = process.argv.slice(2);
const custom = JSON.parse(readFileSync(file, 'utf8'));
const X0 = +x0s, X1 = +x1s, Z0 = +z0s, Z1 = +z1s, ST = +(steps ?? 1);
setLayerCustom(1, custom);
const lvl = buildLayout(1) as LevelLayout;
const sea = (LAYER1_TERRAIN as { seaLevel: number }).seaLevel;
const W = Math.round((X1 - X0) / ST), H = Math.round((Z1 - Z0) / ST);
const px = Buffer.alloc(W * H * 3);
const tops: number[] = [];
for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) {
  const x = X0 + i * ST, z = Z0 + j * ST;
  const sp = (solidSpans as any)(lvl, x, z) as { lo: number; hi: number }[] | undefined;
  const top = sp && sp.length ? sp[sp.length - 1].hi : groundHeight(lvl, x, z);
  tops.push(top);
  // z cresce para baixo na imagem
  const o = ((H - 1 - j) * W + i) * 3;
  if (top < sea) { const t = Math.max(0, Math.min(1, (top - sea + 20) / 20)); px[o] = 20; px[o + 1] = 60 + 80 * t; px[o + 2] = 120 + 100 * t; }
  else { const t = Math.max(0, Math.min(1, (top - sea) / 40)); px[o] = 60 + 190 * t; px[o + 1] = 140 + 100 * t; px[o + 2] = 50 + 180 * t; }
}
await sharp(px, { raw: { width: W, height: H, channels: 3 } }).resize(W * 4, H * 4, { kernel: 'nearest' }).png().toFile(out);
console.log('sea', sea, 'W', W, 'H', H);
if (process.argv[9] === 'grid') {
  for (let j = H - 1; j >= 0; j -= 2) {
    let s = (Z0 + j * ST).toFixed(0).padStart(5) + ' ';
    for (let i = 0; i < W; i += 2) { const t = tops[j * W + i] - sea; s += t < -1.3 ? '~' : t < 0 ? ',' : t < 2 ? '.' : t < 5 ? '-' : t < 10 ? '=' : t < 15 ? '#' : '@'; }
    console.log(s);
  }
}
