import { Constants } from '@babylonjs/core/Engines/constants';
import { Color3, Color4 } from '@babylonjs/core/Maths/math.color';
import { Vector3 } from '@babylonjs/core/Maths/math.vector';
import { Mesh } from '@babylonjs/core/Meshes/mesh';
import { VertexData } from '@babylonjs/core/Meshes/mesh.vertexData';
import { StandardMaterial } from '@babylonjs/core/Materials/standardMaterial';
import { TransformNode } from '@babylonjs/core/Meshes/transformNode';
import type { AbstractMesh } from '@babylonjs/core/Meshes/abstractMesh';
import type { Node } from '@babylonjs/core/node';
import { ParticleSystem } from '@babylonjs/core/Particles/particleSystem';
import '@babylonjs/core/Particles/particleSystemComponent';
import type { Scene } from '@babylonjs/core/scene';
import { biomeAt, groundHeight, walkFloor, isUnderground, waterSurfaceAt, type LevelLayout } from '@ambar/shared';
import { softDotTexture } from './Footprints.ts';
import { sound } from './Sound.ts';

// Efeitos visuais de combate: faíscas, poeira, fogo, fumaça, névoa d'água e lascas de âmbar, o arco do golpe corpo a
// corpo e o rastro da pedra. Tudo reaproveitado: cada tipo de partícula tem poucos sistemas fixos, usados em rodízio, e
// os arcos ficam num pool. Só visual: quem decide acerto e dano é o servidor.

/** Tipos de partícula. */
type Kind = 'spark' | 'dust' | 'fire' | 'smoke' | 'mist' | 'shard' | 'flash';
/** Chão onde algo bateu (escolhe o efeito e o som). */
export type ImpactSurface = 'water' | 'rock' | 'ground' | 'snow' | 'sand' | 'ash';

/** Sistemas por tipo (rodízio): dois impactos no mesmo quadro não brigam pelo mesmo emissor. */
const SYSTEMS_PER_KIND = 3;
/** Rastros de pedra ao mesmo tempo. */
const TRAIL_POOL = 6;
/** Arcos de golpe ao mesmo tempo. */
const ARC_POOL = 6;
/** Duração (s) do arco do golpe. */
const ARC_TIME = 0.24;
/** Inclinação acima da qual o chão conta como rocha (faísca em vez de poeira). */
const ROCK_SLOPE = 0.85;

/** Passo das partículas por quadro de 1/60 s: vida e velocidade em segundos de verdade (o padrão do Babylon é 0,01). */
const PARTICLE_SPEED = 1 / 60;

interface KindDef {
  capacity: number;
  additive: boolean;
  stretched?: boolean;
  /** Tamanho (m) no começo e no fim da vida. */
  size: [number, number];
  life: [number, number];
  power: [number, number];
  gravity: number;
  /** Cor que escurece de noite (poeira, fumaça); as que brilham (faísca, fogo) não. */
  lit: boolean;
}

const KINDS: Record<Kind, KindDef> = {
  spark: {
    capacity: 120,
    additive: true,
    stretched: true,
    size: [0.15, 0.04],
    life: [0.18, 0.5],
    power: [3, 9],
    gravity: -9,
    lit: false,
  },
  shard: {
    capacity: 90,
    additive: true,
    stretched: true,
    size: [0.2, 0.06],
    life: [0.25, 0.55],
    power: [2, 5.5],
    gravity: -7,
    lit: false,
  },
  // Clarão: uma bolha de luz que abre e some quase na hora.
  flash: { capacity: 12, additive: true, size: [0.5, 1.3], life: [0.09, 0.13], power: [0, 0], gravity: 0, lit: false },
  dust: {
    capacity: 110,
    additive: false,
    size: [0.25, 0.9],
    life: [0.5, 1.1],
    power: [0.6, 2.2],
    gravity: -0.8,
    lit: true,
  },
  fire: {
    capacity: 120,
    additive: true,
    size: [0.55, 0.15],
    life: [0.25, 0.6],
    power: [1, 4.5],
    gravity: 2,
    lit: false,
  },
  smoke: {
    capacity: 70,
    additive: false,
    size: [0.5, 1.8],
    life: [0.9, 1.9],
    power: [0.4, 1.6],
    gravity: 0.9,
    lit: true,
  },
  mist: { capacity: 90, additive: false, size: [0.14, 0.32], life: [0.35, 0.8], power: [2, 5], gravity: -9, lit: true },
};

/** Cores de poeira por chão (sRGB). */
const DUST: Record<Exclude<ImpactSurface, 'water'>, [string, string]> = {
  rock: ['#9a958c', '#6f6a63'],
  ground: ['#8a6a46', '#5e4a33'],
  snow: ['#f2f6ff', '#c9d6ea'],
  sand: ['#e0c48e', '#b9995f'],
  ash: ['#4a4644', '#2c2a29'],
};

export interface BurstOptions {
  count: number;
  color1: string;
  color2?: string;
  /** Direção principal (normalizada); sem ela, espalha para cima em volta. */
  dir?: Vector3;
  /** Quanto as direções variam em volta de `dir` (0 a ~1,5). */
  spread?: number;
  /** Multiplica a velocidade. */
  power?: number;
  /** Multiplica o tamanho. */
  size?: number;
  /** Meia largura (m) da caixa onde nascem. */
  box?: number;
  /** Achata para o chão (anel): só direções quase horizontais. */
  ring?: boolean;
}

interface Pool {
  def: KindDef;
  systems: { ps: ParticleSystem; at: Vector3 }[];
  next: number;
}

interface Arc {
  node: TransformNode;
  mesh: Mesh;
  mat: StandardMaterial;
  t: number;
  /** Lado do golpe (1 ou -1): alterna para os golpes seguidos não saírem iguais. */
  side: number;
  sweep: number;
  /** Primeira pessoa: o crescente fica preso à câmera, de frente, e varre a tela. */
  fp: boolean;
}

interface Trail {
  ps: ParticleSystem;
  busy: boolean;
}

const hex4 = (hex: string, a = 1) => {
  const c = Color3.FromHexString(hex);
  return new Color4(c.r, c.g, c.b, a);
};

export class CombatFx {
  private pools = new Map<Kind, Pool>();
  private arcs: Arc[] = [];
  private nextArc = 0;
  private arcSide = 1;
  private trails: Trail[] = [];

  constructor(
    private scene: Scene,
    private level: LevelLayout,
    /** Quanta luz há (0 a 1): poeira e fumaça escurecem de noite e na caverna. */
    private light: () => number = () => 1,
    /** Respingo na água (anéis e gotas do WaterEffects), quando a camada tem água. */
    private splash?: (x: number, z: number, power: number) => void,
  ) {
    const dot = softDotTexture(scene);
    for (const kind of Object.keys(KINDS) as Kind[]) {
      const def = KINDS[kind];
      const systems: Pool['systems'] = [];
      for (let i = 0; i < SYSTEMS_PER_KIND; i++) {
        const at = new Vector3();
        const ps = new ParticleSystem(`fx-${kind}-${i}`, Math.round(def.capacity / SYSTEMS_PER_KIND), scene);
        ps.particleTexture = dot;
        ps.emitter = at;
        ps.blendMode = def.additive ? ParticleSystem.BLENDMODE_ADD : ParticleSystem.BLENDMODE_STANDARD;
        if (def.stretched) ps.billboardMode = ParticleSystem.BILLBOARDMODE_STRETCHED;
        ps.addSizeGradient(0, def.size[0]);
        ps.addSizeGradient(1, def.size[1]);
        ps.minLifeTime = def.life[0];
        ps.maxLifeTime = def.life[1];
        ps.gravity = new Vector3(0, def.gravity, 0);
        ps.colorDead = new Color4(0, 0, 0, 0);
        ps.updateSpeed = PARTICLE_SPEED;
        ps.emitRate = 0;
        ps.manualEmitCount = 0;
        ps.minAngularSpeed = -2;
        ps.maxAngularSpeed = 2;
        ps.start();
        systems.push({ ps, at });
      }
      this.pools.set(kind, { def, systems, next: 0 });
    }
    this.makeArcs();
    for (let i = 0; i < TRAIL_POOL; i++) this.trails.push({ ps: this.makeTrail(i), busy: false });

    scene.onBeforeRenderObservable.add(() => {
      const dt = Math.min(0.05, scene.getEngine().getDeltaTime() / 1000);
      for (const a of this.arcs) if (a.t < ARC_TIME) this.stepArc(a, dt);
    });
  }

  /** Solta `count` partículas de um tipo num ponto. */
  burst(kind: Kind, x: number, y: number, z: number, o: BurstOptions) {
    const pool = this.pools.get(kind);
    if (!pool || o.count <= 0) return;
    const { def } = pool;
    const s = pool.systems[pool.next];
    pool.next = (pool.next + 1) % pool.systems.length;
    const ps = s.ps;
    s.at.set(x, y, z);
    const dim = def.lit ? 0.25 + 0.75 * Math.max(0, Math.min(1, this.light())) : 1;
    const c1 = hex4(o.color1);
    const c2 = hex4(o.color2 ?? o.color1, def.additive ? 0.9 : 0.75);
    if (!def.additive) {
      c1.a = 0.8;
      c1.r *= dim;
      c1.g *= dim;
      c1.b *= dim;
      c2.r *= dim;
      c2.g *= dim;
      c2.b *= dim;
    }
    ps.color1 = c1;
    ps.color2 = c2;
    // Some ficando transparente na própria cor (para o preto, a poeira clara virava fumaça escura).
    ps.colorDead = def.additive
      ? new Color4(0, 0, 0, 0)
      : new Color4((c1.r + c2.r) / 2, (c1.g + c2.g) / 2, (c1.b + c2.b) / 2, 0);
    const b = o.box ?? 0.1;
    ps.minEmitBox = new Vector3(-b, -b * 0.3, -b);
    ps.maxEmitBox = new Vector3(b, b * 0.3, b);
    const spread = o.spread ?? 0.6;
    if (o.ring) {
      ps.direction1 = new Vector3(-1, 0.05, -1);
      ps.direction2 = new Vector3(1, 0.35, 1);
    } else if (o.dir) {
      ps.direction1 = new Vector3(o.dir.x - spread, o.dir.y - spread, o.dir.z - spread);
      ps.direction2 = new Vector3(o.dir.x + spread, o.dir.y + spread, o.dir.z + spread);
    } else {
      ps.direction1 = new Vector3(-spread, 0.4, -spread);
      ps.direction2 = new Vector3(spread, 1.4, spread);
    }
    const pw = o.power ?? 1;
    ps.minEmitPower = def.power[0] * pw;
    ps.maxEmitPower = def.power[1] * pw;
    const sz = o.size ?? 1;
    ps.minScaleX = ps.minScaleY = 0.7 * sz;
    ps.maxScaleX = ps.maxScaleY = 1.3 * sz;
    // O que ficou para soltar deste sistema (outro impacto no mesmo quadro) soma, até a capacidade.
    ps.manualEmitCount = Math.min(ps.getCapacity(), Math.max(0, ps.manualEmitCount) + Math.round(o.count));
  }

  /** Clarão curto num ponto (impacto, magia saindo da mão). */
  flash(x: number, y: number, z: number, color: string, size = 1) {
    this.burst('flash', x, y, z, { count: 1, color1: color, size, box: 0 });
  }

  /** Que chão há no ponto: água, rocha (paredão, caverna, pedra solta), neve, areia, cinza ou terra. */
  surfaceAt(x: number, y: number, z: number): ImpactSurface {
    if (isUnderground(this.level, x, z, y)) return 'rock';
    const water = waterSurfaceAt(this.level, x, z);
    if (water !== undefined && y <= water + 0.4) return 'water';
    if (this.level.heightmap?.ceilingData) return 'rock';
    const g = groundHeight(this.level, x, z);
    if (y > g + 0.6) return 'rock'; // bateu em algo acima do chão: pedra, pilar, parede de rocha criada
    const sx = groundHeight(this.level, x + 0.6, z) - groundHeight(this.level, x - 0.6, z);
    const sz = groundHeight(this.level, x, z + 0.6) - groundHeight(this.level, x, z - 0.6);
    if (Math.hypot(sx, sz) / 1.2 > ROCK_SLOPE) return 'rock';
    const biome = biomeAt(x, z);
    if (biome === 'neve') return 'snow';
    if (biome === 'deserto') return 'sand';
    if (biome === 'vulcao') return 'ash';
    return 'ground';
  }

  /** Chão (ou água) embaixo do ponto. */
  floorBelow(x: number, y: number, z: number): number {
    if (isUnderground(this.level, x, z, y)) return walkFloor(this.level, x, z, y);
    return Math.max(walkFloor(this.level, x, z, y), waterSurfaceAt(this.level, x, z) ?? -Infinity);
  }

  /**
   * Algo bateu no mundo em (x, y, z): respingo na água, faíscas e lascas na rocha, poeira na terra, na areia e na
   * neve. `power` 1 = pedra arremessada. `dir` = de onde veio (os pedaços voltam para esse lado).
   */
  impact(x: number, y: number, z: number, power = 1, dir?: Vector3, silent = false): ImpactSurface {
    const surface = this.surfaceAt(x, y, z);
    const back = dir ? new Vector3(-dir.x * 0.6, 0.9, -dir.z * 0.6) : undefined;
    if (surface === 'water') {
      const w = waterSurfaceAt(this.level, x, z) ?? y;
      this.splash?.(x, z, Math.min(1, 0.4 + power * 0.5));
      this.burst('mist', x, w + 0.05, z, {
        count: 14 * power,
        color1: '#e9f6ff',
        color2: '#a9d4ee',
        spread: 0.5,
        dir: new Vector3(0, 1, 0),
      });
      if (!silent) sound.sfx('splash', { x, y: w, z }, Math.min(1.2, 0.6 + power * 0.4));
      return surface;
    }
    const [d1, d2] = DUST[surface];
    this.burst('dust', x, y + 0.1, z, {
      count: 10 * power,
      color1: d1,
      color2: d2,
      spread: 0.9,
      power: 0.8 + power * 0.3,
      size: 0.8 + power * 0.25,
      box: 0.15,
    });
    if (surface === 'rock' || surface === 'ash') {
      this.burst('spark', x, y + 0.05, z, {
        count: 9 * power,
        color1: '#fff4c8',
        color2: surface === 'ash' ? '#ff7a2e' : '#ffc46b',
        dir: back,
        spread: 0.9,
      });
    }
    // Torrões e pedrinhas (lascas escuras que caem rápido).
    this.burst('shard', x, y + 0.05, z, {
      count: 5 * power,
      color1: d2,
      color2: d2,
      dir: back,
      spread: 0.8,
      power: 0.7,
      size: 0.8,
    });
    if (!silent) sound.sfx(surface === 'rock' ? 'impactRock' : 'impact', { x, y, z }, Math.min(1.3, 0.6 + power * 0.4));
    return surface;
  }

  /** Golpe que pegou num jogador ou criatura: lascas de âmbar (jogador) ou verdes (criatura) e um baque. */
  bodyHit(x: number, y: number, z: number, creature: boolean, strength = 1) {
    const k = Math.min(2, Math.max(0.5, strength));
    // Nasce na superfície do corpo, do lado de quem olha: do centro, o próprio corpo escondia quase tudo.
    const eye = this.scene.activeCamera?.globalPosition;
    if (eye) {
      const d = Math.hypot(eye.x - x, eye.z - z) || 1;
      x += ((eye.x - x) / d) * Math.min(0.5, d * 0.5);
      z += ((eye.z - z) / d) * Math.min(0.5, d * 0.5);
    }
    this.flash(x, y, z, creature ? '#b8ff7a' : '#ffc861', 0.8 * k);
    this.burst('shard', x, y, z, {
      count: 18 * k,
      color1: creature ? '#d9ff8a' : '#ffe08a',
      color2: creature ? '#6fbf3a' : '#f2a93b',
      spread: 1.2,
      power: 0.9,
    });
    this.burst('spark', x, y, z, {
      count: 10 * k,
      color1: '#ffffff',
      color2: creature ? '#b8ff9a' : '#ffd27a',
      spread: 1.3,
    });
    sound.sfx('hitFlesh', { x, y, z }, 0.7 + 0.3 * k);
  }

  /** Rastro de poeira (pedra) ou de fogo (Bola de Fogo) preso numa malha que voa. Devolve a função que o solta. */
  attachTrail(mesh: AbstractMesh, kind: 'dust' | 'fire' = 'dust'): () => void {
    const t = this.trails.find((o) => !o.busy);
    if (!t) return () => {};
    t.busy = true;
    const ps = t.ps;
    ps.emitter = mesh;
    const dim = 0.3 + 0.7 * Math.max(0, Math.min(1, this.light()));
    if (kind === 'fire') {
      ps.blendMode = ParticleSystem.BLENDMODE_ADD;
      ps.color1 = hex4('#ffd27a');
      ps.color2 = hex4('#ff5a1f', 0.9);
      ps.minScaleX = ps.minScaleY = 1.6;
      ps.maxScaleX = ps.maxScaleY = 2.4;
      ps.colorDead = new Color4(0, 0, 0, 0);
      ps.emitRate = 90;
    } else {
      ps.blendMode = ParticleSystem.BLENDMODE_STANDARD;
      ps.color1 = new Color4(0.78 * dim, 0.74 * dim, 0.68 * dim, 0.55);
      ps.color2 = new Color4(0.6 * dim, 0.56 * dim, 0.5 * dim, 0.4);
      ps.minScaleX = ps.minScaleY = 0.8;
      ps.maxScaleX = ps.maxScaleY = 1.2;
      ps.colorDead = new Color4(0.7 * dim, 0.66 * dim, 0.6 * dim, 0);
      ps.emitRate = 55;
    }
    let released = false;
    return () => {
      if (released) return;
      released = true;
      ps.emitRate = 0;
      // Espera as últimas partículas sumirem antes de devolver o sistema (ele segue a malha, que já saiu).
      const last = mesh.position.clone();
      ps.emitter = last;
      setTimeout(() => (t.busy = false), 900);
    };
  }

  /**
   * Arco do golpe corpo a corpo, na altura do peito de quem golpeia (`x, y, z` = pés), virado para `yaw`. `range` e
   * `arcDeg` são os da arma (o arco desenhado mostra o alcance de verdade). `color` = brilho do golpe.
   * `side` = para que lado o golpe vai: 1 da esquerda para a direita, -1 ao contrário (sem ele, alterna).
   * `view` (só o próprio jogador em primeira pessoa): a câmera. Ali o arco deitado ficaria de lado para o olho, então o
   * crescente fica de frente, preso à câmera, e corta a tela na diagonal.
   */
  swing(
    x: number,
    y: number,
    z: number,
    yaw: number,
    pitch: number,
    range: number,
    arcDeg: number,
    color = '#ffe3a6',
    view?: Node,
    side = -this.arcSide,
  ) {
    const a = this.arcs[this.nextArc];
    this.nextArc = (this.nextArc + 1) % this.arcs.length;
    this.arcSide = side;
    a.side = this.arcSide;
    a.sweep = (arcDeg * Math.PI) / 180;
    a.t = 0;
    a.fp = !!view;
    a.node.parent = view ?? null;
    if (view) {
      a.node.position.set(0.05, -0.5, 1.1);
      a.node.rotation.set(0, 0, 0);
      a.mesh.scaling.set(0.8 * side, 1, 0.8); // espelhado para a esquerda: a ponta brilhante vai na frente
      a.mesh.rotation.set(-Math.PI / 2, 0, 0);
    } else {
      a.node.position.set(x + Math.sin(yaw) * 0.25, y + 1.2, z + Math.cos(yaw) * 0.25);
      a.node.rotation.set(Math.max(-0.5, Math.min(0.5, pitch * 0.6)), yaw, 0);
      a.mesh.scaling.set(range * side, 1, range);
    }
    // Na primeira pessoa o arco passa pelo céu claro: um tom mais quente para não sumir no branco.
    a.mat.emissiveColor = Color3.FromHexString(view ? '#ffc861' : color);
    a.node.setEnabled(true);
    this.stepArc(a, 0);
    sound.sfx('swing', { x, y: y + 1.2, z });
  }

  private stepArc(a: Arc, dt: number) {
    a.t += dt;
    const k = Math.min(1, a.t / ARC_TIME);
    if (k >= 1) {
      a.node.setEnabled(false);
      return;
    }
    const ease = 1 - (1 - k) ** 2.2;
    if (a.fp) {
      // De frente para o olho: o crescente gira em volta da linha de visão, de um lado ao outro, por cima.
      a.node.rotation.z = a.side * (1.0 - 2.0 * ease);
    } else {
      // Deitado em volta do corpo: gira de um lado ao outro do arco da arma, um pouco inclinado (golpe na diagonal).
      // Como no machado da animação: desce da direita para a esquerda e volta subindo.
      a.mesh.rotation.set(0, a.side * (ease - 0.5) * a.sweep, 0.35);
    }
    a.mesh.visibility = Math.sin(Math.PI * Math.min(1, k * 1.15)) ** 0.6;
  }

  /**
   * Malha do crescente: setor de anel de 80° perto do alcance da arma. O brilho é mais forte na borda de fora e cresce
   * da cauda para a frente, mas a ponta também some aos poucos (sem corte seco).
   */
  private makeArcs() {
    const SEG = 28;
    const SPAN = (80 * Math.PI) / 180;
    // Anéis (fração do alcance) e quanto cada um brilha: a lâmina é a faixa entre 0,8 e 0,95.
    const RINGS: [number, number][] = [
      [0.62, 0],
      [0.8, 0.22],
      [0.9, 1],
      [0.955, 0.75],
      [1, 0],
    ];
    const smooth = (a: number, b: number, x: number) => {
      const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
      return t * t * (3 - 2 * t);
    };
    const positions: number[] = [];
    const colors: number[] = [];
    const indices: number[] = [];
    const nr = RINGS.length;
    for (let i = 0; i <= SEG; i++) {
      const u = i / SEG; // 0 = cauda, 1 = ponta
      const ang = (u - 0.5) * SPAN;
      const sx = Math.sin(ang);
      const cz = Math.cos(ang);
      const along = smooth(0, 0.8, u) * (1 - smooth(0.88, 1, u));
      // A cauda fica fina: a faixa encolhe para a borda de fora.
      const thin = 0.35 + 0.65 * smooth(0, 0.7, u);
      for (const [r, glow] of RINGS) {
        const rr = 1 - (1 - r) * thin;
        positions.push(sx * rr, 0, cz * rr);
        colors.push(1, 1, 1, glow * along);
      }
      if (i < SEG) {
        const b = i * nr;
        for (let k = 0; k < nr - 1; k++) {
          indices.push(b + k, b + nr + k, b + k + 1, b + k + 1, b + nr + k, b + nr + k + 1);
        }
      }
    }
    const vd = new VertexData();
    vd.positions = positions;
    vd.colors = colors;
    vd.indices = indices;
    const base = new Mesh('fx-arc', this.scene);
    vd.applyToMesh(base);
    base.hasVertexAlpha = true;
    base.isPickable = false;
    base.setEnabled(false);
    for (let i = 0; i < ARC_POOL; i++) {
      const node = new TransformNode(`fx-arc-node-${i}`, this.scene);
      const mesh = base.clone(`fx-arc-${i}`, node);
      const mat = new StandardMaterial(`fx-arc-mat-${i}`, this.scene);
      mat.disableLighting = true;
      mat.diffuseColor = Color3.Black();
      mat.specularColor = Color3.Black();
      mat.emissiveColor = new Color3(1, 0.9, 0.65);
      mat.backFaceCulling = false;
      mat.alphaMode = Constants.ALPHA_ADD;
      mat.disableDepthWrite = true;
      mesh.material = mat;
      mesh.hasVertexAlpha = true;
      mesh.setEnabled(true);
      node.setEnabled(false);
      this.arcs.push({ node, mesh, mat, t: ARC_TIME, side: 1, sweep: 1, fp: false });
    }
  }

  private makeTrail(i: number): ParticleSystem {
    const ps = new ParticleSystem(`fx-trail-${i}`, 60, this.scene);
    ps.particleTexture = softDotTexture(this.scene);
    ps.emitter = new Vector3();
    ps.minEmitBox = new Vector3(-0.04, -0.04, -0.04);
    ps.maxEmitBox = new Vector3(0.04, 0.04, 0.04);
    ps.direction1 = new Vector3(-0.2, 0.1, -0.2);
    ps.direction2 = new Vector3(0.2, 0.4, 0.2);
    ps.minEmitPower = 0.1;
    ps.maxEmitPower = 0.4;
    ps.addSizeGradient(0, 0.12);
    ps.addSizeGradient(1, 0.4);
    ps.minLifeTime = 0.25;
    ps.maxLifeTime = 0.55;
    ps.colorDead = new Color4(0, 0, 0, 0);
    ps.updateSpeed = PARTICLE_SPEED;
    ps.emitRate = 0;
    ps.start();
    return ps;
  }
}
