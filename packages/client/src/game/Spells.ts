import { Constants } from '@babylonjs/core/Engines/constants';
import { Color3 } from '@babylonjs/core/Maths/math.color';
import { Vector3 } from '@babylonjs/core/Maths/math.vector';
import { Mesh } from '@babylonjs/core/Meshes/mesh';
import { MeshBuilder } from '@babylonjs/core/Meshes/meshBuilder';
import { StandardMaterial } from '@babylonjs/core/Materials/standardMaterial';
import type { Scene } from '@babylonjs/core/scene';
import { spellById, spellFlightMs, type SpellDef, type SpellFxEvent } from '@ambar/shared';
import type { CombatFx } from './CombatFx.ts';
import { sound } from './Sound.ts';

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

  /** Brilho que soma na tela (luz), em vez de cobrir o que está atrás. */
  light(hex: string, alpha = 0.95): StandardMaterial {
    const mat = this.glow(hex, Math.min(0.99, alpha));
    mat.alphaMode = Constants.ALPHA_ADD;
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

  /** Haste de 1 m ao longo de +Z, fina na cauda (a escala em z dá o comprimento). */
  beam(radius: number, mat: StandardMaterial): Mesh {
    const path = [0, 0.5, 0.9, 1].map((z) => new Vector3(0, 0, z));
    const radiusFunction = (i: number) => radius * [0.1, 0.6, 1, 0.2][i];
    const m = this.track(
      MeshBuilder.CreateTube(this.nextName('b'), { path, radiusFunction, tessellation: 6 }, this.scene),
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
 * mesmo tempo de voo que o servidor usa para aplicar a área (`spellFlightMs`).
 */
export class SpellEffects {
  private active: Effect[] = [];
  private seq = 0;

  constructor(
    private scene: Scene,
    /** Partículas e impacto no chão (opcional: as páginas de teste podem passar sem). */
    private fx?: CombatFx,
  ) {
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
    this.sounds(ev.spell, o, e);
    const flight = spellFlightMs(def, Vector3.Distance(o, e));
    if (flight > 0) setTimeout(() => this.arrive(ev.spell, def, o, e), flight);
    else this.arrive(ev.spell, def, o, e);
  }

  /** Clarão na mão e som do lançamento (no conjurador) e, no Trovão, o estrondo no alvo. */
  private sounds(spell: SpellFxEvent['spell'], o: Vector3, e: Vector3) {
    // Colado na câmera (primeira pessoa) o clarão da mão só embaçaria a tela.
    const eye = this.scene.activeCamera?.globalPosition;
    if (spell !== 'nova' && eye && Vector3.Distance(eye, o) > 1.5)
      this.fx?.flash(o.x, o.y, o.z, spellById(spell).color, 0.6);
    if (spell === 'spark') sound.sfx('zap', o);
    else if (spell === 'fireball') sound.sfx('fireLaunch', o);
    else if (spell === 'lightning') sound.sfx('thunder', e, 1.2);
    else if (spell === 'nova') sound.sfx('nova', o);
  }

  /** Partículas e som na chegada: faíscas, explosão com fumaça, poeira do chão ou respingo na água. */
  private arrive(spell: SpellFxEvent['spell'], def: SpellDef, o: Vector3, e: Vector3) {
    const fx = this.fx;
    if (!fx) return;
    const dir = e.subtract(o);
    if (dir.lengthSquared() > 1e-6) dir.normalize();
    switch (spell) {
      case 'spark':
        fx.flash(e.x, e.y, e.z, def.color, 0.9);
        fx.burst('spark', e.x, e.y, e.z, { count: 16, color1: '#ffffff', color2: def.color, spread: 1.1 });
        break;
      case 'lightning':
        fx.flash(e.x, e.y, e.z, '#fff6b0', 2);
        fx.burst('spark', e.x, e.y, e.z, { count: 28, color1: '#ffffff', color2: def.color, spread: 1.3, power: 1.3 });
        fx.impact(e.x, e.y - 0.4, e.z, 0.8, dir, true);
        break;
      case 'fireball': {
        const floor = fx.floorBelow(e.x, e.y, e.z);
        const grounded = e.y - floor < def.radius;
        fx.flash(e.x, e.y + 0.4, e.z, '#ffb060', 4);
        // Miolo de chamas grandes e uma coroa rente ao chão até perto do raio do dano.
        fx.burst('fire', e.x, e.y + 0.5, e.z, {
          count: 40,
          color1: '#ffb04a',
          color2: '#ff4a14',
          spread: 1.2,
          power: 1.8,
          size: 4,
          box: 1.2,
        });
        if (grounded)
          fx.burst('fire', e.x, floor + 0.3, e.z, {
            count: 36,
            color1: '#ff9a3c',
            color2: '#e8380c',
            ring: true,
            power: 2.6,
            size: 2.4,
            box: 1.2,
          });
        // A fumaça sobe quando as chamas baixam; junto com elas, as escondia.
        setTimeout(
          () =>
            fx.burst('smoke', e.x, e.y + 0.8, e.z, {
              count: 20,
              color1: '#6a5f59',
              color2: '#3d3634',
              spread: 0.8,
              power: 1.3,
              size: 1.6,
              box: 1.1,
            }),
          180,
        );
        fx.burst('spark', e.x, e.y, e.z, { count: 26, color1: '#fff1c4', color2: '#ff7a2e', spread: 1.4, power: 1.1 });
        if (grounded) fx.impact(e.x, floor + 0.05, e.z, 1.6, undefined, true);
        sound.sfx('explosion', e, 1.2);
        break;
      }
      case 'nova':
        fx.burst('dust', o.x, o.y + 0.1, o.z, {
          count: 34,
          color1: '#c9b8a6',
          color2: '#8c7d70',
          ring: true,
          power: 3.2,
          size: 0.7,
          box: 0.6,
        });
        fx.burst('spark', o.x, o.y + 0.4, o.z, {
          count: 22,
          color1: '#f1dcff',
          color2: def.color,
          ring: true,
          power: 1.1,
        });
        break;
    }
  }

  /** Faísca: agulha de luz rápida (miolo branco, halo na cor); o estalo da chegada são as partículas de `arrive`. */
  private spark(p: Parts, def: SpellDef, o: Vector3, e: Vector3): Built {
    const flight = def.flightMs;
    const fadeMs = 120;
    const LENGTH = 16; // m de rastro
    const axis = e.subtract(o);
    const dist = Math.max(0.01, axis.length());
    const coreMat = p.light('#ffffff');
    const haloMat = p.glow(def.color, 0.6);
    const beams = [
      { mesh: p.beam(0.045, coreMat), mat: coreMat, alpha: 0.95 },
      { mesh: p.beam(0.16, haloMat), mat: haloMat, alpha: 0.6 },
    ];
    for (const { mesh } of beams) mesh.lookAt(e);

    return {
      dur: flight + fadeMs,
      frame: (ms) => {
        // A ponta vai até o alvo; a cauda vem atrás e alcança a ponta depois da chegada.
        const head = Math.min(1, ms / flight) * dist;
        const tail = Math.max(0, Math.min(dist, (ms / flight) * dist - LENGTH));
        const fade = 1 - clamp01((ms - flight) / fadeMs);
        for (const b of beams) {
          b.mesh.position.copyFrom(at(o, e, tail / dist));
          b.mesh.lookAt(e);
          b.mesh.scaling.z = Math.max(0.01, head - tail);
          b.mat.alpha = b.alpha * fade;
        }
      },
    };
  }

  /** Bola de Fogo: miolo claro envolto em chamas (partículas) que estoura em luz, com onda de choque no chão. */
  private fireball(p: Parts, def: SpellDef, o: Vector3, e: Vector3): Built {
    const flight = Math.max(1, spellFlightMs(def, Vector3.Distance(o, e)));
    const explodeMs = 420;
    const head = p.sphere(0.2, p.light('#fff0c0'));
    const halo = p.sphere(0.34, p.light(def.color, 0.55));
    head.position.copyFrom(o);
    const releaseTrail = this.fx?.attachTrail(head, 'fire');
    if (releaseTrail) setTimeout(releaseTrail, flight);
    const coreMat = p.light('#ffd38a', 0.8);
    const core = p.sphere(1, coreMat);
    core.position.copyFrom(e);
    core.setEnabled(false);
    const ringMat = p.light('#ffb45e');
    const ring = p.ring(ringMat);
    // A onda de choque corre no chão; explosão no alto não tem.
    const floor = this.fx ? this.fx.floorBelow(e.x, e.y, e.z) : e.y - 0.5;
    const grounded = e.y - floor < def.radius;
    ring.position.set(e.x, floor + 0.15, e.z);
    ring.setEnabled(false);

    return {
      dur: flight + explodeMs,
      frame: (ms) => {
        if (ms < flight) {
          head.position.copyFrom(at(o, e, ms / flight));
          halo.position.copyFrom(head.position);
          halo.scaling.setAll(0.68 * (1 + 0.12 * Math.sin(ms * 0.06)));
          return;
        }
        head.setEnabled(false);
        halo.setEnabled(false);
        const f = (ms - flight) / explodeMs;
        // O clarão abre e some no primeiro terço; as chamas e a fumaça (partículas) fazem o resto.
        const flash = clamp01(f * 3);
        core.setEnabled(flash < 1);
        core.scaling.setAll(2 * def.radius * 0.5 * out(flash));
        coreMat.alpha = 0.8 * (1 - flash);
        ring.setEnabled(grounded);
        ring.scaling.set(def.radius * out(f), 1, def.radius * out(f));
        ringMat.alpha = 0.95 * (1 - clamp01(f));
      },
    };
  }

  /**
   * Trovão: raio em zigue-zague refeito a cada poucos quadros (pisca), com miolo branco, halo na cor e dois galhos.
   * Sai fininho da mão e engrossa com a distância: com a mesma grossura, em primeira pessoa ele cobria a tela.
   */
  private lightning(p: Parts, def: SpellDef, o: Vector3, e: Vector3): Built {
    const dur = 330;
    const boltMat = p.light('#ffffff');
    const haloMat = p.light(def.color, 0.4);

    // Eixo do raio e dois eixos perpendiculares, para o zigue-zague sair em volta da linha de tiro.
    const axis = e.subtract(o);
    const len = Math.max(0.01, axis.length());
    axis.scaleInPlace(1 / len);
    const side = Vector3.Cross(axis, Vector3.Up());
    if (side.length() < 1e-3) side.copyFromFloats(1, 0, 0);
    side.normalize();
    const up = Vector3.Cross(side, axis).normalize();

    const SEGMENTS = Math.max(8, Math.min(24, Math.round(len / 1.2)));
    const JITTER = 0.7;
    const FLICKER_MS = 55;
    const jitter = (amount: number) =>
      side.scale((Math.random() - 0.5) * amount).addInPlace(up.scale((Math.random() - 0.5) * amount));
    let tubes: Mesh[] = [];
    let bucket = -1;

    const tube = (path: Vector3[], thick: number, mat: StandardMaterial) => {
      const radiusFunction = (i: number) => thick * (0.12 + 0.88 * clamp01(Vector3.Distance(path[i], o) / 8));
      const m = p.track(MeshBuilder.CreateTube(p.nextName('bolt'), { path, radiusFunction, tessellation: 5 }, p.scene));
      m.material = mat;
      tubes.push(m);
    };

    const rebuild = () => {
      for (const m of tubes) p.drop(m);
      tubes = [];
      const path: Vector3[] = [];
      for (let i = 0; i <= SEGMENTS; i++) {
        const point = Vector3.Lerp(o, e, i / SEGMENTS);
        // Perto da mão o zigue-zague é pequeno, para o raio não varrer a câmera.
        if (i > 0 && i < SEGMENTS) point.addInPlace(jitter(JITTER * clamp01((len * i) / SEGMENTS / 5)));
        path.push(point);
      }
      tube(path, 0.045, boltMat);
      tube(path, 0.12, haloMat);
      for (let b = 0; b < 2; b++) {
        const from = path[Math.floor(SEGMENTS * (0.35 + Math.random() * 0.5))];
        const way = axis.scale(0.5).addInPlace(jitter(2)).normalize();
        const branch = [from.clone()];
        for (let i = 1; i <= 4; i++) branch.push(branch[i - 1].add(way.scale(0.4)).addInPlace(jitter(0.35)));
        tube(branch, 0.025, boltMat);
        tube(branch, 0.09, haloMat);
      }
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
        boltMat.alpha = 0.95 * fade;
        haloMat.alpha = 0.4 * fade;
      },
    };
  }

  /** Nova Arcana: anel que se expande no chão e uma cúpula de luz que cresce em volta do conjurador. */
  private nova(p: Parts, def: SpellDef, o: Vector3): Built {
    const dur = 480;
    // Cor cheia (não luz somada): sobre a grama clara a luz violeta virava branco.
    const ringMat = p.glow(def.color, 0.95);
    const ring = p.ring(ringMat);
    ring.position.copyFrom(o);
    ring.position.y += 0.25;
    // Segundo anel, atrasado, e a cúpula só como um véu de luz (mais forte, ela embaçava a tela de quem conjura).
    const innerMat = p.glow('#e3bdff', 0.6);
    const inner = p.ring(innerMat);
    inner.position.copyFrom(ring.position);
    const domeMat = p.light(def.color, 0.12);
    const dome = p.sphere(1, domeMat);
    dome.position.copyFrom(o);

    return {
      dur,
      frame: (ms) => {
        const f = clamp01(ms / dur);
        const r = def.radius * out(f);
        ring.scaling.set(r, 1, r);
        ringMat.alpha = 0.95 * (1 - f);
        const r2 = def.radius * 0.75 * out(f - 0.15);
        inner.scaling.set(Math.max(0.01, r2), 1, Math.max(0.01, r2));
        innerMat.alpha = 0.6 * (1 - f);
        dome.scaling.setAll(2 * def.radius * 0.5 * out(f));
        domeMat.alpha = 0.12 * (1 - f);
      },
    };
  }
}
