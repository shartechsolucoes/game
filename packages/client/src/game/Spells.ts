import { Color3 } from '@babylonjs/core/Maths/math.color';
import { Vector3 } from '@babylonjs/core/Maths/math.vector';
import { Mesh } from '@babylonjs/core/Meshes/mesh';
import { MeshBuilder } from '@babylonjs/core/Meshes/meshBuilder';
import { StandardMaterial } from '@babylonjs/core/Materials/standardMaterial';
import type { Scene } from '@babylonjs/core/scene';
import { spellById, type SpellDef, type SpellFxEvent } from '@ambar/shared';

/** Efeito em andamento: `frame` recebe o tempo decorrido (ms); ao passar de `dur`, é liberado. */
interface Effect {
  t0: number;
  dur: number;
  frame: (ms: number) => void;
  dispose: () => void;
}

/** O que um builder devolve: duração total e o quadro a quadro. */
interface Built {
  dur: number;
  frame: (ms: number) => void;
}

const clamp01 = (t: number) => Math.min(1, Math.max(0, t));
/** Posição no trecho `a`→`b` (t = 0 no início, 1 na chegada; fora disso fica preso nas pontas). */
const at = (a: Vector3, b: Vector3, t: number) => Vector3.Lerp(a, b, clamp01(t));
/** Desaceleração suave (começa rápido, termina devagar). */
const out = (t: number) => 1 - (1 - clamp01(t)) ** 3;

/** Malhas e materiais de um efeito, liberados juntos quando ele acaba. */
class Parts {
  private meshes: Mesh[] = [];
  private mats: StandardMaterial[] = [];
  private count = 0;

  constructor(
    readonly scene: Scene,
    private prefix: string,
  ) {}

  /** Material que brilha sem depender de luz, na cor da magia. */
  glow(hex: string, alpha = 1): StandardMaterial {
    const mat = new StandardMaterial(`${this.prefix}-mat${this.mats.length}`, this.scene);
    mat.emissiveColor = Color3.FromHexString(hex);
    mat.diffuseColor = Color3.Black();
    mat.specularColor = Color3.Black();
    mat.disableLighting = true;
    mat.alpha = alpha;
    mat.backFaceCulling = false;
    this.mats.push(mat);
    return mat;
  }

  /** Nome único dentro do efeito (o Babylon exige nomes distintos só por clareza de depuração). */
  nextName(kind: string): string {
    return `${this.prefix}-${kind}${this.count++}`;
  }

  /** Esfera de raio `r`: a malha base tem diâmetro 1, e o tamanho vem da escala (para animar). */
  sphere(r: number, mat: StandardMaterial): Mesh {
    const m = this.track(MeshBuilder.CreateSphere(this.nextName('s'), { diameter: 1, segments: 8 }, this.scene));
    m.material = mat;
    m.scaling.setAll(2 * r);
    return m;
  }

  /** Anel deitado no chão, de raio 1 (a escala define o raio real). */
  ring(mat: StandardMaterial): Mesh {
    const m = this.track(
      MeshBuilder.CreateTorus(this.nextName('r'), { diameter: 2, thickness: 0.05, tessellation: 40 }, this.scene),
    );
    m.material = mat;
    return m;
  }

  track<T extends Mesh>(m: T): T {
    m.isPickable = false;
    this.meshes.push(m);
    return m;
  }

  /** Solta uma malha antes do fim (o raio do Trovão é refeito a cada quadro). */
  drop(m: Mesh) {
    m.dispose();
    this.meshes = this.meshes.filter((o) => o !== m);
  }

  dispose() {
    for (const m of this.meshes) m.dispose();
    for (const m of this.mats) m.dispose();
    this.meshes = [];
    this.mats = [];
  }
}

/**
 * Efeitos visuais das magias (Q, R, Z, X). Quem decide o dano é o servidor: aqui só se desenha, com o
 * mesmo tempo de voo que o servidor usa para aplicar a área (`SpellDef.flightMs`).
 */
export class SpellEffects {
  private active: Effect[] = [];
  private seq = 0;

  constructor(private scene: Scene) {
    scene.onBeforeRenderObservable.add(() => {
      const now = performance.now();
      this.active = this.active.filter((fx) => {
        const ms = now - fx.t0;
        if (ms >= fx.dur) {
          fx.dispose();
          return false;
        }
        fx.frame(ms);
        return true;
      });
    });
  }

  /** Desenha a magia do evento, do conjurador (origem) até o ponto final. */
  cast(ev: SpellFxEvent) {
    const def = spellById(ev.spell);
    const parts = new Parts(this.scene, `spell${this.seq++}`);
    const o = new Vector3(ev.ox, ev.oy, ev.oz);
    const e = new Vector3(ev.ex, ev.ey, ev.ez);

    let built: Built;
    switch (ev.spell) {
      case 'spark':
        built = this.spark(parts, def, o, e);
        break;
      case 'fireball':
        built = this.fireball(parts, def, o, e);
        break;
      case 'lightning':
        built = this.lightning(parts, def, o, e);
        break;
      case 'nova':
        built = this.nova(parts, def, o);
        break;
    }

    this.active.push({
      t0: performance.now(),
      dur: built.dur,
      frame: built.frame,
      dispose: () => parts.dispose(),
    });
  }

  /** Faísca: projétil rápido com três pontos de rastro; ao chegar, um clarão curto. */
  private spark(p: Parts, def: SpellDef, o: Vector3, e: Vector3): Built {
    const flight = def.flightMs;
    const flashMs = 220;
    const head = p.sphere(0.16, p.glow(def.color));
    const trailMat = p.glow(def.color, 0.5);
    const trail = [1, 2, 3].map((i) => p.sphere(0.12 / i, trailMat));
    const flashMat = p.glow(def.color);
    const flash = p.sphere(0.1, flashMat);
    flash.position.copyFrom(e);
    flash.setEnabled(false);

    return {
      dur: flight + flashMs,
      frame: (ms) => {
        if (ms < flight) {
          const k = ms / flight;
          head.setEnabled(true);
          head.position.copyFrom(at(o, e, k));
          trail.forEach((t, i) => {
            t.setEnabled(true);
            t.position.copyFrom(at(o, e, k - 0.06 * (i + 1)));
          });
          return;
        }
        head.setEnabled(false);
        trail.forEach((t) => t.setEnabled(false));
        const f = (ms - flight) / flashMs;
        flash.setEnabled(true);
        flash.scaling.setAll(2 * (0.1 + 0.4 * out(f)));
        flashMat.alpha = 1 - clamp01(f);
      },
    };
  }

  /** Bola de Fogo: esfera com rastro de fumaça que explode no ponto, com onda de choque no chão. */
  private fireball(p: Parts, def: SpellDef, o: Vector3, e: Vector3): Built {
    const flight = def.flightMs;
    const explodeMs = 500;
    const headMat = p.glow(def.color);
    const head = p.sphere(0.35, headMat);
    const smokeMat = p.glow('#ffb36b', 0.5);
    const trail = [0.3, 0.25, 0.2, 0.15].map((r) => p.sphere(r, smokeMat));
    const coreMat = p.glow(def.color, 0.9);
    const core = p.sphere(1, coreMat);
    core.position.copyFrom(e);
    core.setEnabled(false);
    const ringMat = p.glow('#ffd9a0');
    const ring = p.ring(ringMat);
    ring.position.set(e.x, e.y - 0.45, e.z);
    ring.setEnabled(false);

    return {
      dur: flight + explodeMs,
      frame: (ms) => {
        if (ms < flight) {
          const k = ms / flight;
          head.setEnabled(true);
          head.position.copyFrom(at(o, e, k));
          trail.forEach((t, i) => {
            t.setEnabled(true);
            t.position.copyFrom(at(o, e, k - 0.06 * (i + 1)));
          });
          return;
        }
        head.setEnabled(false);
        trail.forEach((t) => t.setEnabled(false));
        const f = (ms - flight) / explodeMs;
        const grow = out(f);
        core.setEnabled(true);
        core.scaling.setAll(2 * def.radius * 0.8 * grow);
        coreMat.alpha = 0.9 * (1 - clamp01(f));
        ring.setEnabled(true);
        ring.scaling.set(def.radius * grow, 1, def.radius * grow);
        ringMat.alpha = 1 - clamp01(f);
      },
    };
  }

  /** Trovão: raio em zigue-zague que é refeito a cada poucos quadros (pisca), com clarão no alvo. */
  private lightning(p: Parts, def: SpellDef, o: Vector3, e: Vector3): Built {
    const dur = 330;
    const boltMat = p.glow(def.color);
    const flashMat = p.glow('#ffffff');
    const flash = p.sphere(0.3, flashMat);
    flash.position.copyFrom(e);
    flash.setEnabled(false);

    // Eixo do raio e dois eixos perpendiculares, para o zigue-zague sair em volta da linha de tiro.
    const axis = e.subtract(o);
    const len = Math.max(0.01, axis.length());
    axis.scaleInPlace(1 / len);
    const side = Vector3.Cross(axis, Vector3.Up());
    if (side.length() < 1e-3) side.copyFromFloats(1, 0, 0);
    side.normalize();
    const up = Vector3.Cross(side, axis).normalize();

    const SEGMENTS = 10;
    const JITTER = 0.6;
    const FLICKER_MS = 55;
    let tube: Mesh | null = null;
    let bucket = -1;

    const rebuild = () => {
      const path: Vector3[] = [];
      for (let i = 0; i <= SEGMENTS; i++) {
        const point = Vector3.Lerp(o, e, i / SEGMENTS);
        if (i > 0 && i < SEGMENTS) {
          point.addInPlace(side.scale((Math.random() - 0.5) * JITTER));
          point.addInPlace(up.scale((Math.random() - 0.5) * JITTER));
        }
        path.push(point);
      }
      if (tube) p.drop(tube);
      const name = p.nextName('bolt');
      tube = p.track(MeshBuilder.CreateTube(name, { path, radius: 0.06, tessellation: 6 }, p.scene));
      tube.material = boltMat;
    };

    return {
      dur,
      frame: (ms) => {
        const b = Math.floor(ms / FLICKER_MS);
        if (b !== bucket) {
          bucket = b;
          rebuild();
        }
        const fade = 1 - clamp01(ms / dur);
        boltMat.alpha = fade;
        flash.setEnabled(true);
        flash.scaling.setAll(2 * (0.3 + 0.5 * out(ms / dur)));
        flashMat.alpha = fade;
      },
    };
  }

  /** Nova Arcana: anel que se expande no chão e uma cúpula de luz que cresce em volta do conjurador. */
  private nova(p: Parts, def: SpellDef, o: Vector3): Built {
    const dur = 480;
    const ringMat = p.glow(def.color);
    const ring = p.ring(ringMat);
    ring.position.copyFrom(o);
    const domeMat = p.glow(def.color, 0.35);
    const dome = p.sphere(1, domeMat);
    dome.position.copyFrom(o);

    return {
      dur,
      frame: (ms) => {
        const f = clamp01(ms / dur);
        const r = def.radius * out(f);
        ring.scaling.set(r, 1, r);
        ringMat.alpha = 1 - f;
        dome.scaling.setAll(2 * def.radius * 0.5 * out(f));
        domeMat.alpha = 0.35 * (1 - f);
      },
    };
  }
}
