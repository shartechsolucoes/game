import { Color3 } from '@babylonjs/core/Maths/math.color';
import { Quaternion, Vector3 } from '@babylonjs/core/Maths/math.vector';
import '@babylonjs/core/Meshes/instancedMesh';
import '@babylonjs/core/Physics/joinedPhysicsEngineComponent';
import '@babylonjs/core/Physics/v2/physicsEngineComponent';
import { HavokPlugin } from '@babylonjs/core/Physics/v2/Plugins/havokPlugin';
import { PhysicsBody } from '@babylonjs/core/Physics/v2/physicsBody';
import { PhysicsShapeBox, PhysicsShapeMesh } from '@babylonjs/core/Physics/v2/physicsShape';
import { PhysicsMotionType } from '@babylonjs/core/Physics/v2/IPhysicsEnginePlugin';
import { Mesh } from '@babylonjs/core/Meshes/mesh';
import { MeshBuilder } from '@babylonjs/core/Meshes/meshBuilder';
import { StandardMaterial } from '@babylonjs/core/Materials/standardMaterial';
import { TransformNode } from '@babylonjs/core/Meshes/transformNode';
import type { InstancedMesh } from '@babylonjs/core/Meshes/instancedMesh';
import type { Scene } from '@babylonjs/core/scene';
import {
  THROW_GRAVITY,
  stepProjectile,
  waterSurfaceAt,
  type LevelLayout,
  type ProjImpactEvent,
  type ProjSpawnEvent,
  type TreeFelledEvent,
} from '@ambar/shared';
import type { CombatFx } from './CombatFx.ts';
import { sound } from './Sound.ts';

/** Duração (s) do balanço da árvore ao levar um golpe. */
const WOBBLE_S = 0.35;

interface FlyingRock {
  mesh: Mesh;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  /** Já espirrou ao entrar na água: no fundo não tem impacto. */
  wet: boolean;
  /** Solta o rastro de poeira. */
  releaseTrail: () => void;
}

/**
 * Efeitos do corte de árvores e do arremesso de pedras. Quem decide acertos e dano é o servidor;
 * aqui só se desenha: o arco da pedra usa a mesma conta do servidor, o impacto (poeira, faíscas, respingo) vem do
 * CombatFx, e o Havok (carregado só na primeira vez que precisa) cuida da queda do tronco. Os cacos de pedra do Havok
 * saíram: a ilha de voxels não tem chão no Havok e eles caíam através do mundo.
 */
export class Effects {
  private physics: Promise<boolean> | null = null;
  private rocks = new Map<number, FlyingRock>();
  private rockProto?: Mesh;
  private wobbles = new Map<TransformNode, number>();
  /** Colisões das árvores derrubadas, guardadas para devolver quando crescerem. */
  private removedTrees = new Map<string, NonNullable<LevelLayout['trees']>[number]>();
  private debrisMat: StandardMaterial;

  constructor(
    private scene: Scene,
    private level: LevelLayout,
    /** Rastro, poeira, faíscas e respingo da pedra (opcional). */
    private fx?: CombatFx,
  ) {
    this.debrisMat = new StandardMaterial('debris-mat', scene);
    this.debrisMat.diffuseColor = new Color3(0.42, 0.4, 0.38);
    this.debrisMat.specularColor = Color3.Black();

    scene.onBeforeRenderObservable.add(() => {
      const dt = Math.min(0.05, scene.getEngine().getDeltaTime() / 1000);
      for (const r of this.rocks.values()) {
        const before = r.y;
        stepProjectile(r, dt, THROW_GRAVITY);
        // Para o servidor a pedra só bate no fundo; o respingo sai quando ela cruza a superfície.
        const water = r.wet ? undefined : waterSurfaceAt(this.level, r.x, r.z);
        if (water !== undefined && before > water && r.y <= water) {
          r.wet = true;
          r.releaseTrail();
          this.fx?.impact(r.x, water, r.z);
        }
        r.mesh.position.set(r.x, r.y, r.z);
        r.mesh.rotation.x += dt * 9;
        r.mesh.rotation.z += dt * 6;
      }
      const now = performance.now();
      for (const [node, t0] of this.wobbles) {
        const k = (now - t0) / 1000 / WOBBLE_S;
        if (k >= 1) {
          node.rotation.x = node.rotation.z = 0;
          this.wobbles.delete(node);
        } else {
          const a = Math.sin(k * Math.PI * 6) * 0.05 * (1 - k);
          node.rotation.x = a;
          node.rotation.z = -a * 0.6;
        }
      }
    });
  }

  /** Liga o Havok na primeira vez que precisa (o arquivo .wasm só é baixado aqui). */
  private initPhysics(): Promise<boolean> {
    this.physics ??= (async () => {
      try {
        const [{ default: HavokPhysics }, wasm] = await Promise.all([
          import('@babylonjs/havok'),
          import('@babylonjs/havok/lib/esm/HavokPhysics.wasm?url'),
        ]);
        const hk = await HavokPhysics({ locateFile: () => wasm.default });
        this.scene.enablePhysics(new Vector3(0, -9.81, 0), new HavokPlugin(true, hk));
        const ground = this.scene.getMeshByName('ground') as Mesh | null;
        if (ground) {
          const body = new PhysicsBody(ground, PhysicsMotionType.STATIC, false, this.scene);
          const shape = new PhysicsShapeMesh(ground, this.scene);
          shape.material = { friction: 0.9, restitution: 0.15 };
          body.shape = shape;
        }
        return true;
      } catch (err) {
        console.warn('Física (Havok) indisponível; os efeitos ficam sem queda.', err);
        return false;
      }
    })();
    return this.physics;
  }

  private findTree(x: number, z: number): TransformNode | null {
    for (const n of this.scene.transformNodes) {
      const m = n.metadata as { item?: string; x?: number; z?: number } | null;
      if (m?.item === 'tree' && Math.abs((m.x ?? 1e9) - x) < 0.01 && Math.abs((m.z ?? 1e9) - z) < 0.01) return n;
    }
    return null;
  }

  /** As árvores são criadas depois de carregar o modelo: tenta de novo por alguns segundos. */
  private withTree(x: number, z: number, fn: (n: TransformNode) => void, tries = 10) {
    const n = this.findTree(x, z);
    if (n) fn(n);
    else if (tries > 0) setTimeout(() => this.withTree(x, z, fn, tries - 1), 1000);
  }

  // ---- Árvores ----

  treeHit(x: number, z: number) {
    this.withTree(x, z, (n) => this.wobbles.set(n, performance.now()), 0);
  }

  /** Esconde a árvore e tira a colisão dela (sem animar): vale para quem entra com árvores já caídas. */
  treeGone(x: number, z: number) {
    this.setCollider(x, z, false);
    this.withTree(x, z, (n) => n.setEnabled(false));
  }

  treeGrown(x: number, z: number) {
    this.setCollider(x, z, true);
    this.withTree(x, z, (n) => n.setEnabled(true), 0);
  }

  private setCollider(x: number, z: number, present: boolean) {
    const key = `${x},${z}`;
    const trees = this.level.trees ?? [];
    if (present) {
      const t = this.removedTrees.get(key);
      if (t) {
        this.level.trees = [...trees, t];
        this.removedTrees.delete(key);
      }
      return;
    }
    const t = trees.find((o) => o.x === x && o.z === z);
    if (t) {
      this.removedTrees.set(key, t);
      this.level.trees = trees.filter((o) => o !== t);
    }
  }

  /** A árvore tomba de verdade (Havok): o tronco é empurrado na direção do golpe. */
  async treeFelled(ev: TreeFelledEvent) {
    this.setCollider(ev.x, ev.z, false);
    const holder = this.findTree(ev.x, ev.z);
    if (!holder || !holder.isEnabled()) return;
    const ok = await this.initPhysics();
    holder.setEnabled(false);
    if (!ok) return;

    const s = holder.scaling.x;
    const node = new TransformNode('fallingTree', this.scene);
    node.position.copyFrom(holder.position);
    node.rotation.y = holder.rotation.y;
    for (const c of holder.getChildren()) {
      const src = (c as InstancedMesh).sourceMesh;
      if (!src) continue;
      const inst = src.createInstance(`fall_${src.name}`);
      inst.parent = node;
      inst.scaling.setAll(s);
      inst.isPickable = false;
    }
    const body = new PhysicsBody(node, PhysicsMotionType.DYNAMIC, false, this.scene);
    const shape = new PhysicsShapeBox(
      new Vector3(0, 2.8 * s, 0),
      Quaternion.Identity(),
      new Vector3(1.4 * s, 5.6 * s, 1.4 * s),
      this.scene,
    );
    shape.material = { friction: 0.9, restitution: 0.05 };
    body.shape = shape;
    body.setMassProperties({ mass: 300 * s });
    const dir = new Vector3(Math.sin(ev.yaw), 0, Math.cos(ev.yaw));
    body.applyImpulse(dir.scale(300 * s * 2.2), node.position.add(new Vector3(0, 5 * s, 0)));
    setTimeout(() => node.dispose(false, false), 12_000);
  }

  // ---- Pedras arremessadas ----

  spawnRock(ev: Omit<ProjSpawnEvent, 'owner'>) {
    this.rockProto ??= (() => {
      const m = MeshBuilder.CreateIcoSphere('throw-rock', { radius: 0.3, subdivisions: 1, flat: true }, this.scene);
      m.material = this.debrisMat;
      m.isVisible = false;
      m.isPickable = false;
      return m;
    })();
    const mesh = this.rockProto.clone(`rock${ev.id}`);
    mesh.isVisible = true;
    mesh.position.set(ev.x, ev.y, ev.z);
    const releaseTrail = this.fx?.attachTrail(mesh) ?? (() => {});
    this.rocks.set(ev.id, {
      mesh,
      x: ev.x,
      y: ev.y,
      z: ev.z,
      vx: ev.vx,
      vy: ev.vy,
      vz: ev.vz,
      wet: false,
      releaseTrail,
    });
    sound.sfx('throw', ev);
  }

  rockImpact(ev: ProjImpactEvent) {
    const r = this.rocks.get(ev.id);
    let dir: Vector3 | undefined;
    const wet = r?.wet ?? false;
    if (r) {
      dir = new Vector3(r.vx, r.vy, r.vz).normalize();
      r.releaseTrail();
      r.mesh.dispose();
      this.rocks.delete(ev.id);
    }
    // Acertou alguém: clarão, lascas e som saem do corpo, pela mudança de vida (CombatFeedback); aqui só o pó da pedra.
    if (ev.hit) this.fx?.burst('dust', ev.x, ev.y, ev.z, { count: 5, color1: '#b5aea2', color2: '#8b857b', size: 0.6 });
    else if (!wet) this.fx?.impact(ev.x, ev.y, ev.z, 1, dir);
  }
}
