import { Color3 } from '@babylonjs/core/Maths/math.color';
import { DynamicTexture } from '@babylonjs/core/Materials/Textures/dynamicTexture';
import { Mesh } from '@babylonjs/core/Meshes/mesh';
import { MeshBuilder } from '@babylonjs/core/Meshes/meshBuilder';
import { PBRMaterial } from '@babylonjs/core/Materials/PBR/pbrMaterial';
import { StandardMaterial } from '@babylonjs/core/Materials/standardMaterial';
import { type Scene } from '@babylonjs/core/scene';
import { INTERPOLATION_DELAY_MS, PLAYER_HEIGHT, PLAYER_HIT_RADIUS, PLAYER_RADIUS, type Body } from '@ambar/shared';
import { Character, type CharacterTemplate, type OneShot } from './CharacterModel.ts';
import { ActionWatcher } from './CharacterActions.ts';
import type { NetState } from '../net/Network.ts';

interface Snapshot {
  t: number;
  x: number;
  y: number;
  z: number;
  yaw: number;
}

interface Remote {
  body: Mesh;
  /** Redesenha o nome (verde para aliados). */
  paintName: (ally: boolean) => void;
  ally: boolean;
  character: Character | null;
  playerClass: string;
  /** Golpes, habilidades e pulos vistos no estado do servidor. */
  actions: ActionWatcher;
  lastX: number;
  lastZ: number;
  snapshots: Snapshot[];
}

/** Desenha os outros jogadores, interpolando ~100 ms no passado para o movimento ficar suave. */
export class RemotePlayers {
  private remotes = new Map<string, Remote>();
  /** Golpe de outro jogador (pés, yaw, pitch e lado), no instante em que acerta: o arco é desenhado por fora. */
  onSwing?: (x: number, y: number, z: number, yaw: number, pitch: number, side: number) => void;

  constructor(
    private scene: Scene,
    /** Modelo de cada classe (`playerClass` do estado); null = cápsula. */
    private templateFor: (playerClass: string) => CharacterTemplate | null = () => null,
    /** Mundo de um jogador: os lados são quem mora e o invasor, não as equipes. */
    private inWorld = false,
  ) {}

  /** Chamado a cada atualização de estado do servidor. */
  onState(state: NetState, selfId: string) {
    const now = performance.now();
    const self = state.players.get(selfId);
    const seen = new Set<string>();
    state.players.forEach((p, id) => {
      if (id === selfId) return;
      seen.add(id);
      let r = this.remotes.get(id);
      if (!r) {
        const { body, paintName } = this.createBody(id, p.name);
        r = {
          body,
          paintName,
          ally: false,
          character: this.attachModel(id, body, p.playerClass),
          playerClass: p.playerClass,
          actions: new ActionWatcher(),
          lastX: p.x,
          lastZ: p.z,
          snapshots: [],
        };
        this.remotes.set(id, r);
      }
      const ally = !!self && isAllyOf(self, p, this.inWorld);
      if (ally !== r.ally) {
        r.ally = ally;
        r.paintName(ally);
      }
      r.body.setEnabled(p.alive);
      if (!p.alive) return; // jogador morto: mantém a última posição visível, sem atualizar
      const { character } = r;
      r.actions.check(p, () => {
        const swing = (side: number) => this.onSwing?.(p.x, p.y, p.z, p.yaw, p.pitch, side);
        if (character) character.playRemote('attack', swing);
        else swing(1);
      });
      character?.setAim(p.pitch);
      r.character?.setAirborne(!p.grounded && p.vy > 0);
      r.character?.setCrouching(p.crouching);
      const last = r.snapshots.at(-1);
      if (!last || last.x !== p.x || last.y !== p.y || last.z !== p.z || last.yaw !== p.yaw || now - last.t > 200) {
        r.snapshots.push({ t: now, x: p.x, y: p.y, z: p.z, yaw: p.yaw });
        if (r.snapshots.length > 30) r.snapshots.shift();
      }
    });
    for (const [id, r] of this.remotes) {
      if (!seen.has(id)) {
        // O mago é cópia do modelo com os materiais divididos com todos os outros (inclusive o seu próprio boneco):
        // sai primeiro, sem levar materiais e texturas. Antes saía junto com a cápsula, que apaga materiais e
        // texturas de tudo que está pendurado nela, e o seu boneco ficava branco quando outro jogador saía.
        r.character?.dispose();
        r.body.dispose(false, true);
        this.remotes.delete(id);
      }
    }
  }

  /** Posições dos outros jogadores vivos (para a grama se curvar). */
  positions() {
    return [...this.remotes.values()].filter((r) => r.body.isEnabled()).map((r) => r.body.position);
  }

  /** Centros do corpo dos outros jogadores vivos que não são da sua equipe (para a mira saber se há inimigo nela). */
  enemies(): Body[] {
    return [...this.remotes.values()]
      .filter((r) => r.body.isEnabled() && !r.ally)
      .map(({ body: { position: p } }) => ({
        x: p.x,
        y: p.y - PLAYER_HEIGHT / 2,
        z: p.z,
        radius: PLAYER_HIT_RADIUS,
        height: PLAYER_HEIGHT,
      }));
  }

  /** Os outros jogadores vivos com a classe (o tamanho da pegada depende do modelo). */
  walkers() {
    return [...this.remotes.values()]
      .filter((r) => r.body.isEnabled())
      .map((r) => ({ pos: r.body.position, playerClass: r.playerClass }));
  }

  /** Chamado a cada quadro. */
  update() {
    const renderTime = performance.now() - INTERPOLATION_DELAY_MS;
    for (const r of this.remotes.values()) {
      const s = r.snapshots;
      if (s.length === 0) continue;
      let a = s[0];
      let b = s[0];
      for (let i = s.length - 1; i >= 0; i--) {
        if (s[i].t <= renderTime) {
          a = s[i];
          b = s[i + 1] ?? s[i];
          break;
        }
      }
      const span = b.t - a.t;
      const k = span > 0 ? Math.min(1, Math.max(0, (renderTime - a.t) / span)) : 1;
      const x = a.x + (b.x - a.x) * k;
      const z = a.z + (b.z - a.z) * k;
      r.body.position.set(x, a.y + (b.y - a.y) * k + PLAYER_HEIGHT / 2, z);
      r.body.rotation.y = lerpAngle(a.yaw, b.yaw, k);
      const dt = this.scene.getEngine().getDeltaTime() / 1000;
      r.character?.update(dt, dt > 0 ? Math.hypot(x - r.lastX, z - r.lastZ) / dt : 0);
      r.lastX = x;
      r.lastZ = z;
    }
  }

  count(): number {
    return this.remotes.size;
  }

  /** Toca uma ação única no personagem de outro jogador (arremesso ou magia que o servidor avisou). */
  playAction(id: string, action: OneShot) {
    this.remotes.get(id)?.character?.playRemote(action);
  }

  /** Troca a cápsula pelo modelo do personagem (a cápsula vira só o ponto de ancoragem). */
  private attachModel(id: string, body: Mesh, playerClass: string): Character | null {
    const template = this.templateFor(playerClass);
    if (!template) return null;
    const character = new Character(this.scene, template, `remote-${id}`, PLAYER_HEIGHT, true);
    character.root.parent = body;
    character.root.position.y = -PLAYER_HEIGHT / 2;
    body.isVisible = false;
    for (const child of body.getChildMeshes()) if (child.name.startsWith('visor-')) child.isVisible = false;
    return character;
  }

  private createBody(id: string, name: string): { body: Mesh; paintName: (ally: boolean) => void } {
    const body = MeshBuilder.CreateCapsule(
      `player-${id}`,
      { height: PLAYER_HEIGHT, radius: PLAYER_RADIUS },
      this.scene,
    );
    const mat = new PBRMaterial(`player-mat-${id}`, this.scene);
    mat.albedoColor = Color3.FromHSV(hashHue(id), 0.6, 0.9);
    mat.roughness = 0.6;
    mat.metallic = 0;
    mat.maxSimultaneousLights = 6;
    body.material = mat;

    // Visor indica para onde o jogador olha
    const visor = MeshBuilder.CreateBox(`visor-${id}`, { width: 0.5, height: 0.14, depth: 0.12 }, this.scene);
    visor.parent = body;
    visor.position.set(0, PLAYER_HEIGHT / 2 - 0.3, PLAYER_RADIUS - 0.02);
    const visorMat = new StandardMaterial(`visor-mat-${id}`, this.scene);
    visorMat.emissiveColor = new Color3(1, 0.75, 0.3);
    visorMat.disableLighting = true;
    visor.material = visorMat;

    // Nome acima da cabeça
    const tex = new DynamicTexture(`name-tex-${id}`, { width: 512, height: 128 }, this.scene, false);
    tex.hasAlpha = true;
    const ctx = tex.getContext() as CanvasRenderingContext2D;
    const paintName = (ally: boolean) => {
      ctx.clearRect(0, 0, 512, 128);
      ctx.font = 'bold 64px "Barlow Condensed", sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.lineWidth = 10;
      ctx.strokeStyle = 'rgba(0,0,0,0.85)';
      ctx.strokeText(name, 256, 64);
      ctx.fillStyle = ally ? '#7dff9a' : '#ffe7a3';
      ctx.fillText(name, 256, 64);
      tex.update();
    };
    paintName(false);
    const label = MeshBuilder.CreatePlane(`name-${id}`, { width: 1.6, height: 0.4 }, this.scene);
    label.parent = body;
    label.position.y = PLAYER_HEIGHT / 2 + 0.35;
    label.billboardMode = Mesh.BILLBOARDMODE_ALL;
    const labelMat = new StandardMaterial(`name-mat-${id}`, this.scene);
    labelMat.diffuseTexture = tex;
    labelMat.emissiveColor = Color3.White();
    labelMat.disableLighting = true;
    labelMat.useAlphaFromDiffuseTexture = true;
    labelMat.backFaceCulling = false;
    label.material = labelMat;
    label.applyFog = false;

    return { body, paintName };
  }
}

function lerpAngle(a: number, b: number, k: number): number {
  let d = (b - a) % (Math.PI * 2);
  if (d > Math.PI) d -= Math.PI * 2;
  if (d < -Math.PI) d += Math.PI * 2;
  return a + d * k;
}

function hashHue(id: string): number {
  let h = 0;
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) >>> 0;
  return h % 360;
}

/** Aliado: a mesma regra do servidor (isAlly em LayerRoom). */
export function isAllyOf(
  a: { partyId: string; invader: boolean },
  b: { partyId: string; invader: boolean },
  inWorld: boolean,
): boolean {
  return inWorld ? a.invader === b.invader : a.partyId !== '' && a.partyId === b.partyId;
}
