// Caverna da Camada 1: uma rampa que desce da boca no relevo até uma sala de módulos de túnel (piso e teto
// próprios, ver tunnelAt em terrain.ts). A rampa é esculpida no mapa de alturas, então a física e o visual
// seguem o mesmo chão. Tudo sai do mapa de alturas do GLB e de constantes, igual no servidor e no cliente.
import { TUNNEL_LENGTH } from './constants.ts';
import type { TunnelModule } from './level.ts';

/** Boca da caverna, em metros a partir do nascimento (escolhida no mapa: a boca escura da textura). */
export const CAVE_MOUTH = { x: 372, z: -199.5 }; // 1,5x a posição antiga (248, -133): o mapa cresceu 1,5x
/** Comprimento da rampa, da boca até a sala (m). */
const RAMP_LENGTH = 12;
/** Quanto a rampa desce, da superfície até o piso da sala (m). */
const RAMP_DROP = 6;
/** Meia-largura da rampa (m): a faixa que o GLB é cortado e o chão é esculpido. */
export const CAVE_RAMP_HALF_WIDTH = 1.1;
/** Sala: colunas (perpendicular à rampa) e linhas (na direção da rampa) de módulos de túnel. */
const ROOM_COLS = 3;
const ROOM_ROWS = 4;
/** Largura de um módulo, para os módulos se encostarem (a meia-largura do túnel é 0,85 m). */
const TILE_WIDTH = 1.7;

/** Layout da caverna que o cliente também usa para cortar e desenhar a rampa. */
export interface CaveLayout {
  /** Boca (início da rampa), em metros relativos ao nascimento. */
  x: number;
  z: number;
  /** Direção da rampa: eixo do comprimento (sin yaw, cos yaw) e do lado (cos yaw, -sin yaw). */
  yaw: number;
  length: number;
  halfWidth: number;
  drop: number;
}

export interface CaveGrid {
  minX: number;
  minZ: number;
  cell: number;
  cols: number;
  rows: number;
  /** Alturas em cm, relativas ao nascimento, como no JSON do bake. */
  data: number[];
}

/** Altura (m) do mapa de alturas em (x,z), por interpolação bilinear. */
function sampleGrid(g: CaveGrid, x: number, z: number): number {
  const fx = Math.min(g.cols - 1, Math.max(0, (x - g.minX) / g.cell));
  const fz = Math.min(g.rows - 1, Math.max(0, (z - g.minZ) / g.cell));
  const i = Math.min(g.cols - 2, Math.floor(fx));
  const j = Math.min(g.rows - 2, Math.floor(fz));
  const tx = fx - i;
  const tz = fz - j;
  const at = (ii: number, jj: number) => g.data[jj * g.cols + ii] / 100;
  return (at(i, j) * (1 - tx) + at(i + 1, j) * tx) * (1 - tz) + (at(i, j + 1) * (1 - tx) + at(i + 1, j + 1) * tx) * tz;
}

/**
 * Monta a caverna: escolhe a direção da rampa (para o lado onde o terreno sobe, ou seja, para dentro do morro),
 * põe a sala no fim da rampa, e rebaixa o mapa de alturas ao longo da rampa. Rebaixar nunca sobe o chão.
 */
export function buildCave(g: CaveGrid): { cave: CaveLayout; tiles: TunnelModule[]; data: number[] } {
  const mx = CAVE_MOUTH.x;
  const mz = CAVE_MOUTH.z;
  const top = sampleGrid(g, mx, mz);

  // Direção: a que mais sobe nos primeiros 6 m (a sala fica no morro, sob o teto de rocha).
  let best = { ang: 0, rise: -Infinity };
  for (let k = 0; k < 16; k++) {
    const ang = (k / 16) * Math.PI * 2;
    const rise = sampleGrid(g, mx + Math.sin(ang) * 6, mz + Math.cos(ang) * 6) - top;
    if (rise > best.rise) best = { ang, rise };
  }
  const ux = Math.sin(best.ang);
  const uz = Math.cos(best.ang);
  const yaw = best.ang; // tunnelLocal: lz = dx·sin(yaw) + dz·cos(yaw) → o comprimento segue (sin, cos)
  const vx = Math.cos(yaw);
  const vz = -Math.sin(yaw);
  const floor = top - RAMP_DROP;

  // Sala: módulos de túnel a partir da ponta da rampa, de modo que o primeiro começa onde a rampa termina.
  const tiles: TunnelModule[] = [];
  const ex = mx + ux * RAMP_LENGTH;
  const ez = mz + uz * RAMP_LENGTH;
  for (let i = 0; i < ROOM_ROWS; i++) {
    for (let j = -(ROOM_COLS - 1) / 2; j <= (ROOM_COLS - 1) / 2; j++) {
      const along = 1 + i * TUNNEL_LENGTH;
      const across = j * TILE_WIDTH;
      tiles.push({
        x: ex + ux * along + vx * across,
        z: ez + uz * along + vz * across,
        y: floor,
        yaw,
      });
    }
  }

  // Rebaixa o mapa ao longo da rampa: na boca, o chão da superfície; na sala, o piso. Só baixa, nunca sobe.
  const data = g.data.slice();
  const reach = RAMP_LENGTH + 2;
  const i0 = Math.max(0, Math.floor((mx - reach - g.minX) / g.cell));
  const i1 = Math.min(g.cols - 1, Math.ceil((mx + reach - g.minX) / g.cell));
  const j0 = Math.max(0, Math.floor((mz - reach - g.minZ) / g.cell));
  const j1 = Math.min(g.rows - 1, Math.ceil((mz + reach - g.minZ) / g.cell));
  for (let j = j0; j <= j1; j++) {
    for (let i = i0; i <= i1; i++) {
      const px = g.minX + i * g.cell - mx;
      const pz = g.minZ + j * g.cell - mz;
      const along = px * ux + pz * uz;
      const across = px * vx + pz * vz;
      if (along < -1 || along > RAMP_LENGTH || Math.abs(across) > CAVE_RAMP_HALF_WIDTH) continue;
      const t = Math.min(1, Math.max(0, along / RAMP_LENGTH));
      const target = (top + (floor - top) * t) * 100;
      const k = j * g.cols + i;
      if (target < data[k]) data[k] = Math.round(target);
    }
  }

  return {
    cave: { x: mx, z: mz, yaw, length: RAMP_LENGTH, halfWidth: CAVE_RAMP_HALF_WIDTH, drop: RAMP_DROP },
    tiles,
    data,
  };
}
