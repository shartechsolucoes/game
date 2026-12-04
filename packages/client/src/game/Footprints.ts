import { Constants } from '@babylonjs/core/Engines/constants';
import { Color3, Color4 } from '@babylonjs/core/Maths/math.color';
import { Vector3 } from '@babylonjs/core/Maths/math.vector';
import { Mesh } from '@babylonjs/core/Meshes/mesh';
import { MeshBuilder } from '@babylonjs/core/Meshes/meshBuilder';
import '@babylonjs/core/Meshes/thinInstanceMesh';
import { DynamicTexture } from '@babylonjs/core/Materials/Textures/dynamicTexture';
import { Texture } from '@babylonjs/core/Materials/Textures/texture';
import { StandardMaterial } from '@babylonjs/core/Materials/standardMaterial';
import { ParticleSystem } from '@babylonjs/core/Particles/particleSystem';
import '@babylonjs/core/Particles/particleSystemComponent';
import { Scene } from '@babylonjs/core/scene';
import { biomeWeights, waterSurfaceAt, type LevelLayout } from '@ambar/shared';
import { skyState } from './Sky.ts';

// Pegadas na areia e na neve (só Camada 1): cada pé deixa uma marca no chão desenhado, que clareia e some depois de
// um tempo. Só visual: nada aqui afeta a física nem vai para a rede (cada cliente marca os passos que vê).

/** Pegadas ao mesmo tempo; quando acabam, a mais antiga é reaproveitada. */
const MAX_PRINTS = 360;
/** Tempo (s) que a pegada fica no chão; nos últimos PRINT_FADE segundos ela clareia até sumir. */
const PRINT_LIFE = 18;
const PRINT_FADE = 7;
/** Metros andados entre uma pegada e a próxima (pé alternado). */
const STRIDE = 0.72;

/** Sola de um modelo (m): largura, comprimento e distância do centro do pé ao meio do corpo, parado. */
interface Foot {
  width: number;
  length: number;
  side: number;
}
/**
 * Sola de cada classe, medida nos GLB com o boneco de 1,8 m (os vértices dos últimos 6% da altura). Classe sem modelo
 * próprio usa o mago (templateFor em main.ts).
 */
const FEET: Record<string, Foot> = {
  vanguard: { width: 0.24, length: 0.32, side: 0.22 }, // matreus.glb
  tracker: { width: 0.22, length: 0.36, side: 0.27 }, // arqueiro.glb
  mage: { width: 0.13, length: 0.22, side: 0.18 }, // mage.glb
};
/** Andando, os pés passam mais perto da linha do corpo do que parados. */
const GAIT_SIDE = 0.8;
/** Fração da textura que a sola ocupa (largura e comprimento): o quadrado é maior que a marca. */
const SOLE_FILL_W = 0.6;
const SOLE_FILL_L = 0.88;
/** A marca sai um pouco maior que a sola (a areia e a neve cedem em volta). */
const PRINT_GROW = 1.08;
/** Altura (m) da pegada acima do chão; o zOffset do material faz o resto. */
const PRINT_LIFT = 0.02;
/** Pés até esta altura (m) acima do chão desenhado contam como pisando. */
const GROUNDED_GAP = 0.25;
/** Andou mais que isto (m) num quadro: teletransporte ou portal, não marca o caminho. */
const TELEPORT_JUMP = 3;
/** Chão mais íngreme que isto (graus) é rocha no shader do terreno: sem pegada. */
const MAX_PRINT_SLOPE = 34;
const MIN_NORMAL_Y = Math.cos((MAX_PRINT_SLOPE * Math.PI) / 180);
/** Quanto do bioma (0–1) o ponto precisa ter para marcar. */
const MIN_SOFT = 0.45;
/** Faixa (m acima do mar) da areia da costa, a mesma `beachEdge` média do shader do terreno. */
const BEACH_HEIGHT = 1.4;

/** Quanto cada canal da cor do chão escurece dentro da pegada (o chão é multiplicado por 1 − isto). */
const SHADE: Record<SoftGround, [number, number, number]> = {
  sand: [0.2, 0.27, 0.36],
  snow: [0.26, 0.19, 0.07],
};
/** Poeira levantada a cada passo, na cor de cada chão. */
const KICK_COLOR: Record<SoftGround, [Color4, Color4]> = {
  sand: [new Color4(0.86, 0.7, 0.5, 0.55), new Color4(0.78, 0.6, 0.4, 0.35)],
  snow: [new Color4(0.95, 0.97, 1, 0.7), new Color4(0.85, 0.9, 1, 0.45)],
};

export type SoftGround = 'sand' | 'snow';

/** Neve pelo bioma ou pela altura (acima de ~178 m), como no shader do terreno. */
export function snowAmount(x: number, z: number, y: number): number {
  const w = biomeWeights(x, z);
  const t = Math.min(1, Math.max(0, (y - 178) / 20));
  return Math.max(w.neve, t * t * (3 - 2 * t) * (1 - w.vulcao));
}

/** Chão fofo em (x, z) com os pés na altura y: neve, areia (deserto ou praia) ou nada. Não olha a inclinação. */
export function softGroundAt(level: LevelLayout, x: number, z: number, y: number): SoftGround | null {
  const snow = snowAmount(x, z, y);
  if (snow >= MIN_SOFT) return 'snow';
  const sand = biomeWeights(x, z).deserto;
  const beach = level.seaLevel !== undefined && y < level.seaLevel + BEACH_HEIGHT;
  return sand >= MIN_SOFT || beach ? 'sand' : null;
}

interface Tracked {
  x: number;
  z: number;
  /** Metros andados desde a última pegada. */
  walked: number;
  /** Próximo pé: 1 direito, −1 esquerdo. */
  side: number;
  grounded: boolean;
}

interface Print {
  age: number;
  shade: [number, number, number];
}

/** Desenha a sola (ponta e calcanhar) em tons de cinza: preto não marca, branco é a pegada mais funda. */
function footTexture(scene: Scene): Texture {
  const W = 64;
  const H = 128;
  const tex = new DynamicTexture('pegada-tex', { width: W, height: H }, scene, true);
  const ctx = tex.getContext() as unknown as CanvasRenderingContext2D;
  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, W, H);
  ctx.filter = 'blur(3px)';
  const sole = (grey: number, grow: number) => {
    ctx.fillStyle = `rgb(${grey},${grey},${grey})`;
    ctx.beginPath(); // ponta do pé (larga) e o arco que desce até o calcanhar
    ctx.ellipse(33, 38, 19 + grow, 30 + grow, 0.08, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.ellipse(31, 73, 12 + grow, 18 + grow, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath(); // calcanhar
    ctx.ellipse(30, 100, 14 + grow, 17 + grow, 0, 0, Math.PI * 2);
    ctx.fill();
  };
  sole(140, 2);
  sole(235, -3);
  // Ranhuras da sola: faixas um pouco menos fundas.
  ctx.filter = 'blur(2px)';
  ctx.fillStyle = 'rgba(0,0,0,0.12)';
  for (let y = 20; y < 116; y += 14) {
    if (y > 78 && y < 88) continue;
    ctx.fillRect(10, y, 44, 5);
  }
  tex.update(false);
  tex.wrapU = Texture.CLAMP_ADDRESSMODE;
  tex.wrapV = Texture.CLAMP_ADDRESSMODE;
  return tex;
}

/** Bolinha suave para a poeira e os flocos (também usada por BiomeParticles). */
export function softDotTexture(scene: Scene): Texture {
  const existing = scene.textures.find((t) => t.name === 'ponto-suave');
  if (existing) return existing as Texture;
  const N = 32;
  const tex = new DynamicTexture('ponto-suave', { width: N, height: N }, scene, true);
  const ctx = tex.getContext() as unknown as CanvasRenderingContext2D;
  const g = ctx.createRadialGradient(N / 2, N / 2, 0, N / 2, N / 2, N / 2);
  g.addColorStop(0, 'rgba(255,255,255,1)');
  g.addColorStop(0.45, 'rgba(255,255,255,0.7)');
  g.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.clearRect(0, 0, N, N);
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, N, N);
  tex.hasAlpha = true;
  tex.update(false);
  return tex;
}

/**
 * Pegadas na areia (deserto e praia) e na neve da Camada 1, para o jogador e para os outros. A marca é um quadrado
 * deitado no chão (instância fina) que escurece o que está embaixo (mistura "subtrair": chão × (1 − cor)), então
 * acompanha a luz do dia sozinha e some indo para preto. A cada passo sobe um pouco de poeira ou neve.
 */
export class Footprints {
  private mesh: Mesh;
  private matrices = new Float32Array(MAX_PRINTS * 16);
  private colors = new Float32Array(MAX_PRINTS * 4);
  private prints: Print[] = [];
  private next = 0;
  private alive = 0;
  private tracked = new WeakMap<object, Tracked>();
  private kick: ParticleSystem;
  private kickAt = new Vector3();

  constructor(
    scene: Scene,
    private level: LevelLayout,
    /** Altura do chão desenhado (voxels) sob o ponto; sem resposta, usa a altura dos pés. */
    private floorAt: (x: number, z: number, y: number) => number | undefined,
  ) {
    const mat = new StandardMaterial('pegada-mat', scene);
    mat.diffuseTexture = footTexture(scene);
    mat.diffuseColor = Color3.Black();
    mat.specularColor = Color3.Black();
    mat.emissiveColor = Color3.White();
    mat.disableLighting = true;
    mat.fogEnabled = false;
    mat.backFaceCulling = false; // o pé esquerdo é o direito espelhado (escala x negativa)
    mat.alphaMode = Constants.ALPHA_SUBTRACT;
    mat.transparencyMode = StandardMaterial.MATERIAL_ALPHABLEND;
    mat.disableDepthWrite = true;
    mat.zOffset = -3;

    this.mesh = MeshBuilder.CreateGround('pegadas', { width: 1, height: 1 }, scene);
    this.mesh.material = mat;
    this.mesh.isPickable = false;
    this.mesh.alwaysSelectAsActiveMesh = true;
    this.mesh.doNotSyncBoundingInfo = true;
    for (let i = 0; i < MAX_PRINTS; i++) {
      this.prints.push({ age: PRINT_LIFE, shade: SHADE.sand });
      // Sobra sem uso: escala zero (nada desenhado) e cor preta (não escurece).
      this.matrices[i * 16 + 15] = 1;
    }
    this.mesh.thinInstanceSetBuffer('matrix', this.matrices, 16, false);
    this.mesh.thinInstanceSetBuffer('color', this.colors, 4, false);

    const kick = new ParticleSystem('pegada-poeira', 120, scene);
    kick.particleTexture = softDotTexture(scene);
    kick.emitter = this.kickAt;
    kick.minEmitBox = new Vector3(-0.12, 0, -0.12);
    kick.maxEmitBox = new Vector3(0.12, 0.05, 0.12);
    kick.direction1 = new Vector3(-0.6, 0.9, -0.6);
    kick.direction2 = new Vector3(0.6, 1.6, 0.6);
    kick.minEmitPower = 0.4;
    kick.maxEmitPower = 0.9;
    kick.gravity = new Vector3(0, -2.2, 0);
    kick.minSize = 0.04;
    kick.maxSize = 0.11;
    kick.minLifeTime = 0.35;
    kick.maxLifeTime = 0.8;
    kick.emitRate = 0;
    kick.manualEmitCount = 0;
    kick.colorDead = new Color4(1, 1, 1, 0);
    kick.blendMode = ParticleSystem.BLENDMODE_STANDARD;
    kick.start();
    this.kick = kick;
  }

  /**
   * Informa onde estão os pés de alguém (`playerClass` escolhe o tamanho da sola). Chamado a cada quadro para o
   * jogador e para os outros.
   */
  track(key: object, x: number, y: number, z: number, playerClass = '') {
    const foot = FEET[playerClass] ?? FEET.mage;
    const t = this.tracked.get(key);
    if (!t) {
      this.tracked.set(key, { x, z, walked: 0, side: 1, grounded: true });
      return;
    }
    const dx = x - t.x;
    const dz = z - t.z;
    const moved = Math.hypot(dx, dz);
    t.x = x;
    t.z = z;
    if (moved > TELEPORT_JUMP) {
      t.walked = 0;
      return;
    }
    const floor = this.floorAt(x, z, y) ?? y;
    const grounded = y - floor < GROUNDED_GAP;
    if (!grounded) {
      t.grounded = false;
      return;
    }
    const heading = moved > 1e-4 ? Math.atan2(dx, dz) : undefined;
    if (!t.grounded) {
      // Pouso: os dois pés juntos.
      t.grounded = true;
      t.walked = 0;
      if (heading !== undefined) {
        this.step(x, z, y, heading, foot, 1, foot.side, 1.3);
        this.step(x, z, y, heading, foot, -1, foot.side, 1.3);
      }
      return;
    }
    if (heading === undefined) return;
    t.walked += moved;
    if (t.walked < STRIDE) return;
    t.walked %= STRIDE;
    this.step(x, z, y, heading, foot, t.side, foot.side * GAIT_SIDE, 1);
    t.side = -t.side;
  }

  /**
   * Marca um pé (side 1 direito, −1 esquerdo, a `apart` m do meio do corpo) virado para `heading`, se o chão ali for
   * areia ou neve plana.
   */
  private step(
    x: number,
    z: number,
    y: number,
    heading: number,
    foot: Foot,
    side: number,
    apart: number,
    kick: number,
  ) {
    const sx = Math.cos(heading);
    const sz = -Math.sin(heading);
    const fx = x + sx * apart * side;
    const fz = z + sz * apart * side;
    const ground = softGroundAt(this.level, fx, fz, y);
    if (!ground) return;
    const water = waterSurfaceAt(this.level, fx, fz);
    if (water !== undefined && y < water + 0.05) return;
    // Inclinação do chão desenhado em volta do pé: a marca deita nela, e encosta íngreme (rocha) não marca.
    const r = 0.3;
    const h = this.floorAt(fx, fz, y) ?? y;
    const hx = (this.floorAt(fx + r, fz, y) ?? h) - (this.floorAt(fx - r, fz, y) ?? h);
    const hz = (this.floorAt(fx, fz + r, y) ?? h) - (this.floorAt(fx, fz - r, y) ?? h);
    const n = new Vector3(-hx / (2 * r), 1, -hz / (2 * r)).normalize();
    if (n.y < MIN_NORMAL_Y) return;
    // Frente do pé ao longo do chão e o lado (x da malha) perpendicular às duas.
    const f = new Vector3(Math.sin(heading), 0, Math.cos(heading));
    f.subtractInPlace(n.scale(Vector3.Dot(f, n))).normalize();
    const right = Vector3.Cross(n, f);
    const i = this.next;
    this.next = (this.next + 1) % MAX_PRINTS;
    const m = this.matrices;
    const o = i * 16;
    const w = ((foot.width * PRINT_GROW) / SOLE_FILL_W) * side; // pé esquerdo espelhado
    const len = (foot.length * PRINT_GROW) / SOLE_FILL_L;
    m[o] = right.x * w;
    m[o + 1] = right.y * w;
    m[o + 2] = right.z * w;
    m[o + 3] = 0;
    m[o + 4] = n.x;
    m[o + 5] = n.y;
    m[o + 6] = n.z;
    m[o + 7] = 0;
    // A ponta do pé fica no alto da textura, que na malha (CreateGround) é o lado −z: por isso o comprimento negativo.
    m[o + 8] = -f.x * len;
    m[o + 9] = -f.y * len;
    m[o + 10] = -f.z * len;
    m[o + 11] = 0;
    m[o + 12] = fx + n.x * PRINT_LIFT;
    m[o + 13] = h + n.y * PRINT_LIFT;
    m[o + 14] = fz + n.z * PRINT_LIFT;
    m[o + 15] = 1;
    this.mesh.thinInstanceBufferUpdated('matrix');
    const p = this.prints[i];
    if (p.age >= PRINT_LIFE) this.alive++;
    p.age = 0;
    p.shade = SHADE[ground];

    // Poeira ou neve que o pé levanta.
    const [c1, c2] = KICK_COLOR[ground];
    const light = 0.25 + 0.75 * skyState().daylight;
    this.kick.color1 = new Color4(c1.r * light, c1.g * light, c1.b * light, c1.a);
    this.kick.color2 = new Color4(c2.r * light, c2.g * light, c2.b * light, c2.a);
    this.kickAt.set(fx, h + 0.03, fz);
    this.kick.manualEmitCount = Math.max(0, this.kick.manualEmitCount) + Math.round(5 * kick);
  }

  /** Envelhece as pegadas: cor cheia até perto do fim, depois clareia até não escurecer mais nada. */
  update(dt: number) {
    if (this.alive === 0) return;
    const c = this.colors;
    for (let i = 0; i < MAX_PRINTS; i++) {
      const p = this.prints[i];
      if (p.age >= PRINT_LIFE) continue;
      p.age += dt;
      const o = i * 4;
      if (p.age >= PRINT_LIFE) {
        this.alive--;
        c[o] = c[o + 1] = c[o + 2] = 0;
        this.matrices.fill(0, i * 16, i * 16 + 15);
        this.mesh.thinInstanceBufferUpdated('matrix');
        continue;
      }
      // Assenta no primeiro quarto de segundo (o pé afunda) e clareia no fim.
      const k = Math.min(1, p.age / 0.25, (PRINT_LIFE - p.age) / PRINT_FADE);
      c[o] = p.shade[0] * k;
      c[o + 1] = p.shade[1] * k;
      c[o + 2] = p.shade[2] * k;
      c[o + 3] = 1;
    }
    this.mesh.thinInstanceBufferUpdated('color');
  }
}
