import { Color4 } from '@babylonjs/core/Maths/math.color';
import { Vector3 } from '@babylonjs/core/Maths/math.vector';
import { ParticleSystem } from '@babylonjs/core/Particles/particleSystem';
import '@babylonjs/core/Particles/particleSystemComponent';
import { Scene } from '@babylonjs/core/scene';
import { biomeWeights } from '@ambar/shared';
import { snowAmount, softDotTexture } from './Footprints.ts';
import { skyState } from './Sky.ts';

// Partículas no ar dos biomas da Camada 1: flocos de neve caindo na neve (bioma ou picos acima de ~178 m) e grãos e
// rajadas de areia no deserto. Uma caixa de partículas acompanha o jogador; a quantidade segue o bioma sob os pés,
// trocada aos poucos. Só visual.

/** Quantos segundos a intensidade leva para ir de 0 a 1 ao entrar no bioma (e de volta ao sair). */
const FADE_SECONDS = 2.5;
/** Intervalo (s) entre as consultas do bioma sob os pés. */
const SAMPLE_INTERVAL = 0.3;
/** Vento: direção base (rad, de onde para onde a areia corre) e velocidade (m/s) da areia. */
const WIND_YAW = 0.9;
const SAND_WIND = 6.5;
const SNOW_WIND = 1.1;

interface Layer {
  system: ParticleSystem;
  /** Partículas por segundo com o bioma cheio. */
  rate: number;
  base: [Color4, Color4];
  /** Velocidade (m/s) que o vento dá a esta camada, e quanto ela sobe ou desce. */
  wind: number;
  rise: [number, number];
  kind: 'snow' | 'sand';
  /** Meia largura (m) da caixa onde nascem, sem contar o vento. */
  half: number;
}

/**
 * Neve e areia no ar em volta do jogador. As partículas ficam no mundo depois de nascer (o vento as leva), e a caixa
 * onde nascem segue o jogador.
 */
export class BiomeParticles {
  private layers: Layer[] = [];
  private center = new Vector3();
  private snow = 0;
  private sand = 0;
  private targetSnow = 0;
  private targetSand = 0;
  private sampleTimer = 0;
  private time = 0;

  constructor(scene: Scene) {
    const dot = softDotTexture(scene);
    const make = (
      name: string,
      capacity: number,
      box: [number, number, number],
      size: [number, number],
      life: [number, number],
    ) => {
      const ps = new ParticleSystem(name, capacity, scene);
      ps.particleTexture = dot;
      ps.emitter = this.center;
      const [half, y0, y1] = box;
      ps.minEmitBox = new Vector3(-half, y0, -half);
      ps.maxEmitBox = new Vector3(half, y1, half);
      ps.minSize = size[0];
      ps.maxSize = size[1];
      ps.minLifeTime = life[0];
      ps.maxLifeTime = life[1];
      ps.minEmitPower = 1;
      ps.maxEmitPower = 1;
      ps.emitRate = 0;
      ps.blendMode = ParticleSystem.BLENDMODE_STANDARD;
      ps.colorDead = new Color4(1, 1, 1, 0);
      ps.preWarmCycles = 0;
      ps.start();
      return ps;
    };
    // Riscos: a partícula se alinha com a direção em que voa e fica `length` vezes mais comprida que larga.
    const stretch = (ps: ParticleSystem, length: number) => {
      ps.billboardMode = ParticleSystem.BILLBOARDMODE_STRETCHED;
      ps.minScaleX = ps.maxScaleX = 0.6;
      ps.minScaleY = length * 0.7;
      ps.maxScaleY = length;
    };
    // Flocos: caem devagar numa caixa grande e alta, levados de leve pelo vento.
    const flakes = make('neve-flocos', 1600, [26, -2, 16], [0.05, 0.12], [7, 11]);
    flakes.minAngularSpeed = -2;
    flakes.maxAngularSpeed = 2;
    this.layers.push({
      system: flakes,
      half: 26,
      rate: 180,
      base: [new Color4(1, 1, 1, 0.95), new Color4(0.86, 0.91, 1, 0.8)],
      wind: SNOW_WIND,
      rise: [-1.6, -0.8],
      kind: 'snow',
    });
    // Neve fina soprada rente ao chão.
    const drift = make('neve-rajada', 300, [18, -0.5, 1.6], [0.03, 0.06], [1.5, 3]);
    stretch(drift, 3);
    this.layers.push({
      system: drift,
      half: 18,
      rate: 90,
      base: [new Color4(0.95, 0.97, 1, 0.75), new Color4(0.85, 0.9, 1, 0.5)],
      wind: SNOW_WIND * 4,
      rise: [-0.1, 0.35],
      kind: 'snow',
    });
    // Grãos de areia: pequenos, rápidos e baixos.
    const grains = make('areia-graos', 1000, [18, -0.4, 2.6], [0.035, 0.065], [1.4, 2.6]);
    stretch(grains, 5);
    this.layers.push({
      system: grains,
      half: 18,
      rate: 320,
      base: [new Color4(0.98, 0.88, 0.68, 0.85), new Color4(0.9, 0.74, 0.5, 0.7)],
      wind: SAND_WIND,
      rise: [-0.2, 0.6],
      kind: 'sand',
    });
    // Véus de poeira: grandes e quase transparentes, dão a cara de vento carregado.
    const haze = make('areia-veu', 80, [20, -0.6, 2.4], [1.8, 4], [3, 5]);
    haze.minAngularSpeed = -0.3;
    haze.maxAngularSpeed = 0.3;
    this.layers.push({
      system: haze,
      half: 20,
      rate: 12,
      base: [new Color4(0.93, 0.78, 0.56, 0.16), new Color4(0.85, 0.68, 0.46, 0.1)],
      wind: SAND_WIND * 0.8,
      rise: [0, 0.25],
      kind: 'sand',
    });
  }

  /** A cada quadro, com os pés do jogador (ou da câmera, na tela de entrada). */
  update(dt: number, x: number, y: number, z: number) {
    this.time += dt;
    this.center.set(x, y, z);
    this.sampleTimer -= dt;
    if (this.sampleTimer <= 0) {
      this.sampleTimer = SAMPLE_INTERVAL;
      this.targetSnow = snowAmount(x, z, y);
      this.targetSand = biomeWeights(x, z).deserto * (1 - this.targetSnow);
    }
    const step = dt / FADE_SECONDS;
    this.snow += Math.max(-step, Math.min(step, this.targetSnow - this.snow));
    this.sand += Math.max(-step, Math.min(step, this.targetSand - this.sand));

    // Vento que vira devagar e tem rajadas.
    const yaw = WIND_YAW + 0.35 * Math.sin(this.time / 41) + 0.15 * Math.sin(this.time / 9.3);
    const gust = 0.75 + 0.25 * Math.sin(this.time / 5.1) + 0.15 * Math.sin(this.time * 1.7);
    const wx = Math.sin(yaw);
    const wz = Math.cos(yaw);
    // À noite as partículas não podem brilhar mais que o chão: a cor acompanha a luz do dia.
    const light = 0.22 + 0.78 * skyState().daylight;
    for (const l of this.layers) {
      const k = l.kind === 'snow' ? this.snow : this.sand;
      const ps = l.system;
      ps.emitRate = k > 0.02 ? l.rate * k * (l.kind === 'sand' ? gust : 1) : 0;
      if (ps.emitRate === 0 && ps.getActiveCount() === 0) continue;
      const speed = l.wind * gust;
      // As caixas nascem um pouco contra o vento, para a área em volta do jogador ficar cheia.
      const back = l.kind === 'sand' ? speed * 1.2 : speed * 3;
      ps.minEmitBox.x = -l.half - Math.max(0, wx) * back;
      ps.maxEmitBox.x = l.half + Math.max(0, -wx) * back;
      ps.minEmitBox.z = -l.half - Math.max(0, wz) * back;
      ps.maxEmitBox.z = l.half + Math.max(0, -wz) * back;
      ps.direction1.set(wx * speed * 0.8, l.rise[0], wz * speed * 0.8);
      ps.direction2.set(wx * speed * 1.2 + wz * 0.4, l.rise[1], wz * speed * 1.2 - wx * 0.4);
      const [c1, c2] = l.base;
      ps.color1.set(c1.r * light, c1.g * light, c1.b * light, c1.a);
      ps.color2.set(c2.r * light, c2.g * light, c2.b * light, c2.a);
    }
  }
}
