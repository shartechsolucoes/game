import { RawTexture } from '@babylonjs/core/Materials/Textures/rawTexture';
import { Texture } from '@babylonjs/core/Materials/Textures/texture';
import type { Scene } from '@babylonjs/core/scene';

/**
 * Ondas na superfície da água, no estilo do WebGL Water (Evan Wallace): uma simulação de altura que propaga as
 * ondas a partir de gotas (pedrada, anel de quem anda, respingo), e as normais dela vão para uma textura que o
 * material da água usa como relevo. Só visual: a física continua na água simulada (shared/waterSim.ts).
 *
 * Roda na CPU numa janela de SIZE × SIZE células em volta da câmera. A janela anda em passos de uma célula, e o
 * conteúdo é deslocado junto para a onda não parar quando o jogador anda.
 */

/** Células por lado da janela e tamanho (m) de cada uma: 160 × 0,6 m = 96 m. */
const SIZE = 160;
const CELL = 0.6;
/** Passo fixo da simulação (s): 60 por segundo, qualquer que seja o monitor. */
const STEP = 1 / 60;
/** Passos no máximo por quadro (evita correr muito atrás depois de uma pausa). */
const MAX_STEPS = 4;
/** Velocidade (m/s) das ondas. Abaixo do físico de águas rasas, para a onda ser vista andando. */
const WAVE_SPEED = 3.2;
/** Fração de energia que sobra por passo (1 = nunca some): com 0,996, uma gota some em uns 4 s. */
const DAMPING = 0.996;
/** Ondas de fundo (senoides no espaço): ondulação lenta mesmo sem gotas. Amplitude (m), número de onda (rad/m), velocidade (rad/s). */
/** Ganho do relevo: a inclinação das ondas sai ~6× maior, senão a textura de normais fica quase plana (inclinação de ~1°). */
const RELIEF = 6;
const AMBIENT = [
  { a: 0.018, kx: 1.05, kz: 0.42, w: 1.3 },
  { a: 0.012, kx: -0.5, kz: 1.18, w: 0.95 },
];
/** Mesma escala do mapeamento de textura da malha da água (uv = x / UV_METERS). */
const UV_METERS = 5;

export class WaterRipples {
  /** Normais da janela: o material da água usa como bumpTexture. */
  readonly texture: RawTexture;
  private height = new Float32Array(SIZE * SIZE);
  private prev = new Float32Array(SIZE * SIZE);
  private next = new Float32Array(SIZE * SIZE);
  private pixels = new Uint8Array(SIZE * SIZE * 4);
  /** Índice (em células) da célula (0,0) da janela, no mundo. */
  private oi = 0;
  private oj = 0;
  private placed = false;
  private acc = 0;
  private time = 0;

  constructor(scene: Scene) {
    // Começa plana (normal para cima): a primeira imagem não sai com a água escura.
    for (let q = 0; q < SIZE * SIZE; q++) {
      this.pixels[q * 4] = 128;
      this.pixels[q * 4 + 1] = 128;
      this.pixels[q * 4 + 2] = 255;
      this.pixels[q * 4 + 3] = 255;
    }
    this.texture = RawTexture.CreateRGBATexture(this.pixels, SIZE, SIZE, scene, false, false, Texture.BILINEAR_SAMPLINGMODE);
    this.texture.wrapU = Texture.CLAMP_ADDRESSMODE;
    this.texture.wrapV = Texture.CLAMP_ADDRESSMODE;
  }

  /** Gota no ponto (x, z) do mundo: afunda e manda a onda para fora. `radius` em m, `depth` em m (positivo sobe). */
  drop(x: number, z: number, radius: number, depth: number): void {
    const ci = x / CELL - this.oi;
    const cj = z / CELL - this.oj;
    const r = Math.max(1, radius / CELL);
    const sigma = r / 2;
    // A borda da janela fica sempre em zero (a onda acaba ali): a gota só entra no miolo.
    const i0 = Math.max(1, Math.floor(ci - r));
    const i1 = Math.min(SIZE - 2, Math.ceil(ci + r));
    const j0 = Math.max(1, Math.floor(cj - r));
    const j1 = Math.min(SIZE - 2, Math.ceil(cj + r));
    for (let j = j0; j <= j1; j++) {
      for (let i = i0; i <= i1; i++) {
        const d2 = (i - ci) * (i - ci) + (j - cj) * (j - cj);
        if (d2 > r * r) continue;
        // Soma nas duas camadas do tempo: a gota começa parada (sem velocidade), senão a onda dobra no primeiro passo.
        const add = depth * Math.exp(-d2 / (2 * sigma * sigma));
        this.height[j * SIZE + i] += add;
        this.prev[j * SIZE + i] += add;
      }
    }
  }

  /**
   * Anda a janela para a câmera e avança a simulação pelo tempo passado. `visible`: a superfície está sendo desenhada,
   * então a textura de normais também é refeita (sem isso só a simulação anda, o que é barato).
   */
  advance(dt: number, camX: number, camZ: number, visible: boolean): void {
    this.follow(camX, camZ);
    this.acc = Math.min(this.acc + Math.max(0, dt), STEP * MAX_STEPS);
    let steps = 0;
    while (this.acc >= STEP && steps < MAX_STEPS) {
      this.acc -= STEP;
      this.simulate();
      this.time += STEP;
      steps++;
    }
    if (visible) this.refreshTexture();
  }

  /** Centro da janela na câmera. Ao mudar de célula, o conteúdo anda junto (a onda não some ao andar). */
  private follow(camX: number, camZ: number): void {
    const ti = Math.round(camX / CELL) - SIZE / 2;
    const tj = Math.round(camZ / CELL) - SIZE / 2;
    if (!this.placed) {
      this.oi = ti;
      this.oj = tj;
      this.placed = true;
    } else if (ti !== this.oi || tj !== this.oj) {
      this.shift(ti - this.oi, tj - this.oj);
      this.oi = ti;
      this.oj = tj;
    }
    // A textura cobre [x0, x0 + W] com x0 = (oi - 0,5) × CELL; a malha leva x / UV_METERS.
    const span = SIZE * CELL;
    const x0 = (this.oi - 0.5) * CELL;
    const z0 = (this.oj - 0.5) * CELL;
    this.texture.uScale = UV_METERS / span;
    this.texture.vScale = UV_METERS / span;
    this.texture.uOffset = -x0 / span;
    this.texture.vOffset = -z0 / span;
  }

  /** Desloca a onda por (di, dj) células; a borda que entra fica parada. */
  private shift(di: number, dj: number): void {
    for (const field of [this.height, this.prev]) {
      const copy = field.slice();
      field.fill(0);
      for (let j = 0; j < SIZE; j++) {
        const sj = j + dj;
        if (sj < 0 || sj >= SIZE) continue;
        for (let i = 0; i < SIZE; i++) {
          const si = i + di;
          if (si < 0 || si >= SIZE) continue;
          field[j * SIZE + i] = copy[sj * SIZE + si];
        }
      }
      // A borda que veio de dentro não pode ficar com onda: senão ela trava ali para sempre.
      for (let i = 0; i < SIZE; i++) {
        field[i] = 0;
        field[(SIZE - 1) * SIZE + i] = 0;
      }
      for (let j = 0; j < SIZE; j++) {
        field[j * SIZE] = 0;
        field[j * SIZE + SIZE - 1] = 0;
      }
    }
  }

  /** Passo da equação de onda discreta (diferenças finitas, 4 vizinhos), com amortecimento. Borda fixa em zero. */
  private simulate(): void {
    const h = this.height;
    const p = this.prev;
    const n = this.next;
    const k = (WAVE_SPEED * STEP) / CELL;
    const c2 = k * k;
    const keep = 2 - 4 * c2;
    for (let j = 1; j < SIZE - 1; j++) {
      const row = j * SIZE;
      for (let i = 1; i < SIZE - 1; i++) {
        const q = row + i;
        const lap = h[q - 1] + h[q + 1] + h[q - SIZE] + h[q + SIZE];
        n[q] = (keep * h[q] + c2 * lap - p[q]) * DAMPING;
      }
    }
    // Troca os três vetores: o novo vira o atual, o atual vira o anterior, e o antigo anterior é reaproveitado.
    this.prev = h;
    this.height = n;
    this.next = p;
  }

  /** Converte a altura em normais (espaço da textura: R = x, G = z, B = cima) e manda para a GPU. */
  private refreshTexture(): void {
    const h = this.height;
    const out = this.pixels;
    const t = this.time;
    const x0 = this.oi * CELL;
    const z0 = this.oj * CELL;
    for (let j = 0; j < SIZE; j++) {
      const row = j * SIZE;
      const jm = j > 0 ? j - 1 : j;
      const jp = j < SIZE - 1 ? j + 1 : j;
      for (let i = 0; i < SIZE; i++) {
        const im = i > 0 ? i - 1 : i;
        const ip = i < SIZE - 1 ? i + 1 : i;
        const q = row + i;
        let sx = (h[row + ip] - h[row + im]) / (2 * CELL);
        let sz = (h[jp * SIZE + i] - h[jm * SIZE + i]) / (2 * CELL);
        // Ondas de fundo: a inclinação de cada senoide no ponto (coordenadas do mundo, então não andam com a janela).
        const X = x0 + i * CELL;
        const Z = z0 + j * CELL;
        for (const w of AMBIENT) {
          const phase = w.kx * X + w.kz * Z - w.w * t;
          const c = Math.cos(phase) * w.a;
          sx += c * w.kx;
          sz += c * w.kz;
        }
        const gx = sx * RELIEF;
        const gz = sz * RELIEF;
        const len = Math.hypot(gx, gz, 1);
        const nx = -gx / len;
        const nz = -gz / len;
        const ny = 1 / len;
        out[q * 4] = (nx * 0.5 + 0.5) * 255;
        out[q * 4 + 1] = (nz * 0.5 + 0.5) * 255;
        out[q * 4 + 2] = (ny * 0.5 + 0.5) * 255;
        out[q * 4 + 3] = 255;
      }
    }
    this.texture.update(out);
  }
}
