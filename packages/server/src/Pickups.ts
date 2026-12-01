// Coletáveis do mapa (colocados no editor). Quem chega perto pega; o item reaparece depois de um tempo.

import {
  PICKUP_INTERACT_RADIUS,
  PICKUP_REACH_Y,
  PICKUP_RADIUS,
  PICKUP_RESPAWN_MS,
  groundHeight,
  pickupKey,
  type LevelLayout,
} from '@ambar/shared';
import { PickupState } from './schema/PickupState.ts';
import type { PlayerState } from './schema/PlayerState.ts';

interface MapLike<V> {
  get(key: string): V | undefined;
  set(key: string, value: V): unknown;
  delete(key: string): unknown;
  forEach(cb: (value: V, key: string) => void): void;
}

export class Pickups {
  private respawnAt = new Map<string, number>();

  constructor(
    private level: LevelLayout,
    private pickups: MapLike<PickupState>,
    private players: MapLike<PlayerState>,
    /** Entrega o item ao jogador (a sala cuida do inventário e do aviso). */
    private give: (playerId: string, kind: string, size: string) => void,
  ) {}

  /** Alinha o estado da sala com a lista do mapa: cria os novos e remove os que o editor apagou. */
  sync(list: NonNullable<LevelLayout['pickups']>) {
    const wanted = new Map(list.map((p) => [pickupKey(p.x, p.z), p]));
    const stale: string[] = [];
    this.pickups.forEach((_, key) => {
      if (!wanted.has(key)) stale.push(key);
    });
    for (const key of stale) {
      this.pickups.delete(key);
      this.respawnAt.delete(key);
    }
    for (const [key, p] of wanted) {
      const state = this.pickups.get(key) ?? new PickupState();
      state.x = p.x;
      state.z = p.z;
      state.y = groundHeight(this.level, p.x, p.z) + p.y;
      state.kind = p.kind;
      state.size = p.size;
      if (!this.pickups.get(key)) this.pickups.set(key, state);
    }
  }

  update(now: number) {
    this.pickups.forEach((p, key) => {
      if (!p.active) {
        if (now >= (this.respawnAt.get(key) ?? 0)) p.active = true;
        return;
      }
      this.players.forEach((player, playerId) => {
        if (!p.active || !player.alive) return;
        if (Math.hypot(player.x - p.x, player.z - p.z) > PICKUP_RADIUS) return;
        if (Math.abs(player.y - p.y) > PICKUP_REACH_Y) return;
        this.collect(key, p, playerId, now);
      });
    });
  }

  /**
   * Pegar com a tecla (E): o jogador pede um coletável perto dele. Vale o mesmo alcance de altura de passar por cima,
   * mas com um raio maior (PICKUP_INTERACT_RADIUS), para dar para escolher o item.
   */
  take(playerId: string, key: string, now: number) {
    const p = this.pickups.get(key);
    const player = this.players.get(playerId);
    if (!p || !player || !p.active || !player.alive) return;
    if (Math.hypot(player.x - p.x, player.z - p.z) > PICKUP_INTERACT_RADIUS) return;
    if (Math.abs(player.y - p.y) > PICKUP_REACH_Y) return;
    this.collect(key, p, playerId, now);
  }

  private collect(key: string, p: PickupState, playerId: string, now: number) {
    p.active = false;
    this.respawnAt.set(key, now + PICKUP_RESPAWN_MS);
    this.give(playerId, p.kind, p.size);
  }
}
