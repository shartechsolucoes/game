import '@babylonjs/loaders/glTF/2.0/glTFLoader';
import '@babylonjs/core/Meshes/instancedMesh';
import '@babylonjs/core/Animations/animatable';
import '@babylonjs/core/Animations/animationGroup';
import { ImportMeshAsync, LoadAssetContainerAsync } from '@babylonjs/core/Loading/sceneLoader';
import { Mesh } from '@babylonjs/core/Meshes/mesh';
import { TransformNode } from '@babylonjs/core/Meshes/transformNode';
import type { AnimationGroup } from '@babylonjs/core/Animations/animationGroup';
import type { AssetContainer, InstantiatedEntries } from '@babylonjs/core/assetContainer';
import type { PBRMaterial } from '@babylonjs/core/Materials/PBR/pbrMaterial';
import type { Scene } from '@babylonjs/core/scene';

/**
 * Ações do personagem. Modelos sem esqueleto são animados por código; modelos com esqueleto e
 * clipes `idle`/`walk`/`attack` (como o golem) tocam os clipes, e o código só cuida do resto.
 */
export type CharacterAction = 'idle' | 'walk' | 'attack' | 'chop' | 'mine' | 'trade';

/** Ações de uma vez só, tocadas por cima do andar/parado quando o modelo tem o clipe. */
export type OneShot = 'attack' | 'throw' | 'cast' | 'buff' | 'dash' | 'jump';

/** Modelo carregado uma vez; cada personagem é uma instância que compartilha malha e textura. */
export interface CharacterTemplate {
  meshes: Mesh[];
  /**
   * Só em modelos com esqueleto: o contêiner de onde cada personagem clona malha, esqueleto e clipes
   * (instâncias compartilhariam o esqueleto, e todo mundo andaria junto).
   */
  container?: AssetContainer;
  /** Altura real do modelo no arquivo (m), para escalar até a altura desejada. */
  modelHeight: number;
  /** Menor Y do modelo no arquivo: a base, que deve ficar no chão. */
  modelMinY: number;
  /** Centro horizontal do modelo no arquivo: o personagem gira em torno dele, não da origem do GLB. */
  modelCenterX: number;
  modelCenterZ: number;
}

/** Carrega um GLB de personagem. Devolve null se o arquivo não existir (o jogo usa um substituto simples). */
export async function loadCharacterTemplate(scene: Scene, url: string): Promise<CharacterTemplate | null> {
  try {
    let result = await ImportMeshAsync(url, scene);
    let container: AssetContainer | undefined;
    if (result.skeletons.length > 0 && result.animationGroups.length > 0) {
      // Modelo com esqueleto: descarta esta carga (ela já está na cena e tocando) e recarrega só como
      // contêiner, que fica fora da cena e serve de molde para clonar um esqueleto por personagem.
      result.animationGroups.forEach((g) => g.dispose());
      result.skeletons.forEach((s) => s.dispose());
      result.meshes.forEach((m) => m.dispose());
      result.transformNodes.forEach((n) => n.dispose());
      container = await LoadAssetContainerAsync(url, scene);
      container.animationGroups.forEach((g) => {
        g.stop();
        keepInPlace(g);
      });
      result = { ...result, meshes: container.meshes };
    }
    const meshes = result.meshes.filter((m): m is Mesh => m instanceof Mesh && m.getTotalVertices() > 0);
    if (meshes.length === 0) return null;
    if (!container) result.meshes[0].setEnabled(false);
    let minY = Infinity;
    let maxY = -Infinity;
    let minX = Infinity;
    let maxX = -Infinity;
    let minZ = Infinity;
    let maxZ = -Infinity;
    for (const m of meshes) {
      if (!container) {
        m.isVisible = false;
        m.setEnabled(true);
      }
      m.isPickable = false;
      if (m.material) (m.material as PBRMaterial).maxSimultaneousLights = 9;
      m.refreshBoundingInfo({});
      const b = m.getBoundingInfo().boundingBox;
      minY = Math.min(minY, b.minimum.y);
      maxY = Math.max(maxY, b.maximum.y);
      minX = Math.min(minX, b.minimumWorld.x);
      maxX = Math.max(maxX, b.maximumWorld.x);
      minZ = Math.min(minZ, b.minimumWorld.z);
      maxZ = Math.max(maxZ, b.maximumWorld.z);
    }
    return {
      meshes,
      container,
      modelHeight: maxY - minY,
      modelMinY: minY,
      modelCenterX: (minX + maxX) / 2,
      modelCenterZ: (minZ + maxZ) / 2,
    };
  } catch (err) {
    console.warn(`Modelo indisponível: ${url}`, err);
    return null;
  }
}

/**
 * Clipes do Mixamo podem deslocar o quadril para a frente (golpes, investidas). Quem move o personagem é a
 * física, então trava o deslocamento horizontal do osso raiz no valor do primeiro quadro (a altura continua).
 */
function keepInPlace(group: AnimationGroup) {
  // Nos pulos a física já sobe o corpo: o clipe só pode agachar (impulso e aterrissagem), nunca subir.
  const jump = /jump/i.test(group.name);
  for (const { target, animation } of group.targetedAnimations) {
    if (animation.targetProperty !== 'position' || !/hips/i.test((target as { name?: string }).name ?? '')) continue;
    const keys = animation.getKeys();
    const first = keys[0]?.value as { x: number; y: number; z: number } | undefined;
    if (!first || typeof first.x !== 'number') continue;
    const { x, y, z } = first;
    for (const key of keys) {
      const v = key.value as { x: number; y: number; z: number };
      v.x = x;
      v.z = z;
      if (jump) v.y = Math.min(v.y, y);
    }
  }
}

/** Duração (s) de um clipe, na velocidade 1 (os quadros são convertidos pela taxa do próprio clipe). */
function clipDuration(group: AnimationGroup | null): number {
  const fps = group?.targetedAnimations[0]?.animation.framePerSecond ?? 60;
  return group ? (group.to - group.from) / fps : 0;
}

const ATTACK_TIME = 0.38;

/**
 * Trecho de um clipe tocado como ação única: `from`/`to` em segundos do clipe (sem eles, o começo do clipe
 * até `SHOT_MAX_TIME`). Vários trechos da mesma ação se revezam (ex.: os dois golpes do combo).
 * Os tempos vêm do mago do Meshy/Mixamo (o instante em que a mão solta foi medido no próprio clipe).
 */
interface ShotSpec {
  clip: RegExp;
  from?: number;
  to?: number;
  speed: number;
}
const SHOT_SPECS: Record<OneShot, ShotSpec[]> = {
  attack: [
    { clip: /^double_combo_attack$/i, from: 0.35, to: 1.0, speed: 1.1 },
    { clip: /^double_combo_attack$/i, from: 1.0, to: 1.65, speed: 1.1 },
    // Arqueiro: da corda puxada até soltar a flecha (~4,0 s no clipe) e baixar o arco.
    { clip: /^archery_shot$/i, from: 2.6, to: 4.3, speed: 2.2 },
    { clip: /attack|shoot|fire/i, speed: 1.4 },
  ],
  throw: [{ clip: /pull_and_throw/i, from: 3.3, to: 4.8, speed: 1.7 }],
  cast: [{ clip: /charge_and_throw/i, from: 4.4, to: 6.1, speed: 1.4 }],
  buff: [{ clip: /hop_with_arms/i, from: 0.5, to: 1.9, speed: 1.15 }],
  dash: [{ clip: /head_down_charge/i, from: 0, to: 0.5, speed: 0.8 }],
  // A física decola na hora: pula o agachamento do começo e vai até a aterrissagem.
  jump: [{ clip: /^regular_jump$/i, from: 0.45, to: 1.45, speed: 1 }],
};
/** Sem `to`: quanto do clipe toca (s). */
const SHOT_MAX_TIME = 0.85;
/** Entrada e saída do peso de uma ação (s). */
const SHOT_FADE_IN = 0.08;
const SHOT_FADE_OUT = 0.22;

interface Shot {
  group: AnimationGroup;
  /** Quadros do trecho. */
  from: number;
  to: number;
  speed: number;
  /** Duração real (s), já com a velocidade. */
  time: number;
}
/** Com clipe de corrida: velocidades (m/s) em que andar e correr tocam na velocidade 1, e a faixa da troca. */
const WALK_CLIP_SPEED = 1.8;
const RUN_CLIP_SPEED = 5;
const RUN_BLEND_FROM = 2.4;
const RUN_BLEND_TO = 3.6;
/** Distância (m) de um ciclo completo de passos (esquerdo + direito): a fase anda com o chão, sem patinar. */
const STRIDE_LENGTH = 1.7;

/**
 * Instância de um personagem com animação procedural.
 * `root` fica nos pés; mova e gire `root`. A animação mexe só no nó interno (`pivot`).
 */
/** Quanto o corpo abaixa agachado (fração da altura). */
const CROUCH_SQUASH = 0.3;
/** Inclinação para a frente agachado (rad). */
const CROUCH_LEAN = 0.25;

export class Character {
  readonly root: TransformNode;
  private pivot: TransformNode;
  private base: number;
  private restY: number;
  private time = 0;
  private attackT = 0;
  private loop: 'chop' | 'mine' | 'trade' | null = null;
  private walkBlend = 0;
  private smoothSpeed = 0;
  private phase = 0;
  private entries: InstantiatedEntries | null = null;
  private clips: {
    idle: AnimationGroup | null;
    walk: AnimationGroup | null;
    run: AnimationGroup | null;
  } | null = null;
  /** Ações únicas disponíveis neste modelo (vazio sem esqueleto). */
  private shots: Partial<Record<OneShot, Shot[]>> = {};
  private shotTurn = 0;
  /** Ação tocando agora e há quanto tempo (s). */
  private active: { shot: Shot; t: number } | null = null;
  private airborne = false;
  /** Agachar: pedido (0 ou 1) e o valor suavizado que vai para o corpo. */
  private crouchTarget = 0;
  private crouch = 0;
  /** Duração (s) de um ciclo do clipe de andar, na velocidade 1. */
  private walkCycle = 0;

  /** `centered`: gira em torno do centro do corpo (jogadores); props mantêm a origem do GLB. */
  constructor(scene: Scene, template: CharacterTemplate, name: string, height: number, centered = false) {
    this.root = new TransformNode(`${name}-root`, scene);
    this.pivot = new TransformNode(`${name}-pivot`, scene);
    this.pivot.parent = this.root;
    this.base = height / template.modelHeight;
    // Sobe o modelo até a base tocar o chão (y = 0).
    this.restY = -template.modelMinY * this.base;
    this.pivot.position.y = this.restY;
    this.pivot.scaling.setAll(this.base);
    // Centraliza o modelo no eixo de giro (em unidades do arquivo; o pivot aplica a escala).
    const holder = new TransformNode(`${name}-centered`, scene);
    holder.parent = this.pivot;
    if (centered) holder.position.set(-template.modelCenterX, 0, -template.modelCenterZ);
    if (template.container) {
      // Esqueleto próprio: clona malha, ossos e clipes (doNotInstantiate = clone de verdade, não instância).
      const entries = template.container.instantiateModelsToScene((n) => `${name}-${n}`, false, {
        doNotInstantiate: true,
      });
      this.entries = entries;
      for (const node of entries.rootNodes) {
        node.parent = holder;
        node.getChildMeshes().forEach((m) => (m.isPickable = false));
      }
      // Os clones ganham o prefixo `${name}-`: compara só o nome original do clipe.
      const find = (re: RegExp) => entries.animationGroups.find((g) => re.test(g.name.slice(name.length + 1))) ?? null;
      // Prefere o andar comum ao andar agachado; corrida separada quando o modelo tem (senão o andar faz tudo).
      const walk = find(/^walk/i) ?? find(/walk|run/i);
      const run = find(/^run/i);
      this.clips = { idle: find(/idle|stand|breathe/i), walk, run: run === walk ? null : run };
      this.walkCycle = clipDuration(this.clips.walk);
      for (const [action, specs] of Object.entries(SHOT_SPECS) as [OneShot, ShotSpec[]][]) {
        for (const spec of specs) {
          const group = find(spec.clip);
          if (!group) continue;
          const list = (this.shots[action] ??= []);
          // Clipe genérico (ex.: "attack" de outro modelo) só entra se nenhum trecho específico achou o seu.
          if (spec.from === undefined && list.length > 0) continue;
          const fps = group.targetedAnimations[0]?.animation.framePerSecond ?? 60;
          const from = group.from + (spec.from ?? 0) * fps;
          const end = spec.to !== undefined ? group.from + spec.to * fps : from + SHOT_MAX_TIME * fps;
          const to = Math.min(group.to, end);
          list.push({ group, from, to, speed: spec.speed, time: (to - from) / fps / spec.speed });
        }
      }
      // Só os clipes do movimento ficam rodando; as ações começam quando são tocadas.
      for (const g of [this.clips.idle, this.clips.walk, this.clips.run]) {
        g?.start(true, 1);
        g?.setWeightForAllAnimatables(0);
      }
      this.clips.idle?.setWeightForAllAnimatables(1);
      return;
    }
    template.meshes.forEach((m, i) => {
      const inst = m.createInstance(`${name}-${i}`);
      inst.parent = holder;
      inst.isPickable = false;
    });
  }

  /** Mistura os clipes do esqueleto: parado, andando (no ritmo dos passos) e ataque por cima. */
  private updateClips(attack: number) {
    if (this.active?.shot.group.isPlaying) this.active.shot.group.setWeightForAllAnimatables(attack);
    const c = this.clips;
    if (!c) return;
    const moving = this.walkBlend * (1 - attack);
    const idle = (1 - this.walkBlend) * (1 - attack);
    // Com clipe de corrida: andar devagar, correr acima de RUN_BLEND_FROM, misturando na faixa.
    const runK = c.run
      ? Math.min(1, Math.max(0, (this.smoothSpeed - RUN_BLEND_FROM) / (RUN_BLEND_TO - RUN_BLEND_FROM)))
      : 0;
    c.idle?.setWeightForAllAnimatables(idle);
    c.walk?.setWeightForAllAnimatables(moving * (1 - runK));
    c.run?.setWeightForAllAnimatables(moving * runK);
    if (c.run) {
      const clamp = (v: number) => Math.min(1.6, Math.max(0.6, v));
      if (c.walk) c.walk.speedRatio = clamp(this.smoothSpeed / WALK_CLIP_SPEED);
      c.run.speedRatio = clamp(this.smoothSpeed / RUN_CLIP_SPEED);
    } else if (c.walk && this.walkCycle > 0) {
      // Um ciclo de passos a cada STRIDE_LENGTH metros: a perna acompanha o chão, sem patinar.
      c.walk.speedRatio = Math.max(0.3, (this.smoothSpeed / STRIDE_LENGTH) * this.walkCycle);
    }
  }

  /** Golpe rápido (ataque). */
  attack() {
    if (!this.play('attack')) this.attackT = ATTACK_TIME;
  }

  /** Toca uma ação única do esqueleto. Devolve false se o modelo não tem o clipe. */
  play(action: OneShot): boolean {
    const list = this.shots[action];
    if (!list || list.length === 0) return false;
    const shot = list[this.shotTurn++ % list.length];
    if (this.active && this.active.shot.group !== shot.group) this.active.shot.group.stop();
    // Recomeça do início do trecho, sem repetir: o peso já chegou a zero quando o trecho acaba.
    shot.group.stop();
    shot.group.start(false, shot.speed, shot.from, shot.to);
    shot.group.setWeightForAllAnimatables(0);
    this.active = { shot, t: 0 };
    return true;
  }

  /** Avisa que o personagem saiu do chão ou voltou a ele: decolar toca o pulo. */
  setAirborne(airborne: boolean) {
    if (airborne && !this.airborne) this.play('jump');
    this.airborne = airborne;
  }

  /** Agachado ou em pé: o corpo abaixa e inclina para a frente, com transição suave. */
  setCrouching(crouching: boolean) {
    this.crouchTarget = crouching ? 1 : 0;
  }

  /** Liga/desliga uma ação contínua (cortar árvore, minerar). */
  setLoop(action: 'chop' | 'mine' | 'trade' | null) {
    this.loop = action;
  }

  get currentLoop() {
    return this.loop;
  }

  /** Chamado todo quadro. `speed` em m/s (0 = parado). */
  update(dt: number, speed: number) {
    this.time += dt;
    const p = this.pivot;
    // A velocidade medida oscila quadro a quadro: suaviza antes de usar.
    this.smoothSpeed += (speed - this.smoothSpeed) * Math.min(1, dt * 12);
    const moving = this.smoothSpeed > 0.3 ? 1 : 0;
    this.walkBlend += (moving - this.walkBlend) * Math.min(1, dt * 9);
    const pace = Math.min(1, this.smoothSpeed / 6); // 0 devagar → 1 correndo
    this.phase += ((dt * this.smoothSpeed) / STRIDE_LENGTH) * Math.PI * 2;
    const step = Math.sin(this.phase);
    const impact = Math.pow(1 - Math.abs(step), 6); // pico no instante do pé tocar o chão

    // Parado: respira. Andando: passo marcado pelo chão, peso trocando de lado, giro de quadril
    // e inclinação para a frente proporcional à velocidade.
    // Com esqueleto, os clipes já fazem isso (inclusive as pernas): o código não balança o corpo todo.
    const sway = this.clips ? 0 : this.walkBlend;
    const breathe = 1 + Math.sin(this.time * 2.2) * 0.012 * (1 - sway);
    const bob = Math.abs(step) * (0.04 + 0.05 * pace) * sway;
    let rotX = (0.05 + 0.1 * pace) * sway;
    let rotZ = step * (0.09 - 0.03 * pace) * sway;
    const rotY = step * 0.1 * sway;
    let lift = bob;
    let squash = breathe - impact * 0.02 * sway;

    if (this.loop === 'trade') {
      // Mercador: balança devagar de um lado para o outro e acena com a cabeça, como quem anuncia as mercadorias.
      rotZ += Math.sin(this.time * 1.1) * 0.05;
      rotX += 0.03 + Math.max(0, Math.sin(this.time * 2.4)) * 0.07;
      lift += (Math.sin(this.time * 2.2) + 1) * 0.008;
    } else if (this.loop === 'chop') {
      // Machado: levanta e desce em diagonal, repetido.
      const c = (Math.sin(this.time * 7) + 1) / 2;
      rotX += -0.25 + c * 0.7;
      rotZ += (0.5 - c) * 0.5;
      lift += (1 - c) * 0.08;
    } else if (this.loop === 'mine') {
      // Picareta: inclina fundo e bate no chão com um pequeno impacto.
      const c = Math.pow((Math.sin(this.time * 6) + 1) / 2, 2);
      rotX += -0.15 + c * 0.6;
      squash *= 1 - c * 0.04;
      lift -= c * 0.04;
    }

    let attackWeight = 0;
    if (this.active) {
      // Entra rápido, segura a ação e sai suave para o andar/parado.
      const a = this.active;
      a.t += dt;
      const left = a.shot.time - a.t;
      attackWeight = Math.max(0, Math.min(1, a.t / SHOT_FADE_IN, left / SHOT_FADE_OUT));
      if (left <= 0) {
        a.shot.group.stop();
        this.active = null;
        attackWeight = 0;
      }
    } else if (this.attackT > 0) {
      this.attackT = Math.max(0, this.attackT - dt);
      const k = 1 - this.attackT / ATTACK_TIME; // 0 → 1
      const swing = Math.sin(k * Math.PI); // sobe e volta
      rotX += swing * 0.55;
      lift += swing * 0.12;
      squash *= 1 + swing * 0.06;
    }
    this.updateClips(attackWeight);

    // Agachado: sem clipe próprio nos modelos, o corpo abaixa (achata a partir dos pés) e inclina para a frente.
    this.crouch += (this.crouchTarget - this.crouch) * Math.min(1, dt * 12);
    const crouchScale = 1 - CROUCH_SQUASH * this.crouch;
    squash *= crouchScale;
    rotX += CROUCH_LEAN * this.crouch;

    p.rotation.x = rotX;
    p.rotation.y = rotY;
    p.rotation.z = rotZ;
    p.position.y = this.restY * crouchScale + lift; // os pés continuam no chão ao achatar
    p.scaling.set(this.base, this.base * squash, this.base);
  }

  dispose() {
    this.entries?.dispose();
    this.root.dispose(false, false);
  }
}
