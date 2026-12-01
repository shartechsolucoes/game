import { Color3 } from '@babylonjs/core/Maths/math.color';
import { Mesh } from '@babylonjs/core/Meshes/mesh';
import { MeshBuilder } from '@babylonjs/core/Meshes/meshBuilder';
import { StandardMaterial } from '@babylonjs/core/Materials/standardMaterial';
import type { Scene } from '@babylonjs/core/scene';
import type { TransformNode } from '@babylonjs/core/Meshes/transformNode';
import { DynamicTexture } from '@babylonjs/core/Materials/Textures/dynamicTexture';
import { CREATURE_HEIGHT, CREATURE_LABELS, creatureStats, isCreatureKind } from '@ambar/shared';
import { MESHY_CREATURES, MeshyCreature } from './MeshyCreature.ts';
import type { NetCreature, NetState } from '../net/Network.ts';

/** Até essa distância (m) do jogador, a criatura mostra a ficha: nome, vida, dano, velocidade e alcance. */
const INFO_RANGE = 10;

/** Modelo desenhado de uma criatura (ver MeshyCreature). */
interface CreatureModel {
  readonly root: TransformNode;
  update(dt: number, speed: number): void;
  attack(): void;
  dispose(): void;
}

interface View {
  character: CreatureModel;
  bar: Mesh;
  info: Mesh;
  targetX: number;
  targetY: number;
  targetZ: number;
  targetYaw: number;
  attackedAt: number;
  alive: boolean;
  aggro: boolean;
  hpRatio: number;
  /** Casca de gelo, visível enquanto a criatura está congelada pelo Trovão. */
  ice: Mesh;
  frozen: boolean;
}

/** Desenha as criaturas do mapa (estado vem do servidor) e toca as animações de andar e atacar. */
export class RemoteCreatures {
  private views = new Map<string, View>();

  constructor(private scene: Scene) {}

  /** Chamado a cada atualização de estado do servidor. */
  onState(state: NetState) {
    if (!state.creatures) return;
    const seen = new Set<string>();
    state.creatures.forEach((c: NetCreature, id: string) => {
      seen.add(id);
      let v = this.views.get(id);
      if (!v) {
        v = this.create(id, c);
        this.views.set(id, v);
      }
      v.targetX = c.x;
      v.targetY = c.y;
      v.targetZ = c.z;
      v.targetYaw = c.yaw;
      v.alive = c.alive;
      v.aggro = c.aggro;
      v.hpRatio = c.maxHp > 0 ? c.hp / c.maxHp : 0;
      v.frozen = c.frozenUntil > Date.now();
      if (c.attackedAt !== v.attackedAt) {
        if (v.attackedAt !== 0) v.character.attack();
        v.attackedAt = c.attackedAt;
      }
    });
    for (const [id, v] of this.views) {
      if (!seen.has(id)) {
        v.ice.dispose(false, true);
        v.character.dispose();
        v.bar.dispose(false, true);
        v.info.dispose(false, true);
        this.views.delete(id);
      }
    }
  }

  /** Posições das criaturas vivas (para a grama se curvar). */
  positions() {
    return [...this.views.values()].filter((v) => v.alive).map((v) => v.character.root.position);
  }

  /** Chamado a cada quadro. `near` é a posição do jogador: a ficha aparece só quando ele está perto. */
  update(dt: number, near?: { x: number; y: number; z: number }) {
    const k = Math.min(1, dt * 12);
    for (const v of this.views.values()) {
      const root = v.character.root;
      root.setEnabled(v.alive);
      v.ice.setEnabled(v.alive && v.frozen);
      v.bar.setEnabled(v.alive && v.aggro);
      v.info.setEnabled(
        v.alive && !!near && Math.hypot(near.x - root.position.x, near.z - root.position.z) < INFO_RANGE,
      );
      if (!v.alive) continue;
      const px = root.position.x;
      const pz = root.position.z;
      root.position.x += (v.targetX - px) * k;
      root.position.y += (v.targetY - root.position.y) * k;
      root.position.z += (v.targetZ - pz) * k;
      root.rotation.y = lerpAngle(root.rotation.y, v.targetYaw, k);
      const speed = dt > 0 ? Math.hypot(root.position.x - px, root.position.z - pz) / dt : 0;
      v.character.update(dt, speed);
      v.bar.position.set(root.position.x, root.position.y + CREATURE_HEIGHT * root.scaling.y + 0.35, root.position.z);
      v.bar.scaling.x = Math.max(0.02, v.hpRatio);
      v.info.position.set(root.position.x, root.position.y + CREATURE_HEIGHT * root.scaling.y + 0.85, root.position.z);
    }
  }

  private create(id: string, c: NetCreature): View {
    // Variedade sem mexer no servidor: o id da criatura escolhe um dos monstros do Meshy.
    let h = 0;
    for (const ch of id) h = (h * 31 + ch.charCodeAt(0)) | 0;
    // O tipo vem do servidor (escolhido no editor); sem ele, o id sorteia um.
    const spec =
      MESHY_CREATURES.find((s) => s.file === c.kind) ?? MESHY_CREATURES[Math.abs(h) % MESHY_CREATURES.length];
    const character: CreatureModel = new MeshyCreature(this.scene, `creature-${id}`, spec);
    character.root.position.set(c.x, c.y, c.z);
    character.root.rotation.y = c.yaw;
    character.root.scaling.setAll(c.scale || 1);

    // Barra de vida: só aparece enquanto a criatura está perseguindo alguém.
    const bar = MeshBuilder.CreatePlane(`creature-bar-${id}`, { width: 1, height: 0.1 }, this.scene);
    bar.billboardMode = Mesh.BILLBOARDMODE_ALL;
    bar.isPickable = false;
    const mat = new StandardMaterial(`creature-bar-mat-${id}`, this.scene);
    mat.emissiveColor = new Color3(0.9, 0.15, 0.1);
    mat.disableLighting = true;
    bar.material = mat;
    bar.applyFog = false;

    // Ficha do monstro (valores do visualizador, em parametros-jogo.ts): nome, vida, dano, velocidade e alcance.
    const kind = isCreatureKind(c.kind) ? c.kind : undefined;
    const s = creatureStats(kind);
    const tex = new DynamicTexture(`creature-info-tex-${id}`, { width: 512, height: 160 }, this.scene, false);
    const ctx = tex.getContext();
    ctx.fillStyle = 'rgba(10, 14, 22, 0.85)';
    ctx.fillRect(0, 0, 512, 160);
    tex.drawText(kind ? CREATURE_LABELS[kind] : 'Monstro', null, 56, 'bold 38px sans-serif', '#ffd36a', null, true);
    tex.drawText(
      `Vida ${s.maxHp} · Dano ${s.damage} · Vel. ${s.speed} · Alcance ${s.attackRange}`,
      null,
      118,
      '26px sans-serif',
      '#f3efe6',
      null,
      true,
    );
    tex.update();
    const info = MeshBuilder.CreatePlane(`creature-info-${id}`, { width: 2.2, height: 0.7 }, this.scene);
    info.billboardMode = Mesh.BILLBOARDMODE_ALL;
    info.isPickable = false;
    info.applyFog = false;
    info.setEnabled(false);
    const infoMat = new StandardMaterial(`creature-info-mat-${id}`, this.scene);
    infoMat.diffuseTexture = tex;
    infoMat.emissiveTexture = tex;
    infoMat.disableLighting = true;
    info.material = infoMat;

    // Casca de gelo do Trovão: esfera translúcida filha do modelo (acompanha a escala da criatura).
    const ice = MeshBuilder.CreateSphere(`creature-ice-${id}`, { diameter: 1, segments: 12 }, this.scene);
    ice.parent = character.root;
    ice.position.set(0, CREATURE_HEIGHT / 2, 0);
    ice.scaling.setAll(CREATURE_HEIGHT * 0.75);
    ice.isPickable = false;
    const iceMat = new StandardMaterial(`creature-ice-mat-${id}`, this.scene);
    iceMat.emissiveColor = new Color3(0.55, 0.9, 1);
    iceMat.diffuseColor = Color3.Black();
    iceMat.specularColor = Color3.Black();
    iceMat.disableLighting = true;
    iceMat.alpha = 0.4;
    iceMat.backFaceCulling = false;
    ice.material = iceMat;
    ice.setEnabled(false);

    return {
      character,
      bar,
      info,
      targetX: c.x,
      targetY: c.y,
      targetZ: c.z,
      targetYaw: c.yaw,
      attackedAt: c.attackedAt,
      alive: c.alive,
      aggro: c.aggro,
      hpRatio: 1,
      ice,
      frozen: false,
    };
  }
}

function lerpAngle(a: number, b: number, k: number): number {
  let d = (b - a) % (Math.PI * 2);
  if (d > Math.PI) d -= Math.PI * 2;
  if (d < -Math.PI) d += Math.PI * 2;
  return a + d * k;
}
