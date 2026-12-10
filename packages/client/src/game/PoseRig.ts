import type { Skeleton } from '@babylonjs/core/Bones/skeleton';
import type { TransformNode } from '@babylonjs/core/Meshes/transformNode';
import { Matrix, Quaternion, Vector3 } from '@babylonjs/core/Maths/math.vector';
import { MOTIONS, POSE_FIELDS, restPose, samplePose, type MotionName, type Pose } from './AttackPoses.ts';

/**
 * Golpes do personagem por cima dos clipes do esqueleto (parado, andar, correr). As poses de AttackPoses.ts viram
 * rotação de osso aqui: giro do tronco distribuído pela coluna, braços e pernas por cinemática inversa, com os pés
 * plantados. Assim o mesmo golpe serve para todo modelo com ossos do Mixamo (Meshy), e as pernas continuam correndo
 * enquanto o tronco golpeia.
 *
 * Contas no espaço do arquivo glTF: personagem de frente para +Z, o lado direito dele é -X, Y para cima.
 */

type V3 = [number, number, number];
type Q = [number, number, number, number];

const RAD = Math.PI / 180;
const add = (a: V3, b: V3): V3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const mul = (a: V3, k: number): V3 => [a[0] * k, a[1] * k, a[2] * k];
const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const len = (a: V3) => Math.hypot(a[0], a[1], a[2]);
const norm = (a: V3): V3 => mul(a, 1 / Math.max(1e-6, len(a)));
/** Parte de `a` perpendicular a `n` (unitário), já unitária. */
const orth = (a: V3, n: V3): V3 => norm(sub(a, mul(n, dot(a, n))));
const lerp = (a: number, b: number, k: number) => a + (b - a) * k;
const smooth = (k: number) => k * k * (3 - 2 * k);

const qmul = (a: Q, b: Q): Q => [
  a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1],
  a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0],
  a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3],
  a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2],
];
const qinv = (q: Q): Q => [-q[0], -q[1], -q[2], q[3]];
const qrot = (q: Q, v: V3): V3 => {
  const u: V3 = [q[0], q[1], q[2]];
  const t = mul(cross(u, v), 2);
  return add(add(v, mul(t, q[3])), cross(u, t));
};
const qaxis = (axis: V3, angle: number): Q => {
  const s = Math.sin(angle / 2);
  return [axis[0] * s, axis[1] * s, axis[2] * s, Math.cos(angle / 2)];
};
const qnorm = (q: Q): Q => {
  const l = Math.hypot(q[0], q[1], q[2], q[3]) || 1;
  return [q[0] / l, q[1] / l, q[2] / l, q[3] / l];
};
/** Mistura pelo caminho mais curto (normalizada: basta para os ângulos daqui). */
const qmix = (a: Q, b: Q, k: number): Q => {
  const s = a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3] < 0 ? -1 : 1;
  return qnorm([lerp(a[0], b[0] * s, k), lerp(a[1], b[1] * s, k), lerp(a[2], b[2] * s, k), lerp(a[3], b[3] * s, k)]);
};
/** Menor rotação que leva a direção `a` à direção `b` (unitárias). */
const qfromTo = (a: V3, b: V3): Q => {
  const c = cross(a, b);
  const w = 1 + dot(a, b);
  if (w < 1e-5) return qaxis(orth(Math.abs(a[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0], a), Math.PI);
  return qnorm([c[0], c[1], c[2], w]);
};
/** Rotação que leva os eixos Y e Z a `y` e `z` (unitários e perpendiculares). */
const qbasis = (y: V3, z: V3): Q => {
  const first = qfromTo([0, 1, 0], y);
  const zNow = qrot(first, [0, 0, 1]);
  return qmul(qaxis(y, Math.atan2(dot(cross(zNow, z), y), dot(zNow, z))), first);
};
/** Quanto a rotação `q` gira em volta do eixo `axis` (rad, -π a π). */
const twistOf = (q: Q, axis: V3) => {
  const a = 2 * Math.atan2(q[0] * axis[0] + q[1] * axis[1] + q[2] * axis[2], q[3]);
  return a > Math.PI ? a - Math.PI * 2 : a < -Math.PI ? a + Math.PI * 2 : a;
};
const dirOf = (az: number, el: number): V3 => [
  -Math.sin(az * RAD) * Math.cos(el * RAD),
  Math.sin(el * RAD),
  Math.cos(az * RAD) * Math.cos(el * RAD),
];
/** Giro do corpo: `yaw` à direita, `pitch` para a frente, `roll` para a direita (graus). */
const qbody = (yaw: number, pitch: number, roll: number): Q =>
  qmul(qmul(qaxis([0, 1, 0], -yaw * RAD), qaxis([1, 0, 0], pitch * RAD)), qaxis([0, 0, 1], roll * RAD));

/** Dois ossos de comprimento `a` e `c` de `root` até `target`, dobrando para o lado de `pole`. */
function solveTwoBone(root: V3, target: V3, a: number, c: number, pole: V3): { mid: V3; end: V3 } {
  const to = sub(target, root);
  const d = Math.min(a + c - 1e-4, Math.max(Math.abs(a - c) + 1e-3, len(to)));
  const n = norm(to);
  const x = (a * a - c * c + d * d) / (2 * d);
  const h = Math.sqrt(Math.max(0, a * a - x * x));
  return { mid: add(root, add(mul(n, x), mul(orth(pole, n), h))), end: add(root, mul(n, d)) };
}

interface RigBone {
  node: TransformNode;
  /** Rotação e posição no esqueleto em repouso (braços abertos, de frente). */
  bind: Q;
  bindPos: V3;
}

type Side = 'Right' | 'Left';
const SPINE = ['Spine', 'Spine1', 'Spine2'] as const;
const SIDES: Side[] = ['Right', 'Left'];

/** Esqueleto do Mixamo pronto para receber as poses. */
export class PoseRig {
  private bones = new Map<string, RigBone>();
  /** Nós fixos acima do quadril (a armadura), de fora para dentro. */
  private above: TransformNode[] = [];
  private armLen = {} as Record<Side, [number, number]>;

  /** Monta o esqueleto; null se faltar algum osso (modelo sem esqueleto do Mixamo). */
  static from(skeleton: Skeleton | undefined): PoseRig | null {
    if (!skeleton) return null;
    const rig = new PoseRig();
    for (const bone of skeleton.bones) {
      const name = /mixamorig:?(\w+)$/.exec(bone.name)?.[1];
      const node = bone.getTransformNode();
      if (!name || !node) continue;
      const q = new Quaternion();
      const p = new Vector3();
      Matrix.Invert(bone.getAbsoluteInverseBindMatrix()).decompose(undefined, q, p);
      node.rotationQuaternion ??= Quaternion.FromEulerVector(node.rotation);
      rig.bones.set(name, { node, bind: [q.x, q.y, q.z, q.w], bindPos: [p.x, p.y, p.z] });
    }
    const need = ['Hips', ...SPINE, 'Neck', 'Head'];
    for (const s of SIDES) {
      for (const b of ['Shoulder', 'Arm', 'ForeArm', 'Hand', 'UpLeg', 'Leg', 'Foot']) need.push(`${s}${b}`);
    }
    if (need.some((n) => !rig.bones.has(n))) return null;
    let n = rig.bones.get('Hips')!.node.parent as TransformNode | null;
    while (n && !/__root__$/.test(n.name)) {
      rig.above.unshift(n);
      n = n.parent as TransformNode | null;
    }
    const dist = (a: string, b: string) => len(sub(rig.bones.get(a)!.bindPos, rig.bones.get(b)!.bindPos));
    for (const s of SIDES) rig.armLen[s] = [dist(`${s}Arm`, `${s}ForeArm`), dist(`${s}ForeArm`, `${s}Hand`)];
    return rig;
  }

  /** Nó da mão (para prender a arma) e o comprimento dela, do punho à ponta dos dedos. */
  hand(side: Side): { node: TransformNode; length: number } {
    const hand = this.bones.get(`${side}Hand`)!;
    const tip = this.bones.get(`${side}HandMiddle4`);
    return { node: hand.node, length: tip ? len(sub(tip.bindPos, hand.bindPos)) : 0.18 };
  }

  private local(name: string): Q {
    const q = this.bones.get(name)!.node.rotationQuaternion!;
    return [q.x, q.y, q.z, q.w];
  }

  private pos(name: string): V3 {
    const p = this.bones.get(name)!.node.position;
    return [p.x, p.y, p.z];
  }

  private set(name: string, q: Q) {
    this.bones.get(name)!.node.rotationQuaternion!.set(q[0], q[1], q[2], q[3]);
  }

  /**
   * Põe a pose por cima do que os clipes deixaram neste quadro, com peso `w`. `pitch` = mira (rad, positivo para
   * baixo). `plant` = 1 parado (o golpe dá um passo), 0 andando ou no ar.
   */
  apply(p: Pose, w: number, pitch: number, plant: number) {
    if (w <= 0.001) return;
    const bind = (n: string) => this.bones.get(n)!.bind;
    let q0: Q = [0, 0, 0, 1];
    let p0: V3 = [0, 0, 0];
    for (const n of this.above) {
      const r = n.rotationQuaternion;
      p0 = add(p0, qrot(q0, [n.position.x, n.position.y, n.position.z]));
      if (r) q0 = qmul(q0, [r.x, r.y, r.z, r.w]);
    }
    const aim = qaxis([1, 0, 0], pitch * 0.85);
    const aimDeg = pitch / RAD;

    // Pernas como os clipes deixaram: o quadril se mexe e os pés ficam.
    const hipQ0 = qmul(q0, this.local('Hips'));
    const hipP0 = add(p0, qrot(q0, this.pos('Hips')));
    const legs = SIDES.map((s) => {
      const hip = add(hipP0, qrot(hipQ0, this.pos(`${s}UpLeg`)));
      const q1 = qmul(hipQ0, this.local(`${s}UpLeg`));
      const knee = add(hip, qrot(q1, this.pos(`${s}Leg`)));
      const q2 = qmul(q1, this.local(`${s}Leg`));
      const foot = add(knee, qrot(q2, this.pos(`${s}Foot`)));
      return { s, q1, q2, q3: qmul(q2, this.local(`${s}Foot`)), hip, knee, foot };
    });
    const leg = len(this.pos('RightLeg')) + len(this.pos('RightFoot'));

    // Quadril: soma giro e deslocamento ao do clipe (correndo, o corpo desloca menos).
    const hipQ = qmul(qbody(p.hipYaw * w, (p.hipPitch + p.chestPitch * 0.25) * w, 0), hipQ0);
    const hipP = add(hipP0, mul([-p.hipX, p.hipY, p.hipZ], leg * w * (0.35 + 0.65 * plant)));
    this.set('Hips', qmul(qinv(q0), hipQ));
    const hl = qrot(qinv(q0), sub(hipP, p0));
    this.bones.get('Hips')!.node.position.set(hl[0], hl[1], hl[2]);

    for (const l of legs) {
      const step = (l.s === 'Left' ? p.lFoot : p.rFoot) * leg * w * plant;
      // Na ida e na volta do passo o pé sai do chão.
      const lift = Math.sin(Math.min(1, Math.abs(step) / (0.3 * leg)) * Math.PI) * 0.06 * leg;
      const root = add(hipP, qrot(hipQ, this.pos(`${l.s}UpLeg`)));
      const bend = add(sub(l.knee, mul(add(l.hip, l.foot), 0.5)), [0, 0, 0.03]);
      const { mid, end } = solveTwoBone(
        root,
        add(l.foot, [0, lift, step]),
        len(this.pos(`${l.s}Leg`)),
        len(this.pos(`${l.s}Foot`)),
        bend,
      );
      const q1 = qmul(qfromTo(norm(sub(l.knee, l.hip)), norm(sub(mid, root))), l.q1);
      const q2 = qmul(qfromTo(norm(sub(l.foot, l.knee)), norm(sub(end, mid))), l.q2);
      this.set(`${l.s}UpLeg`, qmul(qinv(hipQ), q1));
      this.set(`${l.s}Leg`, qmul(qinv(q1), q2));
      this.set(`${l.s}Foot`, qmul(qinv(q2), l.q3));
    }

    // Coluna: do quadril até o giro do peito, um terço por osso.
    const chest = qbody(p.chestYaw, p.chestPitch + aimDeg * 0.35, p.chestRoll);
    const hipBody = qmul(hipQ, qinv(bind('Hips')));
    let chestQ = hipQ;
    let chestP = hipP;
    SPINE.forEach((name, i) => {
      const want = qmul(qmix(hipBody, chest, (i + 1) / 3), bind(name));
      const q = qmix(this.local(name), qmul(qinv(chestQ), want), w);
      chestP = add(chestP, qrot(chestQ, this.pos(name)));
      this.set(name, q);
      chestQ = qmul(chestQ, q);
    });

    // Pescoço e cabeça: olham para a mira, não acompanham o giro do tronco.
    const look = qbody(p.headYaw, p.headPitch + aimDeg * 0.6, 0);
    const neck = qmix(this.local('Neck'), qmul(qinv(chestQ), qmul(qmix(chest, look, 0.5), bind('Neck'))), w);
    this.set('Neck', neck);
    this.set('Head', qmix(this.local('Head'), qmul(qinv(qmul(chestQ, neck)), qmul(look, bind('Head'))), w));

    for (const s of SIDES) this.arm(s, p, w, aim, chest, chestQ, chestP);
  }

  private arm(s: Side, p: Pose, w: number, aim: Q, chest: Q, chestQ: Q, chestP: V3) {
    const bone = (n: string) => this.bones.get(`${s}${n}`)!;
    const right = s === 'Right';
    const dir = qrot(aim, right ? dirOf(p.rAz, p.rEl) : dirOf(p.lAz, p.lEl));
    const elbow = (right ? p.rElbow : p.lElbow) * RAD;
    const wrist = (right ? p.rWrist : p.lWrist) * RAD;
    const [a, c] = this.armLen[s];

    // Ombro (clavícula): acompanha o peito e cede um pouco para o lado do braço.
    const collar = norm(sub(bone('Arm').bindPos, bone('Shoulder').bindPos));
    const give = norm(add(collar, mul(qrot(qinv(chest), dir), 0.35)));
    const collarG = qmul(chest, qmul(qfromTo(collar, give), bone('Shoulder').bind));
    const collarL = qmix(this.local(`${s}Shoulder`), qmul(qinv(chestQ), collarG), w);
    this.set(`${s}Shoulder`, collarL);
    const collarQ = qmul(chestQ, collarL);
    const root = add(add(chestP, qrot(chestQ, this.pos(`${s}Shoulder`))), qrot(collarQ, this.pos(`${s}Arm`)));

    // Braço: mão no alvo, cotovelo girado em volta da linha ombro-mão.
    const reach = Math.min(0.995, right ? p.rReach : p.lReach);
    const outward = qrot(chest, right ? [-1, 0, 0] : [1, 0, 0]);
    const down = orth(Math.abs(dir[1]) > 0.97 ? [0, 0, -1] : [0, -1, 0], dir);
    const side = cross(down, dir);
    const pole = add(mul(down, Math.cos(elbow)), mul(side, Math.sin(elbow) * (dot(side, outward) < 0 ? -1 : 1)));
    const { mid, end } = solveTwoBone(root, add(root, mul(dir, (a + c) * reach)), a, c, pole);
    const u = norm(sub(mid, root));
    const f = norm(sub(end, mid));
    // Dobradiça do cotovelo: em repouso é o eixo que leva o antebraço para a frente; aqui, o do plano do braço.
    const hinge = orth(cross(u, f), u);
    const bindU = norm(sub(bone('ForeArm').bindPos, bone('Arm').bindPos));
    const bindF = norm(sub(bone('Hand').bindPos, bone('ForeArm').bindPos));
    const bindHinge = cross(bindU, [0, 0, 1]);
    const frame = (y: V3, z: V3) => qbasis(y, orth(z, y));
    const armQ = qmul(qmul(frame(u, hinge), qinv(frame(bindU, bindHinge))), bone('Arm').bind);
    let foreQ = qmul(qmul(frame(f, hinge), qinv(frame(bindF, bindHinge))), bone('ForeArm').bind);

    // Mão: solta segue o antebraço (com o punho dobrado); com arma, o cabo manda.
    const handRel = qmul(qinv(bone('ForeArm').bind), bone('Hand').bind);
    const palm = (right ? -p.rPalm : p.lPalm) * RAD;
    let handQ = qmul(qaxis(hinge, wrist), qmul(qaxis(f, palm), qmul(foreQ, handRel)));
    foreQ = qmul(qaxis(f, palm * 0.6), foreQ);
    if (right && p.grip > 0.01) {
      const shaft = qrot(aim, dirOf(p.wAz, p.wEl));
      const edge = cross(norm([p.nX, p.nY, p.nZ]), shaft);
      const knuckles = orth(add(mul(f, 0.55), edge), shaft);
      handQ = qmix(handQ, qbasis(knuckles, shaft), p.grip);
      // O antebraço leva parte da torção do punho, senão a malha torce feito papel de bala.
      const bent = qmul(handQ, qinv(qmul(foreQ, handRel)));
      foreQ = qmul(qaxis(f, twistOf(bent, f) * 0.6), foreQ);
    }
    const put = (name: string, parent: Q, q: Q) => this.set(name, qmix(this.local(name), qmul(qinv(parent), q), w));
    put(`${s}Arm`, collarQ, armQ);
    put(`${s}ForeArm`, armQ, foreQ);
    put(`${s}Hand`, foreQ, handQ);
  }
}

/** Entrada do peso (s): tira o corpo do andar ou parado sem pulo. */
const WEIGHT_IN = 0.06;
/** Emenda entre dois golpes (s): sai da pose em que o anterior estava. */
const CHAIN_BLEND = 0.08;
/** Quanto do começo o golpe emendado pula (s): a pose do anterior já serve de antecipação. */
const CHAIN_SKIP = 0.05;

/** Toca os golpes num esqueleto: um de cada vez, emendando da pose em que o anterior estava. */
export class MotionPlayer {
  private name: MotionName | null = null;
  private t = 0;
  private w = 0;
  private from: Pose | null = null;
  private pose = restPose();
  private onHit: (() => void)[] = [];
  private queued: { name: MotionName; onHit: (() => void)[] } | null = null;

  constructor(readonly rig: PoseRig) {}

  /** Ação tocando agora. */
  get playing(): MotionName | null {
    return this.name;
  }

  /** O corpo está no golpe (não na volta para o andar). */
  get striking(): boolean {
    return this.name !== null && this.t < MOTIONS[this.name].release;
  }

  /** Larga a ação no meio, sem golpe (morreu). */
  cancel() {
    this.name = null;
    this.queued = null;
    this.onHit = [];
    this.w = 0;
  }

  /** O golpe atual ainda não atravessou (a pedra ainda está na mão). */
  get winding(): boolean {
    return this.name !== null && this.t < MOTIONS[this.name].hit;
  }

  /**
   * Começa a ação e chama `onHit` no instante do golpe. Se o golpe atual ainda não atravessou, o novo espera a hora de
   * emendar. `skip` = quanto do começo pular (s): nos outros jogadores o aviso chega quando o golpe já saiu.
   */
  play(name: MotionName, onHit?: () => void, skip = 0) {
    const hits = onHit ? [onHit] : [];
    if (this.name && this.t < MOTIONS[this.name].chain) {
      this.queued = { name, onHit: [...(this.queued?.onHit ?? []), ...hits] };
      return;
    }
    this.start(name, hits, skip);
  }

  private start(name: MotionName, onHit: (() => void)[], skip: number) {
    this.from = this.name ? { ...this.pose } : null;
    this.name = name;
    this.t = skip;
    this.onHit = onHit;
    this.queued = null;
  }

  update(dt: number) {
    if (!this.name) return;
    this.t += dt;
    if (this.t >= MOTIONS[this.name].hit && this.onHit.length > 0) {
      const hits = this.onHit;
      this.onHit = [];
      hits.forEach((h) => h());
    }
    if (this.queued && this.t >= MOTIONS[this.name].chain) {
      this.start(this.queued.name, this.queued.onHit, CHAIN_SKIP);
    }
    const m = MOTIONS[this.name];
    if (this.t >= m.end) {
      this.name = null;
      this.w = 0;
      return;
    }
    samplePose(this.name, this.t, this.pose);
    if (this.from) {
      const k = smooth(Math.min(1, this.t / CHAIN_BLEND));
      for (const f of POSE_FIELDS) this.pose[f] = lerp(this.from[f], this.pose[f], k);
      if (k >= 1) this.from = null;
    }
    this.w = Math.min(1, this.w + dt / WEIGHT_IN, smooth(Math.min(1, (m.end - this.t) / (m.end - m.release))));
  }

  /** Depois das animações do quadro: escreve a pose nos ossos. */
  apply(pitch: number, plant: number) {
    if (this.name) this.rig.apply(this.pose, this.w, pitch, plant);
  }
}
