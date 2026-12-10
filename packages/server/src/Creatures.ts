// Criaturas do mapa. Ficam passeando perto de casa e NUNCA atacam primeiro:
// só perseguem e golpeiam quem as feriu, e desistem depois de CREATURE_LEASH_MS sem apanhar.

import {
  CREATURE_COUNT,
  CREATURE_LEASH_MS,
  CREATURE_SIGHT_RANGE,
  creatureStats,
  CREATURE_RESPAWN_MS,
  CREATURE_WANDER_RADIUS,
  CREATURE_WANDER_SPEED,
  SPAWN_RADIUS,
  cellCenter,
  createRng,
  groundHeight,
  isBlockedGround,
  resolveCollisions,
  type LevelLayout,
  type MoveState,
  CREATURE_KINDS,
  type CreatureKind,
  caveOffset,
  bodyBlocked,
  walkFloor,
  STEP_HEIGHT,
} from '@ambar/shared';
import { CreatureState } from './schema/CreatureState.ts';
import type { PlayerState } from './schema/PlayerState.ts';

interface Brain {
  homeX: number;
  homeZ: number;
  /** Altura do chão da casa (o da caverna, se foi posto numa). */
  homeY: number;
  targetId: string | null;
  lastHitAt: number;
  nextAttackAt: number;
  goalX: number;
  goalZ: number;
  nextWanderAt: number;
  respawnAt: number;
}

interface MapLike<V> {
  get(key: string): V | undefined;
  set(key: string, value: V): unknown;
  has(key: string): boolean;
  delete(key: string): unknown;
  forEach(cb: (value: V, key: string) => void): void;
}

export class Creatures {
  private brains = new Map<string, Brain>();

  constructor(
    private level: LevelLayout,
    private creatures: MapLike<CreatureState>,
    private players: MapLike<PlayerState>,
    /** Aplica dano a um jogador (a sala cuida de morte e avisos). */
    private damagePlayer: (playerId: string, amount: number, attacker: string) => void,
    /** Quem pode virar alvo (nos mundos de jogadores, só o invasor). */
    private isTarget: (p: PlayerState) => boolean = () => true,
    /** Tiro de longe: devolve se a linha até o alvo está livre (e mostra o disparo). */
    private shoot: (c: CreatureState, target: PlayerState) => boolean = () => true,
  ) {}

  /** Apaga todos os monstros e cria de novo (o editor mudou a lista desta camada). */
  respawnAll() {
    const ids: string[] = [];
    this.creatures.forEach((_, id) => ids.push(id));
    for (const id of ids) this.creatures.delete(id);
    this.brains.clear();
    this.spawn();
  }

  /** Um monstro novo em (x, z), de tipo `kind`, com a "casa" ali (ele passeia em volta dela). */
  private add(id: string, x: number, z: number, kind: CreatureKind, yaw: number, scale = 1, y?: number) {
    const state = new CreatureState();
    state.scale = scale;
    state.x = x;
    state.z = z;
    // Posto dentro de caverna: nasce no chão dela (caveOffset), não em cima do morro.
    state.y = groundHeight(this.level, x, z) + caveOffset(this.level, x, z, y);
    state.yaw = yaw;
    state.kind = kind;
    state.maxHp = creatureStats(kind).maxHp;
    state.hp = state.maxHp;
    this.creatures.set(id, state);
    this.brains.set(id, {
      homeX: x,
      homeZ: z,
      homeY: state.y,
      targetId: null,
      lastHitAt: 0,
      nextAttackAt: 0,
      goalX: x,
      goalZ: z,
      nextWanderAt: 0,
      respawnAt: 0,
    });
  }

  /**
   * Monstros escolhidos no editor (level.creatures), cada um no seu lugar; sem a lista, CREATURE_COUNT monstros
   * sorteados em blocos abertos, longe do ponto de partida.
   */
  spawn() {
    if (this.level.creatures) {
      this.level.creatures.forEach((c, i) =>
        this.add(`c${i}`, c.x, c.z, c.kind, (i * 2.4) % (Math.PI * 2), c.scale ?? 1, c.y),
      );
      return;
    }
    const rng = createRng(4242);
    const cells = [...this.level.openCells].map((k) => k.split(',').map(Number) as [number, number]);
    let made = 0;
    for (let tries = 0; tries < 500 && made < CREATURE_COUNT && cells.length > 0; tries++) {
      const [cx, cz] = cells[Math.floor(rng() * cells.length)];
      const c = cellCenter(cx, cz);
      if (Math.hypot(c.x, c.z) < SPAWN_RADIUS + 8) continue;
      if (this.level.portals.some((p) => Math.hypot(c.x - p.x, c.z - p.z) < 10)) continue;
      if (this.level.rooms.some((r) => Math.hypot(c.x - r.x, c.z - r.z) < r.radius + 3)) continue;
      if (isBlockedGround(this.level, c.x, c.z)) continue; // mar ou vazio
      if (this.level.heightmap && groundHeight(this.level, c.x, c.z) < 0.1) continue; // praia molhada e lagos
      const s = this.blocked(c.x, c.z);
      if (s.x !== c.x || s.z !== c.z) continue; // dentro de pedra, coluna ou árvore
      this.add(`c${made++}`, c.x, c.z, CREATURE_KINDS[Math.floor(rng() * CREATURE_KINDS.length)], rng() * Math.PI * 2);
    }
  }

  /** Congela a criatura até `until` (ms): ela para no lugar, sem andar nem atacar. */
  freeze(id: string, until: number) {
    const c = this.creatures.get(id);
    if (c?.alive) c.frozenUntil = Math.max(c.frozenUntil, until);
  }

  /** Empurra a criatura `dist` metros para longe de (fromX, fromZ), respeitando paredes e pedras. */
  knockback(id: string, fromX: number, fromZ: number, dist: number) {
    const c = this.creatures.get(id);
    if (!c?.alive || creatureStats(c.kind).speed === 0) return;
    const dx = c.x - fromX;
    const dz = c.z - fromZ;
    const d = Math.hypot(dx, dz) || 1;
    this.stepTo(c, c.x + (dx / d) * dist, c.z + (dz / d) * dist);
  }

  /** Quem feriu a criatura vira o alvo dela. Devolve true se a criatura morreu. */
  hurt(id: string, amount: number, attackerId: string, now: number): boolean {
    const c = this.creatures.get(id);
    const b = this.brains.get(id);
    if (!c || !b || !c.alive) return false;
    c.hp = Math.max(0, c.hp - Math.round(amount));
    if (c.hp <= 0) {
      c.alive = false;
      c.aggro = false;
      b.targetId = null;
      b.respawnAt = now + (creatureStats(c.kind).respawnMs ?? CREATURE_RESPAWN_MS);
      return true;
    }
    // Passivo: apanha mas nunca revida.
    if (this.players.has(attackerId) && creatureStats(c.kind).comportamento !== 'passivo') {
      b.targetId = attackerId;
      b.lastHitAt = now;
      c.aggro = true;
    }
    return false;
  }

  update(dt: number, now: number) {
    this.creatures.forEach((c, id) => {
      const b = this.brains.get(id);
      if (!b) return;

      if (!c.alive) {
        if (now >= b.respawnAt) this.revive(c, b);
        return;
      }

      // Congelada (Trovão): para no lugar, sem andar, sem atacar e sem trocar de alvo.
      if (now < c.frozenUntil) return;

      // Agressivo: ataca quem entra no campo de visão, sem precisar apanhar antes.
      const comportamento = creatureStats(c.kind).comportamento ?? 'reage';
      if (comportamento === 'agressivo') {
        let perto: string | null = null;
        let menor = creatureStats(c.kind).sight ?? CREATURE_SIGHT_RANGE;
        this.players.forEach((p, pid) => {
          if (!p.alive || !this.isTarget(p)) return;
          const d = Math.hypot(p.x - c.x, p.z - c.z);
          if (d <= menor) {
            menor = d;
            perto = pid;
          }
        });
        if (perto) {
          if (!b.targetId) b.targetId = perto;
          b.lastHitAt = now; // enquanto estiver no campo de visão, não desiste
          c.aggro = true;
        }
      }

      // Alvo inválido (saiu, morreu) ou cansou de esperar apanhar: desiste.
      const target = b.targetId ? this.players.get(b.targetId) : undefined;
      if (b.targetId && (!target || !target.alive || now - b.lastHitAt > CREATURE_LEASH_MS)) {
        b.targetId = null;
        c.aggro = false;
        b.goalX = b.homeX;
        b.goalZ = b.homeZ;
      }

      if (target && b.targetId) {
        const dx = target.x - c.x;
        const dz = target.z - c.z;
        const dist = Math.hypot(dx, dz);
        const still = creatureStats(c.kind).speed === 0;
        if (!still) c.yaw = Math.atan2(dx, dz);
        if (!still && dist > creatureStats(c.kind).attackRange * 0.8) {
          this.moveToward(c, target.x, target.z, creatureStats(c.kind).speed * dt);
        }
        if (dist <= creatureStats(c.kind).attackRange && now >= b.nextAttackAt) {
          if (creatureStats(c.kind).ranged && !this.shoot(c, target)) return;
          b.nextAttackAt = now + creatureStats(c.kind).attackCooldownMs;
          c.attackedAt = now;
          this.damagePlayer(b.targetId, creatureStats(c.kind).damage, 'creature');
        }
        return;
      }

      if (creatureStats(c.kind).speed === 0) return;
      // Sem alvo: passeia perto de casa, devagar.
      if (now >= b.nextWanderAt) {
        const a = Math.random() * Math.PI * 2;
        const r = Math.random() * CREATURE_WANDER_RADIUS;
        b.goalX = b.homeX + Math.cos(a) * r;
        b.goalZ = b.homeZ + Math.sin(a) * r;
        b.nextWanderAt = now + 3000 + Math.random() * 4000;
      }
      if (Math.hypot(b.goalX - c.x, b.goalZ - c.z) > 0.4) {
        c.yaw = Math.atan2(b.goalX - c.x, b.goalZ - c.z);
        this.moveToward(c, b.goalX, b.goalZ, CREATURE_WANDER_SPEED * dt);
      }
    });
  }

  private revive(c: CreatureState, b: Brain) {
    c.hp = c.maxHp;
    c.alive = true;
    c.aggro = false;
    c.x = b.homeX;
    c.z = b.homeZ;
    c.y = b.homeY;
    b.targetId = null;
  }

  private moveToward(c: CreatureState, tx: number, tz: number, step: number) {
    const dx = tx - c.x;
    const dz = tz - c.z;
    const d = Math.hypot(dx, dz) || 1;
    this.stepTo(c, c.x + (dx / d) * Math.min(step, d), c.z + (dz / d) * Math.min(step, d));
  }

  /**
   * Leva a criatura até (x, z) seguindo o chão em que ela está (o da caverna, se estiver numa): não atravessa a
   * rocha de um corte nem sobe degrau maior que STEP_HEIGHT.
   */
  private stepTo(c: CreatureState, x: number, z: number) {
    const s = this.blocked(x, z);
    if (bodyBlocked(this.level, c.x, c.z, s.x, s.z, c.y)) return;
    const floor = walkFloor(this.level, s.x, s.z, c.y + 0.3);
    if (floor - c.y > STEP_HEIGHT) return;
    c.x = s.x;
    c.z = s.z;
    c.y = floor;
  }

  /** Posição depois de empurrada para fora de pedras, colunas, árvores e paredes. */
  private blocked(x: number, z: number): MoveState {
    const s: MoveState = { x, y: groundHeight(this.level, x, z), z, vy: 0, grounded: true, yaw: 0, pitch: 0 };
    resolveCollisions(s, this.level);
    return s;
  }
}
