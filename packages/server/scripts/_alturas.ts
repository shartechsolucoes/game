import { readFileSync } from 'node:fs';
import { buildLayout, setLayerCustom, solidSpans, groundHeight, type LevelLayout } from '@ambar/shared';
const [file, x0, x1, z0, z1, st] = process.argv.slice(2).map((v, i) => (i ? +v : v)) as [string, number, number, number, number, number];
setLayerCustom(1, JSON.parse(readFileSync(file, 'utf8')));
const lvl = buildLayout(1) as LevelLayout;
let hdr = '      '; for (let x = x0; x <= x1; x += st) hdr += String(x).padStart(4); console.log(hdr);
for (let z = z1; z >= z0; z -= st) {
  let s = String(z).padStart(5) + ' ';
  for (let x = x0; x <= x1; x += st) { const sp = solidSpans(lvl, x, z) as { lo: number; hi: number }[]; const t = sp.length ? sp[sp.length - 1].hi : groundHeight(lvl, x, z); s += (t < -6.9 ? '  ~ ' : String(Math.round(t + 6.9)).padStart(4)); }
  console.log(s);
}
