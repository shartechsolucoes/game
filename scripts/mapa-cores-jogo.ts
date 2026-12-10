// Chão do minimapa da Camada 1 com as cores do jogo: a mesma conta do shader do terreno
// (packages/client/src/game/TerrainMaterial.ts) feita de cima, ponto a ponto do mapa de alturas: grama, mata, dunas,
// cinza vulcânica e neve pelos biomas, rocha nas encostas, areia perto do mar, vales escuros e cristas claras
// (reliefShade), lava pela máscara, mais a luz do sol vinda do noroeste. A água é a do jogo (mar, raso da costa e vales
// cheios), pela fundura. Sem edições: o LayerMap desenha por cima cortes, rocha criada, trilhas e modelos.
//
// Mudou o shader do terreno? Mude aqui também (as cores estão em sRGB, como no shader antes do pow 2,2).

import { BIOME_IDS, biomeMap, biomeNoise, buildLayout, lavaAt, seaWaterOf } from '@ambar/shared';

type Rgb = [number, number, number];

const mix = (a: Rgb, b: Rgb, t: number): Rgb => [
  a[0] + (b[0] - a[0]) * t,
  a[1] + (b[1] - a[1]) * t,
  a[2] + (b[2] - a[2]) * t,
];
const mul = (a: Rgb, k: number): Rgb => [a[0] * k, a[1] * k, a[2] * k];
const mulv = (a: Rgb, b: Rgb): Rgb => [a[0] * b[0], a[1] * b[1], a[2] * b[2]];
const clamp01 = (t: number) => Math.min(1, Math.max(0, t));
const smooth = (a: number, b: number, x: number) => {
  const t = clamp01((x - a) / (b - a));
  return t * t * (3 - 2 * t);
};
/** paint3 do shader: três tons, de 0 a 1. */
/** Faixas de inclinação, iguais a SLOPE_DEG / SLOPE_BLEND em client/src/game/TerrainMaterial.ts. */
const SLOPE_DEG = { plano: 30, barranco: 40, cascalho: 52 };
const SLOPE_BLEND = 2.5;
const cosDeg = (d: number) => Math.cos((d * Math.PI) / 180);
const slopeStep = (deg: number, ny: number) => smooth(cosDeg(deg + SLOPE_BLEND), cosDeg(deg - SLOPE_BLEND), ny);
const paint3 = (a: Rgb, b: Rgb, c: Rgb, t: number): Rgb =>
  t < 0.5 ? mix(a, b, clamp01(t * 2)) : mix(b, c, clamp01(t * 2 - 1));

/** Cor da água pela fundura (m): o raso da costa claro como a lâmina do jogo (até ~6 m), o fundo azul. */
const TONS_AGUA: [number, number, number, number][] = [
  [0, 0x86, 0xd6, 0xd6],
  [2, 0x52, 0xb6, 0xd0],
  [6, 0x2a, 0x86, 0xc0],
  [12, 0x1d, 0x6f, 0xae],
];
export function corDaAgua(d: number): Rgb {
  let n = 1;
  while (n < TONS_AGUA.length - 1 && d > TONS_AGUA[n][0]) n++;
  const [d0, ...c0] = TONS_AGUA[n - 1];
  const [d1, ...c1] = TONS_AGUA[n];
  const t = clamp01((d - d0) / (d1 - d0));
  return [0, 1, 2].map((q) => (c0[q] + (c1[q] - c0[q]) * t) / 255) as Rgb;
}

/** Média em janela (2r+1)² de uma grade. */
function boxMean(src: Float32Array, cols: number, rows: number, r: number): Float32Array {
  const S = cols + 1;
  const sat = new Float64Array(S * (rows + 1));
  for (let j = 0; j < rows; j++) {
    let acc = 0;
    for (let i = 0; i < cols; i++) {
      acc += src[j * cols + i];
      sat[(j + 1) * S + i + 1] = sat[j * S + i + 1] + acc;
    }
  }
  const out = new Float32Array(cols * rows);
  for (let j = 0; j < rows; j++) {
    const j0 = Math.max(0, j - r);
    const j1 = Math.min(rows, j + r + 1);
    for (let i = 0; i < cols; i++) {
      const i0 = Math.max(0, i - r);
      const i1 = Math.min(cols, i + r + 1);
      out[j * cols + i] =
        (sat[j1 * S + i1] - sat[j0 * S + i1] - sat[j1 * S + i0] + sat[j0 * S + i0]) / ((j1 - j0) * (i1 - i0));
    }
  }
  return out;
}

export interface MapaJogo {
  px: Buffer;
  width: number;
  height: number;
  minX: number;
  maxZ: number;
  widthM: number;
  heightM: number;
  seaLevel: number;
}

/** Pinta o mapa inteiro, um pixel a cada `passo` pontos da grade (1 = 0,75 m por pixel). */
export function pintarCoresDoJogo(passo = 1): MapaJogo {
  const level = buildLayout(1);
  const hm = level.heightmap!;
  const sea = level.seaLevel ?? 0;
  const sw = seaWaterOf(level)!;
  const { cols, rows, cell, minX, minZ } = hm;
  const h = Float32Array.from(hm.data, (v) => v / 100);

  // Vales e cristas como reliefShade (TerrainMaterial): médias de ~24 e ~80 m.
  const near = boxMean(h, cols, rows, Math.round(12 / cell));
  const wide = boxMean(h, cols, rows, Math.round(40 / cell));
  // Normal num relevo levemente alisado (o voxel de 0,5 m e o surface nets amaciam a escada da grade).
  const hs = boxMean(h, cols, rows, 1);

  const bm = biomeMap(minX, minZ, (cols - 1) * cell, (rows - 1) * cell);
  const nB = BIOME_IDS.length;
  const bw = new Float32Array(nB);
  const pesos = (x: number, z: number) => {
    const u = Math.min(bm.cols - 1.001, Math.max(0, (x - bm.minX) / bm.step));
    const v = Math.min(bm.rows - 1.001, Math.max(0, (z - bm.minZ) / bm.step));
    const i = Math.floor(u);
    const j = Math.floor(v);
    const a = u - i;
    const b = v - j;
    const k = (j * bm.cols + i) * nB;
    const r = k + bm.cols * nB;
    for (let q = 0; q < nB; q++)
      bw[q] =
        (bm.weights[k + q] * (1 - a) + bm.weights[k + nB + q] * a) * (1 - b) +
        (bm.weights[r + q] * (1 - a) + bm.weights[r + nB + q] * a) * b;
  };

  const width = Math.floor((cols - 1) / passo) + 1;
  const height = Math.floor((rows - 1) / passo) + 1;
  const px = Buffer.alloc(width * height * 3);
  // Sol do noroeste, alto (de cima, como no meio do dia).
  const L = (() => {
    const v: Rgb = [-0.45, 0.8, 0.4];
    const n = Math.hypot(...v);
    return mul(v, 1 / n);
  })();

  for (let py = 0; py < height; py++) {
    const j = rows - 1 - py * passo; // a linha de cima da imagem é o maior z
    for (let pxi = 0; pxi < width; pxi++) {
      const i = pxi * passo;
      const k = j * cols + i;
      const x = minX + i * cell;
      const z = minZ + j * cell;
      const y = h[k];
      let c: Rgb;
      const nivel = sw[k];
      const fundura = Number.isNaN(nivel) ? 0 : nivel - y;
      if (fundura > 0.02) {
        c = corDaAgua(fundura);
        // Espuma rente à margem.
        c = mix(c, [0.93, 0.97, 0.97], (1 - smooth(0.05, 0.35, fundura)) * 0.6);
      } else {
        const il = Math.max(0, i - 1);
        const ir = Math.min(cols - 1, i + 1);
        const jd = Math.max(0, j - 1);
        const ju = Math.min(rows - 1, j + 1);
        const gx = (hs[j * cols + ir] - hs[j * cols + il]) / ((ir - il) * cell);
        const gz = (hs[ju * cols + i] - hs[jd * cols + i]) / ((ju - jd) * cell);
        const inv = 1 / Math.hypot(gx, 1, gz);
        const nx = -gx * inv;
        const nyRaw = inv;
        const nz = -gz * inv;

        const macro = biomeNoise(x * 0.0053 * 4, z * 0.0053 * 4, 3);
        const patchy = biomeNoise(z * 0.0211 * 2 + 0.17, x * 0.0211 * 2, 3);
        const wob = biomeNoise(x * 0.083, z * 0.083, 2);
        const grit = biomeNoise(x / 2.5, z / 2.5, 2);
        const blade = 0.5;
        const rM = biomeNoise(x / 61 + 7.3, z / 61 + 11.7, 3);
        const rL = biomeNoise(x / 193 + 31, z / 193 + 57, 3);
        let stone = 0.5 + (rM - 0.5) * 0.4 + (rL - 0.5) * 0.45;
        const strata = Math.sin(y * 0.36 + macro * 6 + patchy * 2.5);
        stone += strata * 0.04 + (macro - 0.5) * 0.12;

        pesos(x, z);
        const [, fl, de, ne, vu] = bw;
        const hollow = 0.5 + Math.max(-0.5, Math.min(0.5, ((y - near[k]) / 9 + (y - wide[k]) / 34) * 0.5));

        const beachEdge = 1.7 + (patchy - 0.5) * 2;
        const nearSeaBase = 1 - smooth(sea + beachEdge - 1, sea + beachEdge, y);
        const ny = nyRaw + (wob - 0.5) * 0.07;
        let flatness = slopeStep(SLOPE_DEG.plano, ny);
        let bank = slopeStep(SLOPE_DEG.barranco, ny);
        const scree = slopeStep(SLOPE_DEG.cascalho, ny);
        const nearSea = nearSeaBase;
        flatness = Math.max(flatness, nearSea * smooth(0.55, 0.7, nyRaw));

        const gTone = 0.5 + (blade - 0.5) * 1.15 + (macro - 0.5) * 0.75 + (patchy - 0.5) * 0.4;
        let grassC = paint3([0.25, 0.48, 0.17], [0.44, 0.67, 0.24], [0.66, 0.81, 0.36], gTone);
        grassC = mix(grassC, mulv(grassC, [1.1, 1.02, 0.82]), smooth(0.6, 0.85, patchy) * 0.5);
        const dirtC = paint3(
          [0.27, 0.19, 0.12],
          [0.46, 0.34, 0.21],
          [0.64, 0.51, 0.34],
          0.5 + (grit - 0.5) * 1.4 + (patchy - 0.5) * 0.4,
        );
        const sandC = paint3(
          [0.8, 0.67, 0.48],
          [0.93, 0.83, 0.64],
          [0.99, 0.94, 0.8],
          0.5 + (grit - 0.5) * 0.9 + (macro - 0.5) * 0.5,
        );
        let rockLo: Rgb = [0.22, 0.22, 0.29];
        let rockMd: Rgb = [0.5, 0.47, 0.44];
        let rockHi: Rgb = [0.76, 0.72, 0.65];
        let topC = grassC;
        let lipC = mix(dirtC, mul(grassC, 0.8), 0.55);
        let mossy = 1;
        if (fl > 0) {
          const forestC = paint3([0.07, 0.2, 0.1], [0.16, 0.36, 0.14], [0.36, 0.53, 0.2], gTone - 0.04);
          topC = mix(topC, forestC, fl);
          lipC = mix(lipC, mul(forestC, 0.8), fl);
          rockMd = mix(rockMd, [0.4, 0.42, 0.39], fl);
        }
        topC = mix(topC, sandC, nearSea);
        if (de > 0) {
          const duneC = paint3(
            [0.72, 0.46, 0.24],
            [0.89, 0.67, 0.39],
            [0.98, 0.85, 0.6],
            0.5 + (grit - 0.5) * 0.9 + (macro - 0.5) * 0.8 + (patchy - 0.5) * 0.3,
          );
          const peakTop = smooth(0.6, 0.72, hollow);
          topC = mix(topC, duneC, de * (1 - peakTop));
          lipC = mix(lipC, mul(duneC, 0.85), de * (1 - peakTop));
          rockLo = mix(rockLo, [0.42, 0.35, 0.29], de);
          rockMd = mix(rockMd, [0.77, 0.69, 0.57], de);
          rockHi = mix(rockHi, [0.95, 0.9, 0.78], de);
          flatness = flatness + (Math.max(flatness, smooth(0.6, 0.7, ny)) - flatness) * de;
          mossy *= 1 - de;
        }
        if (vu > 0) {
          const ashC = paint3(
            [0.1, 0.075, 0.07],
            [0.24, 0.18, 0.16],
            [0.4, 0.3, 0.25],
            0.45 + (grit - 0.5) * 0.4 + (patchy - 0.5) * 0.7,
          );
          topC = mix(topC, ashC, vu);
          lipC = mix(lipC, ashC, vu);
          rockLo = mix(rockLo, [0.07, 0.065, 0.075], vu);
          rockMd = mix(rockMd, [0.26, 0.22, 0.22], vu);
          rockHi = mix(rockHi, [0.56, 0.45, 0.38], vu);
          mossy *= 1 - vu;
        }
        const crag = smooth(30, 85, y + (patchy - 0.5) * 30) * (1 - ne) * (1 - vu) * (1 - de);
        if (crag > 0) {
          rockLo = mix(rockLo, [0.36, 0.33, 0.3], crag);
          rockMd = mix(rockMd, [0.7, 0.66, 0.58], crag);
          rockHi = mix(rockHi, [0.92, 0.89, 0.8], crag);
          const bare = 1 - 0.85 * crag * (1 - smooth(0.86, 0.93, ny));
          flatness = Math.min(flatness, bare);
          bank = Math.min(bank, bare);
          mossy *= 1 - crag;
        }
        const ice = Math.max(ne, smooth(178, 198, y) * (1 - vu));
        let snowC: Rgb = [0.9, 0.94, 0.98];
        if (ice > 0) {
          const dTone = 0.62 + (macro - 0.5) * 0.45 + (patchy - 0.5) * 0.3 + (ny - 0.9) * 1.1;
          snowC = paint3([0.55, 0.66, 0.88], [0.8, 0.87, 0.96], [0.95, 0.97, 1.0], dTone);
          const shoreC = mix([0.5, 0.64, 0.74], [0.68, 0.78, 0.85], grit);
          topC = mix(topC, mix(snowC, shoreC, nearSea * 0.8), ice);
          lipC = mix(lipC, mul(snowC, 0.92), ice);
          rockLo = mix(rockLo, [0.22, 0.27, 0.4], ice);
          rockMd = mix(rockMd, [0.45, 0.51, 0.62], ice);
          rockHi = mix(rockHi, [0.8, 0.86, 0.93], ice);
          flatness = flatness + (slopeStep(SLOPE_DEG.barranco, ny + (macro - 0.5) * 0.15) - flatness) * ice;
          mossy *= 1 - ice;
        }
        // Visto de cima, os desenhos de perto (lajes, seixos, tufos, musgo) viram a cor média de cada faixa.
        // Pedra: a cor média de rocha-mina.webp (MINE_MEAN em TerrainMaterial.ts) misturada à do bioma, como no shader.
        const mineOwn = (1 - de) * (1 - vu) * (1 - ice);
        const rockAvg = mix(
          paint3(rockLo, rockMd, rockHi, 0.5 + (stone - 0.5) * (0.22 + 0.38 * de)),
          mul([0.439, 0.399, 0.343], 1.2 * (1 + (stone - 0.5) * 0.35)),
          0.6 * mineOwn,
        );
        let rockC = rockAvg;
        rockC = mix(rockC, mul(snowC, 0.95), ice * 0.35);
        const moss = smooth(0.62, 0.76, nyRaw + (patchy - 0.5) * 0.12 + (stone - 0.5) * 0.1) * mossy * 0.6;
        rockC = mix(rockC, mul(topC, 0.82), moss);
        if (fl > 0) rockC = mix(rockC, [0.24, 0.42, 0.13], fl * 0.3);
        // Barranco de grama com manchas de terra (média de dirtPatch no shader: ~0,3).
        const bankBase = mix(lipC, mix(mul(topC, 0.8), dirtC, 0.3), mossy);
        const dirtS = mul(mix(bankBase, rockAvg, 0.65 * mossy), 0.78 + 0.04 * mossy);
        const screeC = mix(dirtS, rockAvg, 0.3 + 0.5 * mossy);
        const bankC = mix(bankBase, mul(topC, 0.88), 0.25 * mossy);
        c = rockC;
        c = mix(c, screeC, scree);
        c = mix(c, bankC, bank);
        c = mix(c, topC, flatness);
        const bright = 1.16 - 0.14 * ice * flatness;
        c = mul(c, 0.62 + (bright - 0.62) * hollow);

        const lava = lavaAt(x, z);
        if (lava > 0) {
          const lv = smooth(0.35, 0.65, lava) * smooth(0.8, 0.9, nyRaw);
          const crust = smooth(0.55, 0.75, stone + (patchy - 0.5) * 0.6);
          const lavaC = mix(mix([1.0, 0.42, 0.06], [1.0, 0.78, 0.25], wob), [0.16, 0.08, 0.06], crust * 0.7);
          c = mix(c, lavaC, lv);
          // A lava brilha: não escurece com a sombra.
          if (lv > 0.5) {
            c = mul(c, 1.05);
            const o = (py * width + pxi) * 3;
            for (let q = 0; q < 3; q++) px[o + q] = Math.round(clamp01(c[q]) * 255);
            continue;
          }
        }
        // Sol e céu: luz do noroeste, com a sombra nunca preta.
        const sol = Math.max(0, nx * L[0] + nyRaw * L[1] + nz * L[2]);
        c = mul(c, 0.45 + 0.68 * sol);
      }
      const o = (py * width + pxi) * 3;
      for (let q = 0; q < 3; q++) px[o + q] = Math.round(clamp01(c[q]) * 255);
    }
  }
  return {
    px,
    width,
    height,
    minX: minX - (passo * cell) / 2,
    maxZ: minZ + (rows - 1) * cell + (passo * cell) / 2,
    widthM: width * passo * cell,
    heightM: height * passo * cell,
    seaLevel: sea,
  };
}
