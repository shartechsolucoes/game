import { Color3 } from '@babylonjs/core/Maths/math.color';
import { Mesh } from '@babylonjs/core/Meshes/mesh';
import { MeshBuilder } from '@babylonjs/core/Meshes/meshBuilder';
import { Scene } from '@babylonjs/core/scene';
import { StandardMaterial } from '@babylonjs/core/Materials/standardMaterial';
import { isUnderground, waterCurrentAt, waterSurfaceAt, type LevelLayout } from '@ambar/shared';
import type { WaterRipples } from './WaterRipples.ts';

/** Anéis e gotas disponíveis ao mesmo tempo; quando acabam, o mais antigo é reaproveitado. */
const RING_COUNT = 24;
const DROP_COUNT = 30;
/** Tempo (s) de vida de um anel e o diâmetro (m) que ele alcança. */
const RING_LIFE = 1.1;
const RING_SIZE = 2.2;
/** Intervalo (s) entre anéis para quem anda e para quem está parado na água. */
const WAKE_INTERVAL = 0.26;
const IDLE_INTERVAL = 1.1;
/** Abaixo desta velocidade (m/s) a pessoa conta como parada. */
const WAKE_MIN_SPEED = 0.5;
/** Quanto mais rápida a queda (m/s), maior o respingo, até esta velocidade. */
const SPLASH_FULL_SPEED = 9;
const DROP_GRAVITY = 14;
/** Altura (m) da gota de um anel de tamanho normal, na simulação de ondas (ver WaterRipples.ts). */
const RIPPLE_DEPTH = 0.06;

interface Ring {
  mesh: Mesh;
  age: number;
  size: number;
}

interface Drop {
  mesh: Mesh;
  vx: number;
  vy: number;
  vz: number;
  floor: number;
}

interface Tracked {
  x: number;
  y: number;
  z: number;
  wet: boolean;
  timer: number;
}

/** Anéis na água em volta de quem anda e respingos de quem cai nela. Só visual: nada aqui afeta a física. */
export class WaterEffects {
  private rings: Ring[] = [];
  private drops: Drop[] = [];
  private nextRing = 0;
  private nextDrop = 0;
  private tracked = new WeakMap<object, Tracked>();
  private level: LevelLayout;
  /** Com a simulação de ondas, os anéis viram gotas nela (sem a argola de malha). */
  private ripples?: WaterRipples;

  constructor(scene: Scene, level: LevelLayout, ripples?: WaterRipples) {
    this.level = level;
    this.ripples = ripples;
    const mat = new StandardMaterial('water-fx-mat', scene);
    mat.diffuseColor = new Color3(0, 0, 0);
    mat.specularColor = new Color3(0, 0, 0);
    mat.emissiveColor = new Color3(0.86, 0.95, 1);
    mat.disableLighting = true;

    const ring = MeshBuilder.CreateTorus('water-ring', { diameter: 1, thickness: 0.05, tessellation: 14 }, scene);
    ring.scaling.y = 0.2;
    const drop = MeshBuilder.CreateBox('water-drop', { size: 0.08 }, scene);
    for (const base of [ring, drop]) {
      base.material = mat;
      base.isPickable = false;
      base.setEnabled(false);
    }
    for (let i = 0; i < RING_COUNT; i++) {
      const mesh = ring.clone(`water-ring-${i}`);
      this.rings.push({ mesh, age: RING_LIFE, size: RING_SIZE });
    }
    for (let i = 0; i < DROP_COUNT; i++) {
      const mesh = drop.clone(`water-drop-${i}`);
      this.drops.push({ mesh, vx: 0, vy: 0, vz: 0, floor: 0 });
    }
  }

  /** Informa onde está alguém (pés). Chamado a cada quadro para o jogador e para os outros. */
  track(key: object, x: number, y: number, z: number, dt: number) {
    // Na Subterra, o mar e os lagos ficam acima da rocha: lá embaixo ninguém está molhado.
    const surface = isUnderground(this.level, x, z, y) ? undefined : waterSurfaceAt(this.level, x, z);
    const wet = surface !== undefined && y <= surface + 0.02;
    const t = this.tracked.get(key);
    if (!t) {
      this.tracked.set(key, { x, y, z, wet, timer: 0 });
      return;
    }
    const speed = dt > 0 ? Math.hypot(x - t.x, z - t.z) / dt : 0;
    const fall = dt > 0 ? (t.y - y) / dt : 0;
    if (surface !== undefined && wet) {
      if (!t.wet) this.splash(x, surface, z, Math.max(0.35, Math.min(1, fall / SPLASH_FULL_SPEED)));
      t.timer -= dt;
      if (t.timer <= 0) {
        const moving = speed > WAKE_MIN_SPEED;
        this.addRing(x, surface, z, moving ? RING_SIZE : RING_SIZE * 0.6);
        t.timer = moving ? WAKE_INTERVAL : IDLE_INTERVAL;
      }
    }
    t.x = x;
    t.y = y;
    t.z = z;
    t.wet = wet;
  }

  /** Anima anéis (crescem, somem e a correnteza leva) e gotas (arco e somem ao voltar para a água). */
  update(dt: number) {
    for (const r of this.rings) {
      if (r.age >= RING_LIFE) continue;
      r.age += dt;
      if (r.age >= RING_LIFE) {
        r.mesh.setEnabled(false);
        continue;
      }
      const k = r.age / RING_LIFE;
      const scale = (0.25 + k * 0.75) * r.size;
      r.mesh.scaling.x = scale;
      r.mesh.scaling.z = scale;
      r.mesh.visibility = (1 - k) * 0.7;
      const current = waterCurrentAt(this.level, r.mesh.position.x, r.mesh.position.z);
      if (current) {
        r.mesh.position.x += current.x * dt;
        r.mesh.position.z += current.z * dt;
      }
    }
    for (const d of this.drops) {
      if (!d.mesh.isEnabled()) continue;
      d.vy -= DROP_GRAVITY * dt;
      d.mesh.position.x += d.vx * dt;
      d.mesh.position.y += d.vy * dt;
      d.mesh.position.z += d.vz * dt;
      if (d.mesh.position.y < d.floor) d.mesh.setEnabled(false);
    }
  }

  private addRing(x: number, y: number, z: number, size: number) {
    if (this.ripples) {
      // Quanto maior o anel, mais funda a gota: a onda sai mais forte e mais larga.
      this.ripples.drop(x, z, size * 0.22, RIPPLE_DEPTH * (size / RING_SIZE));
      return;
    }
    const r = this.rings[this.nextRing];
    this.nextRing = (this.nextRing + 1) % RING_COUNT;
    r.age = 0;
    r.size = size;
    r.mesh.position.set(x, y + 0.04, z);
    r.mesh.scaling.x = r.mesh.scaling.z = size * 0.25;
    r.mesh.visibility = 0.7;
    r.mesh.setEnabled(true);
  }

  /** Respingo onde algo caiu na água (pedra, magia). `power` de 0 a 1. Não faz nada fora da água. */
  splashAt(x: number, z: number, power: number) {
    const surface = waterSurfaceAt(this.level, x, z);
    if (surface !== undefined) this.splash(x, surface, z, power);
  }

  private splash(x: number, y: number, z: number, power: number) {
    this.addRing(x, y, z, RING_SIZE * (1 + power));
    this.addRing(x, y, z, RING_SIZE * 0.6);
    const count = Math.round(8 + power * 14);
    for (let i = 0; i < count; i++) {
      const d = this.drops[this.nextDrop];
      this.nextDrop = (this.nextDrop + 1) % DROP_COUNT;
      const angle = Math.random() * Math.PI * 2;
      const out = (0.6 + Math.random() * 1.6) * (0.6 + power);
      d.vx = Math.cos(angle) * out;
      d.vz = Math.sin(angle) * out;
      d.vy = (2 + Math.random() * 2.5) * (0.6 + power);
      d.floor = y;
      d.mesh.position.set(x + Math.cos(angle) * 0.25, y + 0.05, z + Math.sin(angle) * 0.25);
      d.mesh.setEnabled(true);
    }
  }
}
