import { Vector3 } from '@babylonjs/core/Maths/math.vector';
import type { UniversalCamera } from '@babylonjs/core/Cameras/universalCamera';
import type { Scene } from '@babylonjs/core/scene';
import {
  AXE_WEAPON,
  THROW_GRAVITY,
  THROW_SPEED,
  eyeHeight,
  forwardVector,
  rayBodyHit,
  raySceneHit,
  type Body,
  type HitEvent,
  type HurtEvent,
  type LevelLayout,
  type SpellDef,
} from '@ambar/shared';
import { CombatFx } from './CombatFx.ts';
import { sound } from './Sound.ts';
import { skyState } from './Sky.ts';
import type { NetState } from '../net/Network.ts';
import { Crosshair, type CrosshairStyle } from '../ui/Crosshair.ts';
import type { ToolId } from '../ui/Toolbar.ts';

/** Até onde (m) a mira fica vermelha sobre um inimigo com a pedra na mão (a pedra cai bastante depois disso). */
const ROCK_TARGET_RANGE = 40;
/** Distâncias (m) das marcas de queda da pedra na mira. */
const DROP_MARKS = [10, 20, 30];
/** Altura (m, na escala 1) em que uma criatura atingida solta lascas. */
const CREATURE_CENTER = 0.7;
/** Até onde (m) procurar o que está sob a mira; nada no caminho, o tiro vai para esse ponto. */
const AIM_FAR = 60;

/** Mira de cada ferramenta da barra. */
const STYLE_OF: Record<ToolId, CrosshairStyle> = {
  rock: 'rock',
  axe: 'melee',
  pick: 'melee',
  hammer: 'free',
  select: 'free',
};

/** Quem fornece posições para a mira e os golpes dos outros. */
interface Sources {
  enemies: () => Body[];
  creatures: () => Body[];
}

/**
 * Retorno visual e sonoro do combate: arco dos golpes, impactos, lascas quando alguém perde vida, marca de acerto,
 * números de dano, dano recebido e a mira que reage ao movimento. Só lê o que o servidor manda; não decide nada.
 */
export class CombatFeedback {
  readonly fx: CombatFx;
  readonly crosshair = new Crosshair();
  private hp = new Map<string, number>();
  private creatureHp = new Map<string, number>();
  private lastPos: { x: number; z: number } | null = null;
  private speed = 0;
  private fwd = new Vector3();

  constructor(
    private scene: Scene,
    private camera: UniversalCamera,
    private level: LevelLayout,
    private sources: Sources,
    opts: { cave: () => number; splash?: (x: number, z: number, power: number) => void },
  ) {
    const light = () => {
      const open = 0.22 + 0.78 * skyState().daylight;
      return open + (0.45 - open) * opts.cave();
    };
    this.fx = new CombatFx(scene, level, light, opts.splash);
  }

  /**
   * O próprio jogador golpeou (corpo a corpo): o arco sai no instante do golpe da animação, sem esperar o servidor.
   * `side` = lado do golpe (ver CombatFx.swing).
   */
  localSwing(
    feet: { x: number; y: number; z: number },
    yaw: number,
    pitch: number,
    firstPerson: boolean,
    side?: number,
  ) {
    const view = firstPerson ? this.camera : undefined;
    this.fx.swing(feet.x, feet.y, feet.z, yaw, pitch, AXE_WEAPON.range, AXE_WEAPON.arcDeg, undefined, view, side);
    this.crosshair.fired(0.6);
  }

  /** Golpe de outro jogador (visto no estado do servidor). */
  remoteSwing(x: number, y: number, z: number, yaw: number, pitch: number, side?: number) {
    this.fx.swing(x, y, z, yaw, pitch, AXE_WEAPON.range, AXE_WEAPON.arcDeg, undefined, undefined, side);
  }

  /** O próprio jogador arremessou: a mira abre. */
  localThrow() {
    this.crosshair.fired(1);
  }

  /** O próprio jogador conjurou: pulso da mira na cor da magia. */
  localSpell(def: SpellDef) {
    this.crosshair.pulse(def.color);
  }

  /** Acerto confirmado pelo servidor. */
  onHit(e: HitEvent) {
    this.crosshair.hit(e);
    sound.sfx(e.kill ? 'killmarker' : 'hitmarker');
  }

  /** Dano vindo de outro jogador: seta para o lado dele. */
  onHurt(e: HurtEvent, maxHp: number) {
    this.crosshair.hurt(maxHp > 0 ? e.amount / maxHp : 0.1, e);
  }

  /**
   * Compara a vida de cada um com o último estado: quem perdeu vida solta lascas no corpo (todos veem); o próprio
   * jogador vê a borda vermelha e ouve o golpe.
   */
  onState(state: NetState, selfId: string) {
    const seen = new Set<string>();
    state.players.forEach((p, id) => {
      seen.add(id);
      const before = this.hp.get(id);
      this.hp.set(id, p.hp);
      if (before === undefined || p.hp >= before) return;
      if (id === selfId) {
        this.crosshair.hurt(p.maxHp > 0 ? (before - p.hp) / p.maxHp : 0.1);
        sound.sfx('hurt');
        return;
      }
      this.fx.bodyHit(p.x, p.y + 1.0, p.z, false, (before - p.hp) / 100);
    });
    for (const id of this.hp.keys()) if (!seen.has(id)) this.hp.delete(id);
    const self = state.players.get(selfId);
    if (self) this.crosshair.setHealth(self.alive && self.maxHp > 0 ? self.hp / self.maxHp : 0);

    state.creatures?.forEach((c, id) => {
      const before = this.creatureHp.get(id);
      this.creatureHp.set(id, c.hp);
      if (before === undefined || c.hp >= before) return;
      this.fx.bodyHit(c.x, c.y + CREATURE_CENTER * c.scale, c.z, true, (before - c.hp) / 100);
    });
  }

  /**
   * A cada quadro: abertura da mira pelo movimento, se há inimigo nela, números de dano e ouvido dos sons.
   * `feet` = pés do jogador (posição prevista).
   */
  update(
    dt: number,
    feet: { x: number; y: number; z: number },
    motion: { grounded: boolean; crouching: boolean },
    aim: { yaw: number; pitch: number },
    tool: ToolId,
    playing: boolean,
  ) {
    const { yaw, pitch } = aim;
    if (this.lastPos && dt > 0) {
      const v = Math.hypot(feet.x - this.lastPos.x, feet.z - this.lastPos.z) / dt;
      this.speed += (Math.min(12, v) - this.speed) * Math.min(1, dt * 10);
    }
    this.lastPos = { x: feet.x, z: feet.z };

    this.camera.getDirectionToRef(Vector3.Forward(), this.fwd);
    const style = STYLE_OF[tool];
    this.crosshair.setStyle(style);
    this.crosshair.setTarget(playing && style !== 'free' && this.enemyAimed(feet, style));

    const cam = this.camera.globalPosition;
    sound.setListener(cam.x, cam.y, cam.z, yaw);
    const engine = this.scene.getEngine();
    const canvas = engine.getRenderingCanvas();
    const w = canvas?.clientWidth ?? engine.getRenderWidth();
    const h = canvas?.clientHeight ?? engine.getRenderHeight();
    // A câmera já está na posição deste quadro; a matriz da cena ainda é a do quadro passado.
    const viewProj = this.camera.getViewMatrix(true).multiply(this.camera.getProjectionMatrix());
    const project = (x: number, y: number, z: number) => {
      const p = new Vector3(x, y, z);
      if (p.subtract(cam).dot(this.fwd) <= 0.1) return null;
      const c = Vector3.TransformCoordinates(p, viewProj);
      return { x: (c.x * 0.5 + 0.5) * w, y: (0.5 - c.y * 0.5) * h };
    };
    // Mesma conta do arremesso no servidor (handleThrow): sai 20 cm abaixo dos olhos, na direção da mira.
    const flat = Math.cos(pitch);
    const drops = DROP_MARKS.map((d) => {
      const t = d / Math.max(0.2, flat) / THROW_SPEED;
      const y = feet.y + eyeHeight(motion) - 0.2 - Math.sin(pitch) * THROW_SPEED * t - 0.5 * THROW_GRAVITY * t * t;
      const p = project(feet.x + Math.sin(yaw) * d, y, feet.z + Math.cos(yaw) * d);
      return p ? p.y - h / 2 : null;
    });
    this.crosshair.update(dt, {
      speed: this.speed,
      airborne: !motion.grounded,
      crouching: motion.crouching,
      project,
      camX: cam.x,
      camZ: cam.z,
      camYaw: yaw,
      drops,
    });
  }

  /**
   * Direção dos olhos do boneco até o que está sob a mira. O servidor atira dos olhos, mas em terceira pessoa a câmera
   * fica atrás e acima deles: com o mesmo ângulo da câmera o tiro passava ao lado do ponto mirado.
   */
  aimFromEyes(
    feet: { x: number; y: number; z: number },
    motion: { crouching: boolean },
    aim: { yaw: number; pitch: number },
  ): { yaw: number; pitch: number } {
    const cam = this.camera.globalPosition;
    const dir = forwardVector(aim.yaw, aim.pitch);
    const eye = { x: feet.x, y: feet.y + eyeHeight(motion), z: feet.z };
    // Começa na altura do boneco: o que está entre a câmera e ele não conta.
    const skip = Math.max(0, (eye.x - cam.x) * dir.x + (eye.y - cam.y) * dir.y + (eye.z - cam.z) * dir.z);
    const from = { x: cam.x + dir.x * skip, y: cam.y + dir.y * skip, z: cam.z + dir.z * skip };
    let dist = AIM_FAR;
    for (const b of [...this.sources.enemies(), ...this.sources.creatures()])
      dist = Math.min(dist, rayBodyHit(from, dir, b, dist) ?? dist);
    dist = raySceneHit(this.level, from, dir, dist) ?? dist;
    // Colado no boneco a correção viraria a mira de lado.
    if (dist < 1.5) return aim;
    const x = from.x + dir.x * dist - eye.x;
    const y = from.y + dir.y * dist - eye.y;
    const z = from.z + dir.z * dist - eye.z;
    return { yaw: Math.atan2(x, z), pitch: -Math.atan2(y, Math.hypot(x, z)) };
  }

  /** O raio do centro da tela passa por um inimigo ao alcance da ferramenta? */
  private enemyAimed(feet: { x: number; y: number; z: number }, style: CrosshairStyle): boolean {
    const origin = this.camera.globalPosition;
    const dir = this.fwd;
    const reach = style === 'melee' ? AXE_WEAPON.range + 0.4 : ROCK_TARGET_RANGE;
    return [...this.sources.enemies(), ...this.sources.creatures()].some(
      (b) =>
        Math.hypot(b.x - feet.x, b.z - feet.z) <= reach && rayBodyHit(origin, dir, b, ROCK_TARGET_RANGE + 12) !== null,
    );
  }
}
