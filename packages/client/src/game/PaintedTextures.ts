import { DynamicTexture } from '@babylonjs/core/Materials/Textures/dynamicTexture';
import { Texture } from '@babylonjs/core/Materials/Textures/texture';
import type { Scene } from '@babylonjs/core/scene';
import { createRng } from '@ambar/shared';

/**
 * Texturas "pintadas à mão" geradas no canvas (nada para baixar, sem licença a registrar). São em tons de cinza
 * quentes, perto do branco: multiplicam a cor por vértice, então a grama continua verde e a pedra bege, mas ganham
 * manchas, pinceladas, rachaduras e realces. Todas se repetem sem emenda (o que sai por uma borda entra pela outra).
 */
export type PaintedKind = 'ground' | 'rock' | 'leaves' | 'petals' | 'bark' | 'needles' | 'frond' | 'water';

const SIZE = 512;

type Ctx = CanvasRenderingContext2D;

/** Desenha nas 9 posições (a do meio e as vizinhas), para a pincelada que cruza a borda continuar do outro lado. */
function wrapped(draw: (dx: number, dy: number) => void) {
  for (const dx of [-SIZE, 0, SIZE]) for (const dy of [-SIZE, 0, SIZE]) draw(dx, dy);
}

const gray = (v: number, a = 1) => {
  const c = Math.round(Math.min(1, Math.max(0, v)) * 255);
  return `rgba(${c}, ${Math.round(c * 0.985)}, ${Math.round(c * 0.95)}, ${a})`;
};

/** Manchas grandes e suaves: variação de tom em escala de metros, como tinta diluída. */
function blotches(ctx: Ctx, rng: () => number, count: number, min: number, max: number, spread: number) {
  for (let i = 0; i < count; i++) {
    const x = rng() * SIZE;
    const y = rng() * SIZE;
    const r = min + rng() * (max - min);
    const v = 0.82 + (rng() - 0.5) * spread;
    wrapped((dx, dy) => {
      const g = ctx.createRadialGradient(x + dx, y + dy, 0, x + dx, y + dy, r);
      g.addColorStop(0, gray(v, 0.55));
      g.addColorStop(1, gray(v, 0));
      ctx.fillStyle = g;
      ctx.fillRect(x + dx - r, y + dy - r, r * 2, r * 2);
    });
  }
}

/** Folhas pintadas: elipses pontudas sobrepostas, cada uma com luz em cima e sombra na base, e vãos escuros entre elas. */
function leaves(ctx: Ctx, rng: () => number, count: number) {
  for (let i = 0; i < count; i++) {
    const x = rng() * SIZE;
    const y = rng() * SIZE;
    const len = 26 + rng() * 26;
    const wid = len * (0.38 + rng() * 0.12);
    const a = -Math.PI / 2 + (rng() - 0.5) * 2.2; // a maioria aponta para cima
    const lit = 0.78 + rng() * 0.22;
    wrapped((dx, dy) => {
      ctx.save();
      ctx.translate(x + dx, y + dy);
      ctx.rotate(a);
      const g = ctx.createLinearGradient(0, -wid, 0, wid);
      g.addColorStop(0, gray(lit + 0.12));
      g.addColorStop(0.55, gray(lit));
      g.addColorStop(1, gray(lit - 0.32));
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.quadraticCurveTo(len * 0.45, -wid, len, 0);
      ctx.quadraticCurveTo(len * 0.45, wid, 0, 0);
      ctx.fill();
      // Nervura central clara.
      ctx.strokeStyle = gray(lit + 0.15, 0.5);
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.moveTo(len * 0.1, 0);
      ctx.lineTo(len * 0.85, 0);
      ctx.stroke();
      ctx.restore();
    });
  }
}

/**
 * Folha larga inteira (u atravessa a folha de borda a borda, v vai da base à ponta): claro no meio, borda escura,
 * nervura central clara e nervuras laterais em diagonal. A malha da planta usa a textura uma vez por folha.
 */
function frond(ctx: Ctx) {
  const g = ctx.createLinearGradient(0, 0, SIZE, 0);
  g.addColorStop(0, gray(0.5));
  g.addColorStop(0.3, gray(0.85));
  g.addColorStop(0.5, gray(1));
  g.addColorStop(0.7, gray(0.85));
  g.addColorStop(1, gray(0.5));
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, SIZE, SIZE);
  ctx.lineCap = 'round';
  for (let k = 1; k < 14; k++) {
    const y = (k / 14) * SIZE;
    for (const side of [-1, 1]) {
      ctx.strokeStyle = gray(0.62, 0.55);
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.moveTo(SIZE / 2, y);
      ctx.quadraticCurveTo(SIZE / 2 + side * SIZE * 0.25, y + 18, SIZE / 2 + side * SIZE * 0.48, y + 40);
      ctx.stroke();
    }
  }
  ctx.strokeStyle = gray(1, 0.9);
  ctx.lineWidth = 10;
  ctx.beginPath();
  ctx.moveTo(SIZE / 2, 0);
  ctx.lineTo(SIZE / 2, SIZE);
  ctx.stroke();
}

function draw(kind: PaintedKind, ctx: Ctx) {
  const rng = createRng(kind.length * 977 + kind.charCodeAt(0));
  const base = {
    ground: 0.86,
    rock: 0.84,
    leaves: 0.42,
    petals: 0.78,
    bark: 0.8,
    needles: 0.86,
    frond: 0.8,
    water: 0.9,
  }[kind];
  ctx.fillStyle = gray(base);
  ctx.fillRect(0, 0, SIZE, SIZE);
  // Sem riscos nem rachaduras: só manchas largas e suaves (tinta diluída), em duas escalas. O detalhe de forma vem
  // da malha e da luz; a textura só quebra a cor chapada.
  if (kind === 'ground') {
    blotches(ctx, rng, 26, 90, 200, 0.22);
    blotches(ctx, rng, 60, 30, 70, 0.14);
  } else if (kind === 'rock') {
    blotches(ctx, rng, 22, 90, 200, 0.26);
    blotches(ctx, rng, 50, 30, 80, 0.16);
  } else if (kind === 'leaves') {
    blotches(ctx, rng, 20, 40, 90, 0.2);
    leaves(ctx, rng, 520);
  } else if (kind === 'petals') {
    // Flores: as mesmas folhas pintadas, mas com vãos claros (sombra escura sujava o rosa).
    blotches(ctx, rng, 20, 40, 90, 0.15);
    leaves(ctx, rng, 420);
  } else if (kind === 'frond') {
    frond(ctx);
  } else {
    // Agulhas, casca e água: manchas suaves, sem traços.
    blotches(ctx, rng, 24, 70, 160, 0.2);
    blotches(ctx, rng, 40, 25, 60, 0.12);
  }
}

/**
 * Textura pintada do tipo pedido; criada uma vez por cena e reaproveitada. `variant` cria uma cópia própria (mesmo
 * desenho), para quem precisa de outra repetição (uScale/vScale) sem mexer nas outras malhas.
 */
export function paintedTexture(scene: Scene, kind: PaintedKind, variant = ''): Texture {
  const name = variant ? `painted-${kind}-${variant}` : `painted-${kind}`;
  const existing = scene.textures.find((t) => t.name === name);
  if (existing) return existing as Texture;
  const tex = new DynamicTexture(name, { width: SIZE, height: SIZE }, scene, true);
  draw(kind, tex.getContext() as unknown as Ctx);
  tex.update(false);
  tex.wrapU = Texture.WRAP_ADDRESSMODE;
  tex.wrapV = Texture.WRAP_ADDRESSMODE;
  tex.anisotropicFilteringLevel = 8;
  return tex;
}

/** Ondas do mapa de relevo da água: [frequência em x, em y (repetições por textura, inteiras), amplitude]. */
const WAVES: [number, number, number][] = [
  [1, 2, 1],
  [3, -1, 0.7],
  [-2, 3, 0.55],
  [5, 2, 0.35],
  [-4, -5, 0.3],
  [7, -3, 0.2],
  [2, 9, 0.16],
  [-11, 4, 0.12],
  [13, 7, 0.08],
];

/**
 * Mapa de normais de ondas (para `bumpTexture`): soma de senos com frequências inteiras, então repete sem emenda. A
 * água plana ganha cristas que pegam o brilho do sol e, com o deslocamento animado, parecem andar. `variant` cria uma
 * cópia própria (outra repetição e outro movimento).
 */
export function waveNormalTexture(scene: Scene, variant = ''): Texture {
  const name = `ondas-normal-${variant}`;
  const existing = scene.textures.find((t) => t.name === name);
  if (existing) return existing as Texture;
  const N = 256;
  const tex = new DynamicTexture(name, { width: N, height: N }, scene, true);
  const ctx = tex.getContext() as unknown as Ctx;
  const img = ctx.createImageData(N, N);
  const rng = createRng(77);
  const phase = WAVES.map(() => rng() * Math.PI * 2);
  for (let y = 0; y < N; y++) {
    for (let x = 0; x < N; x++) {
      let dx = 0;
      let dy = 0;
      WAVES.forEach(([fx, fy, a], n) => {
        const t = (2 * Math.PI * (fx * x + fy * y)) / N + phase[n];
        // Crista pontuda (seno elevado) e vale largo, como onda de verdade.
        const c = Math.cos(t);
        const s = Math.sin(t);
        const slope = a * c * (1 + s) * 0.5;
        dx += slope * fx;
        dy += slope * fy;
      });
      const k = 0.09;
      const nx = -dx * k;
      const ny = -dy * k;
      const len = Math.hypot(nx, ny, 1);
      const o = (y * N + x) * 4;
      img.data[o] = Math.round(((nx / len) * 0.5 + 0.5) * 255);
      img.data[o + 1] = Math.round(((ny / len) * 0.5 + 0.5) * 255);
      img.data[o + 2] = Math.round(((1 / len) * 0.5 + 0.5) * 255);
      img.data[o + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  tex.update(false);
  tex.wrapU = Texture.WRAP_ADDRESSMODE;
  tex.wrapV = Texture.WRAP_ADDRESSMODE;
  tex.anisotropicFilteringLevel = 8;
  return tex;
}
