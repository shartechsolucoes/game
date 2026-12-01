// Para onde a água corre na Camada 2. Servidor (física) e cliente (desenho) calculam igual a partir do mesmo mapa,
// então o rio que se vê é o mesmo rio que atrasa o jogador.

import {
  FALL_MIN_DROP,
  LAKE_BANK,
  LAKE_LEVEL_PERCENTILE,
  LAKE_MAX_DEPTH,
  LAKE_MIN_DEPTH,
  LAKE_MIN_POINTS,
  LAKE_STEP,
  POND_MIN_DEPTH,
  RIVER_BANK_MAX_RISE,
  RIVER_CURRENT_SPEED,
  RIVER_MAX_RISE,
  RIVER_MIN_DROP,
  RIVER_MIN_SOURCE,
  RIVER_WIDE_SOURCE,
  RIVER_BED_DEPTH,
  WATER_CALM_STRENGTH,
  WATER_DEPTH,
  WATER_FULL_FLOW_SLOPE,
} from './constants.ts';
import type { Heightmap, LakeMap, LevelLayout } from './level.ts';
import { groundHeight, seaWaterOf, terrainBumpAt } from './terrain.ts';
import { simWaterCurrentAt, simWaterSurfaceAt } from './waterSim.ts';

/** Lago ou trecho original pintado de água no mapa. */
export const WATER_POOL = 1;
/** Rio: chão seco por onde a água desce depois de sair de um lago. */
export const WATER_RIVER = 2;

export interface WaterFlow {
  /** Tipo de água em cada ponto da grade: 0 seco, WATER_POOL ou WATER_RIVER. */
  kind: Uint8Array;
  /** Nível plano (m) de cada ponto de lago; NaN onde a água segue o chão ou não há água. */
  level: Float32Array;
  /** Metros que faltam até o fim da correnteza; diminui rio abaixo, então dá o sentido da animação. */
  downstream: Float32Array;
  /** Força da correnteza em cada ponto: de WATER_CALM_STRENGTH (lago parado) a 1. */
  strength: Float32Array;
  /** Velocidade (m/s) da correnteza em cada ponto, para onde a água desce. Zero em lago parado. */
  currentX: Float32Array;
  currentZ: Float32Array;
  /**
   * Nível (m) da lâmina do rio em cada ponto de rio: o mesmo em toda a largura da seção (pontos com a mesma distância
   * até o fim da correnteza), igual ao do ponto mais baixo dela mais a lâmina. NaN fora de rio e em lago.
   * Sem isso a água seguia o chão de cada ponto e subia as margens, só um pedaço, sem o resto do rio.
   */
  riverLevel: Float32Array;
  /** 1 nos pontos de rio onde o leito é cavado (trecho de pouca inclinação), 0 nos demais; o terreno interpola entre eles. */
  bed: Float32Array;
  /** Pontos em que a água cai da beira da ilha; (dirX, dirZ) aponta para fora. */
  falls: {
    x: number;
    y: number;
    z: number;
    dirX: number;
    dirZ: number;
    /** largura (m) do rio na beira */ width: number;
    /** Camada 1: altura (m) da queda até o mar ou o lago de baixo. Sem valor, a água some lá embaixo (beira da ilha). */
    drop?: number;
  }[];
}

/** Fila de prioridade simples por altura; o índice desempata para o resultado ser igual em toda máquina. */
class PointHeap {
  private items: number[] = [];
  private height: Float32Array;
  constructor(height: Float32Array) {
    this.height = height;
  }
  get size() {
    return this.items.length;
  }
  private before(a: number, b: number) {
    return this.height[a] < this.height[b] || (this.height[a] === this.height[b] && a < b);
  }
  push(k: number) {
    const q = this.items;
    let i = q.length;
    q.push(k);
    while (i > 0) {
      const up = (i - 1) >> 1;
      if (!this.before(k, q[up])) break;
      q[i] = q[up];
      i = up;
    }
    q[i] = k;
  }
  pop(): number {
    const q = this.items;
    const top = q[0];
    const last = q.pop()!;
    const n = q.length;
    if (n) {
      let i = 0;
      for (;;) {
        let child = 2 * i + 1;
        if (child >= n) break;
        if (child + 1 < n && this.before(q[child + 1], q[child])) child++;
        if (!this.before(q[child], last)) break;
        q[i] = q[child];
        i = child;
      }
      q[i] = last;
    }
    return top;
  }
}

/** Altura final (m) de cada ponto da grade: o dado mais os ajustes do editor, que só somam dentro do raio de cada um. */
function gridHeights(hm: Heightmap, data: number[], terrain: LevelLayout['terrain']): Float32Array {
  const { cols, rows, cell, minX, minZ } = hm;
  const height = new Float32Array(cols * rows);
  for (let k = 0; k < height.length; k++) height[k] = data[k] / 100;
  for (const bump of terrain ?? []) {
    const one = { terrain: [bump] };
    const i0 = Math.max(0, Math.floor((bump.x - bump.radius - minX) / cell));
    const i1 = Math.min(cols - 1, Math.ceil((bump.x + bump.radius - minX) / cell));
    const j0 = Math.max(0, Math.floor((bump.z - bump.radius - minZ) / cell));
    const j1 = Math.min(rows - 1, Math.ceil((bump.z + bump.radius - minZ) / cell));
    for (let j = j0; j <= j1; j++) {
      for (let i = i0; i <= i1; i++) height[j * cols + i] += terrainBumpAt(one, minX + i * cell, minZ + j * cell);
    }
  }
  return height;
}

/**
 * Inundação a partir das beiras da ilha: cada ponto ganha o vizinho para onde escoa e a altura até onde a água fica presa
 * ali (`filled`). Maior que o chão é buraco: enche até esse nível e transborda pela saída mais baixa.
 */
function floodFromEdges(hm: Heightmap, height: Float32Array) {
  const { cols, rows, cell } = hm;
  const surface = hm.surface!;
  const count = cols * rows;
  const receiver = new Int32Array(count).fill(-1);
  const filled = new Float32Array(height);
  const downstream = new Float32Array(count);
  const visited = new Uint8Array(count);
  const heap = new PointHeap(filled);
  const eachNeighbor = (k: number, visit: (q: number, length: number) => void) => {
    const i = k % cols;
    const j = (k - i) / cols;
    for (let dj = -1; dj <= 1; dj++) {
      for (let di = -1; di <= 1; di++) {
        if ((di || dj) && i + di >= 0 && i + di < cols && j + dj >= 0 && j + dj < rows) {
          visit((j + dj) * cols + i + di, di && dj ? cell * Math.SQRT2 : cell);
        }
      }
    }
  };
  for (let k = 0; k < count; k++) {
    if (surface[k] === '.') continue;
    const i = k % cols;
    const j = (k - i) / cols;
    let edge = i === 0 || j === 0 || i === cols - 1 || j === rows - 1;
    if (!edge) {
      eachNeighbor(k, (q) => {
        if (surface[q] === '.') edge = true;
      });
    }
    if (edge) {
      visited[k] = 1;
      heap.push(k);
    }
  }
  const order: number[] = [];
  while (heap.size) {
    const k = heap.pop();
    order.push(k);
    eachNeighbor(k, (q, length) => {
      if (visited[q] || surface[q] === '.') return;
      visited[q] = 1;
      receiver[q] = k;
      filled[q] = Math.max(height[q], filled[k]);
      downstream[q] = downstream[k] + length;
      heap.push(q);
    });
  }
  return { receiver, filled, downstream, order, eachNeighbor };
}

/**
 * Deixa cada lago horizontal e espalha a água pelo chão mais baixo em volta. O nível sai das alturas do próprio lago:
 * o raso é escavado e o que está muito acima vira terra seca. Chão abaixo do nível enche se for um buraco fechado; se a
 * água tiver por onde sair, ela desce e enche os buracos do caminho até o nível de cada um. Roda ao montar o mapa, igual
 * no servidor e no cliente.
 */
export function flattenLakes(
  hm: Heightmap,
  data: number[],
  terrain: LevelLayout['terrain'],
  /** Metros somados ao nível de cada lago (Camada 1: LAYER1_LAKE_RAISE). */
  raise = 0,
): { data: number[]; lakes: LakeMap } {
  const { cols, rows } = hm;
  const surface = hm.surface ?? '';
  const count = cols * rows;
  const level = new Float32Array(count).fill(NaN);
  const dried = new Uint8Array(count);
  if (!surface) return { data, lakes: { level, dried } };
  const out = data.slice();
  const height = gridHeights(hm, data, terrain);
  const isPool = (k: number) => surface[k] === 'w' || surface[k] === 'W';
  const eachNeighbor = (k: number, visit: (q: number) => void) => {
    const i = k % cols;
    const j = (k - i) / cols;
    for (let dj = -1; dj <= 1; dj++) {
      for (let di = -1; di <= 1; di++) {
        if ((di || dj) && i + di >= 0 && i + di < cols && j + dj >= 0 && j + dj < rows) visit((j + dj) * cols + i + di);
      }
    }
  };

  const seen = new Uint8Array(count);
  let spill: ArrayLike<number> | undefined;
  for (let start = 0; start < count; start++) {
    if (!isPool(start) || seen[start]) continue;
    const body = [start];
    seen[start] = 1;
    for (let n = 0; n < body.length; n++) {
      const k = body[n];
      eachNeighbor(k, (q) => {
        if (seen[q] || !isPool(q) || Math.abs(height[q] - height[k]) >= LAKE_STEP) return;
        seen[q] = 1;
        body.push(q);
      });
    }
    if (body.length < LAKE_MIN_POINTS) {
      // Mancha pequena: na Camada 1 é nascente (ver computeWaterFlow), que corre num canal e não enche baixadas.
      continue;
    }
    const sorted = body.map((k) => height[k]).sort((a, b) => a - b);
    const base = sorted[Math.floor(sorted.length * LAKE_LEVEL_PERCENTILE)];
    let lake = base + raise;
    if (raise > 0) {
      // Não passa do ponto em que o buraco transborda: acima dele a água não se espalharia (ver fill).
      spill ??= floodFromEdges(hm, height).filled;
      let hold = Infinity;
      for (const k of body) hold = Math.min(hold, spill[k]);
      lake = Math.max(base, Math.min(lake, hold));
    }
    for (const k of body) {
      if (height[k] > lake + LAKE_BANK) {
        dried[k] = 1;
        continue;
      }
      level[k] = lake;
      const bed = Math.min(lake - LAKE_MIN_DEPTH, Math.max(lake - LAKE_MAX_DEPTH, height[k]));
      out[k] = data[k] + (bed - height[k]) * 100;
      height[k] = bed;
    }
  }

  // Espalha: a partir de cada ponto de lago, entra em todo chão mais baixo que o nível.
  const { receiver, filled } = floodFromEdges(hm, height);
  const isDryGround = (q: number) => surface[q] !== '.' && Number.isNaN(level[q]) && (!isPool(q) || dried[q] === 1);
  /** Enche um buraco inteiro até `lake` a partir de um ponto; devolve os pontos novos, que também podem transbordar. */
  const fill = (from: number[], lake: number) => {
    const queue = from;
    while (queue.length) {
      const k = queue.pop()!;
      eachNeighbor(k, (q) => {
        if (!isDryGround(q) || height[q] >= lake || filled[q] < lake - 0.005) return;
        level[q] = lake;
        queue.push(q);
      });
    }
  };
  const lakePoints: number[] = [];
  for (let k = 0; k < count; k++) if (!Number.isNaN(level[k])) lakePoints.push(k);
  for (const k of lakePoints) fill([k], level[k]);

  // O chão baixo que não segura a água vira caminho dela: desce até outra água ou a beira, enchendo os buracos no trajeto.
  const walked = new Uint8Array(count);
  const walk = (q: number) => {
    for (let p = q; p >= 0 && !walked[p] && isDryGround(p); p = receiver[p]) {
      walked[p] = 1;
      if (filled[p] - height[p] < POND_MIN_DEPTH) continue;
      level[p] = filled[p];
      fill([p], filled[p]);
    }
  };
  for (let k = 0; k < count; k++) {
    if (Number.isNaN(level[k])) continue;
    eachNeighbor(k, (q) => {
      if (isDryGround(q) && height[q] < level[k]) walk(q);
    });
  }

  // Sem nado, o fundo não pode passar dos olhos do jogador.
  for (let k = 0; k < count; k++) {
    if (Number.isNaN(level[k]) || height[k] >= level[k] - LAKE_MAX_DEPTH) continue;
    out[k] += (level[k] - LAKE_MAX_DEPTH - height[k]) * 100;
  }
  return { data: out, lakes: { level, dried } };
}

/** Calcula rios e correnteza a partir do relevo. Toda água desce até a beira da ilha pelo caminho mais baixo. */
function computeWaterFlow(level: LevelLayout, hm: Heightmap): WaterFlow {
  const { cols, rows, cell, minX, minZ } = hm;
  const surface = hm.surface!;
  const count = cols * rows;
  const solid = (k: number) => surface[k] !== '.';
  /** Recorte da água da Camada 1: o vazio dele é mar ou vale cheio, não a beira de uma ilha suspensa. */
  const layer1 = hm === level.heightmap?.water;
  const lakeLevel = hm.lakes?.level ?? new Float32Array(count).fill(NaN);
  // Só lago de verdade (bacia que segura água, com nível) é água parada. Mancha pintada de água que não forma lago
  // (encosta, pingo, chão seco demais) não vira água: água sem origem ligada não brota da pedra.
  const isPool = (k: number) => !Number.isNaN(lakeLevel[k]);
  const height = gridHeights(hm, hm.data, level.terrain);
  const { receiver, downstream, order, eachNeighbor: neighbors } = floodFromEdges(hm, height);

  // Quantos pontos de água escoam por cada ponto: separa um rio de verdade de um pingo na margem do lago.
  // Também guarda a água mais alta entre eles: um lago com margem irregular transborda mesmo saindo de um ponto raso.
  const source = new Int32Array(count);
  const waterTop = new Float32Array(count).fill(-Infinity);
  for (let n = order.length - 1; n >= 0; n--) {
    const k = order[n];
    if (isPool(k)) {
      source[k]++;
      waterTop[k] = Math.max(waterTop[k], Number.isNaN(lakeLevel[k]) ? height[k] : lakeLevel[k]);
    }
    const next = receiver[k];
    if (next >= 0) {
      source[next] += source[k];
      waterTop[next] = Math.max(waterTop[next], waterTop[k]);
    }
  }

  const kind = new Uint8Array(count);
  for (let k = 0; k < count; k++) if (isPool(k)) kind[k] = WATER_POOL;

  // Cada saída de lago segue morro abaixo até outra água ou a beira. Se a margem é alta demais, o lago fica fechado.
  const outflowing = new Uint8Array(count);
  // Nível da água que chega a cada ponto de rio vindo do lago que transborda (ou do trecho de cima).
  const inLevel = new Float32Array(count).fill(-Infinity);
  const fallPoints = new Set<number>();
  for (let k = 0; k < count; k++) {
    const next = receiver[k];
    if (!isPool(k) || next < 0 || isPool(next) || source[k] < RIVER_MIN_SOURCE) continue;
    const path: number[] = [];
    let highest = height[k];
    let end = next;
    for (; end >= 0 && !isPool(end); end = receiver[end]) {
      path.push(end);
      highest = Math.max(highest, height[end]);
    }
    const last = path[path.length - 1];
    if (highest - waterTop[k] > RIVER_MAX_RISE || highest - height[last] < RIVER_MIN_DROP) continue;
    outflowing[k] = 1;
    inLevel[path[0]] = Math.max(inLevel[path[0]], lakeLevel[k]);
    for (const p of path) {
      kind[p] = WATER_RIVER;
      outflowing[p] = 1;
    }
    if (end < 0) fallPoints.add(last);
  }

  // Lago com chão mais baixo ao lado transborda por ali, por menor que seja: a água nunca para na beira de um degrau.
  for (let k = 0; k < count; k++) {
    if (Number.isNaN(lakeLevel[k])) continue;
    const starts: number[] = [];
    neighbors(k, (q) => {
      if (solid(q) && !isPool(q) && height[q] < lakeLevel[k]) starts.push(q);
    });
    const next = receiver[k];
    if (next >= 0 && !isPool(next) && height[next] <= lakeLevel[k] + 0.02) starts.push(next);
    for (const start of starts) {
      outflowing[k] = 1;
      inLevel[start] = Math.max(inLevel[start], lakeLevel[k]);
      let p = start;
      let last = start;
      for (; p >= 0 && !isPool(p) && kind[p] !== WATER_RIVER; p = receiver[p]) {
        kind[p] = WATER_RIVER;
        outflowing[p] = 1;
        last = p;
      }
      if (p < 0) fallPoints.add(last);
    }
  }

  // Camada 1: água pintada em encosta ou valeta (que não segura lago) é nascente: dali o rio desce até outra
  // água, o mar ou a beira. Na Camada 2 a regra continua: mancha sem lago vira terra.
  if (layer1) {
    for (let k = 0; k < count; k++) {
      if (surface[k] !== 'w' || isPool(k)) continue;
      inLevel[k] = Math.max(inLevel[k], height[k] + WATER_DEPTH);
      let p = k;
      let last = k;
      for (; p >= 0 && !isPool(p) && (p === k || kind[p] !== WATER_RIVER); p = receiver[p]) {
        kind[p] = WATER_RIVER;
        outflowing[p] = 1;
        last = p;
      }
      if (p < 0) fallPoints.add(last);
    }
  }

  // Sentido da queda: para longe do chão, na média dos vizinhos vazios.
  const falls: WaterFlow['falls'] = [];
  const fallNodes: number[] = [];
  for (const k of fallPoints) {
    const i = k % cols;
    const j = (k - i) / cols;
    let dirX = 0;
    let dirZ = 0;
    for (let dj = -1; dj <= 1; dj++) {
      for (let di = -1; di <= 1; di++) {
        const outside = i + di < 0 || i + di >= cols || j + dj < 0 || j + dj >= rows;
        if (outside || !solid((j + dj) * cols + i + di)) {
          dirX += di;
          dirZ += dj;
        }
      }
    }
    const length = Math.hypot(dirX, dirZ);
    if (length) {
      falls.push({
        x: minX + i * cell,
        y: height[k],
        z: minZ + j * cell,
        dirX: dirX / length,
        dirZ: dirZ / length,
        width: cell,
      });
      fallNodes.push(k);
    }
  }

  // Nível da água rio abaixo. Nasce no nível do lago que transborda e só desce: em cada ponto vale o menor entre o que
  // chega de cima e o chão mais a lâmina. Assim a água nunca fica mais alta que a sua origem nem aparece sem ela.
  // Processa de cima para baixo: a ordem da inundação põe cada ponto antes dos que escoam por ele, então ao contrário.
  const riverLevel = new Float32Array(count).fill(NaN);
  for (let n = order.length - 1; n >= 0; n--) {
    const k = order[n];
    if (kind[k] !== WATER_RIVER) continue;
    const own = height[k] + WATER_DEPTH;
    // Nunca abaixo do chão: numa lombada rasa (menos que POND_MIN_DEPTH) o rio passa por cima, não por dentro dela.
    // O nível só desce. Onde o chão sobe acima dele (lombada no caminho), a Camada 1 cava o canal (ver `bed`).
    const lvl = inLevel[k] === -Infinity ? own : Math.min(inLevel[k], own);
    riverLevel[k] = lvl;
    const next = receiver[k];
    if (next >= 0 && kind[next] === WATER_RIVER) inLevel[next] = Math.max(inLevel[next], lvl);
  }
  for (let n = 0; n < falls.length; n++) {
    const lvl = riverLevel[fallNodes[n]];
    if (!Number.isNaN(lvl)) falls[n].y = lvl;
    // Largura do rio na beira: pontos molhados seguidos para os dois lados, de través à queda.
    const fall = falls[n];
    const ci = Math.round((fall.x - minX) / cell);
    const cj = Math.round((fall.z - minZ) / cell);
    let across = 1;
    for (const side of [1, -1]) {
      for (let s = 1; s <= 8; s++) {
        const ii = ci + Math.round(-fall.dirZ * side * s);
        const jj = cj + Math.round(fall.dirX * side * s);
        if (ii < 0 || jj < 0 || ii >= cols || jj >= rows || !kind[jj * cols + ii]) break;
        across++;
      }
    }
    fall.width = Math.min(8, Math.max(1.5, across * cell));
  }
  // Camada 1: o vazio em volta da grade da água é o mar ou um vale cheio, com nível conhecido. A queda vai só até a
  // água de baixo; o rio que já chega quase no nível dela só deságua (antes a cortina de 26 m atravessava o lago).
  if (layer1) {
    const full = level.heightmap!;
    const below = seaWaterOf(level);
    const offI = Math.round((minX - full.minX) / cell);
    const offJ = Math.round((minZ - full.minZ) / cell);
    for (let n = falls.length - 1; n >= 0; n--) {
      const k = fallNodes[n];
      let top = -Infinity;
      neighbors(k, (q) => {
        if (solid(q) || !below) return;
        const qi = q % cols;
        const fi = qi + offI;
        const fj = (q - qi) / cols + offJ;
        if (fi >= 0 && fj >= 0 && fi < full.cols && fj < full.rows) {
          const lvl = below[fj * full.cols + fi];
          if (!Number.isNaN(lvl)) top = Math.max(top, lvl);
        }
      });
      const drop = falls[n].y - top;
      if (drop >= FALL_MIN_DROP && drop < Infinity) falls[n].drop = drop;
      else falls.splice(n, 1);
    }
    falls.splice(0, falls.length, ...mergeFalls(falls));
  }

  // Alarga o rio pelas margens que não sobem demais; rios com mais água ficam mais largos.
  // A margem ganha o nível do rio e só molha se o chão está abaixo dele: água não sobe encosta.
  const channel: number[] = [];
  for (let k = 0; k < count; k++) if (kind[k] === WATER_RIVER) channel.push(k);
  for (const k of channel) {
    const reach = (from: number) =>
      neighbors(from, (q) => {
        if (!solid(q) || kind[q] || height[q] - height[k] > RIVER_BANK_MAX_RISE || height[q] >= riverLevel[k] - 0.02)
          return;
        kind[q] = WATER_RIVER;
        riverLevel[q] = riverLevel[k];
        downstream[q] = downstream[k];
      });
    reach(k);
    if (source[k] >= RIVER_WIDE_SOURCE) {
      neighbors(k, (q) => {
        if (kind[q] === WATER_RIVER) reach(q);
      });
    }
  }

  // Força: inclinação até o ponto seguinte. Lago fechado fica calmo; o que está saindo para um rio corre com tudo.
  const strength = new Float32Array(count);
  for (let k = 0; k < count; k++) {
    if (!kind[k]) continue;
    const next = receiver[k];
    const slope = next >= 0 ? (height[k] - height[next]) / Math.max(0.01, downstream[k] - downstream[next]) : 0;
    const sloped = Number.isNaN(lakeLevel[k]) ? Math.min(1, Math.max(0, slope) / WATER_FULL_FLOW_SLOPE) : 0;
    const flow = kind[k] === WATER_RIVER || outflowing[k] ? 1 : sloped;
    strength[k] = Math.max(WATER_CALM_STRENGTH, flow);
  }

  // A água não tem degraus: mistura com os vizinhos molhados para as ondas e a força mudarem aos poucos.
  for (let pass = 0; pass < 4; pass++) {
    const nextDownstream = downstream.slice();
    const nextStrength = strength.slice();
    for (let k = 0; k < count; k++) {
      if (!kind[k]) continue;
      let sumD = downstream[k];
      let sumS = strength[k];
      let n = 1;
      neighbors(k, (q) => {
        if (!kind[q]) return;
        sumD += downstream[q];
        sumS += strength[q];
        n++;
      });
      nextDownstream[k] = sumD / n;
      nextStrength[k] = sumS / n;
    }
    downstream.set(nextDownstream);
    strength.set(nextStrength);
  }
  // Correnteza: desce o gradiente de `downstream` (já suavizado), com a velocidade proporcional à força.
  const currentX = new Float32Array(count);
  const currentZ = new Float32Array(count);
  for (let k = 0; k < count; k++) {
    if (!kind[k]) continue;
    const i = k % cols;
    const j = (k - i) / cols;
    const along = (q: number, inside: boolean) => (inside && kind[q] ? downstream[q] : downstream[k]);
    const gx = along(k + 1, i < cols - 1) - along(k - 1, i > 0);
    const gz = along(k + cols, j < rows - 1) - along(k - cols, j > 0);
    const length = Math.hypot(gx, gz);
    if (!length) continue;
    const speed = (RIVER_CURRENT_SPEED * (strength[k] - WATER_CALM_STRENGTH)) / (1 - WATER_CALM_STRENGTH);
    currentX[k] = (-gx / length) * speed;
    currentZ[k] = (-gz / length) * speed;
  }
  // Leito cavado: só onde o rio corre em chão quase plano (cascata fica como está, é encosta).
  const bed = new Float32Array(count);
  for (let k = 0; k < count; k++) {
    if (!kind[k] || !Number.isNaN(lakeLevel[k])) continue;
    const i = k % cols;
    const j = (k - i) / cols;
    let step = 0;
    for (let dj = -1; dj <= 1; dj++) {
      for (let di = -1; di <= 1; di++) {
        const ii = i + di;
        const jj = j + dj;
        if ((!di && !dj) || ii < 0 || jj < 0 || ii >= cols || jj >= rows) continue;
        step = Math.max(step, Math.abs(height[k] - height[jj * cols + ii]));
      }
    }
    bed[k] = step < RIVER_BED_MAX_STEP ? (layer1 ? LAYER1_BED_SCALE : 1) : 0;
    // Camada 1: o rio corta o chão que fica acima do nível dele, até ficar LAYER1_CHANNEL_WATER m de água no canal.
    // Assim ele atravessa a lombada num canal, em vez de alagar a baixada inteira atrás dela.
    if (layer1 && kind[k] === WATER_RIVER && !Number.isNaN(riverLevel[k])) {
      const cut = height[k] - riverLevel[k] + LAYER1_CHANNEL_WATER;
      if (cut > 0) bed[k] = Math.max(bed[k], cut / RIVER_BED_DEPTH);
    }
  }
  // Camada 1: o leito também afunda um pouco nos pontos secos ao lado, e o rio corre numa vala de verdade, com a
  // lâmina abaixo da grama, em vez de uma faixa deitada por cima do campo.
  if (layer1) {
    const side = new Float32Array(count);
    for (let k = 0; k < count; k++) {
      if (!bed[k]) continue;
      neighbors(k, (q) => {
        if (!kind[q]) side[q] = Math.max(side[q], LAYER1_BED_SIDE, bed[k] * LAYER1_BED_SIDE_SHARE);
      });
    }
    for (let k = 0; k < count; k++) if (side[k] > bed[k]) bed[k] = side[k];
  }
  return { kind, level: lakeLevel, downstream, strength, currentX, currentZ, riverLevel, bed, falls };
}

/** Camada 1: leito do rio em múltiplos de RIVER_BED_DEPTH, no meio (0,45 m) e nos pontos secos ao lado (0,15 m). */
const LAYER1_BED_SCALE = 4.5;
const LAYER1_BED_SIDE = 1.5;
/** Camada 1: nos pontos ao lado de um canal fundo, o leito desce esta fração do meio (barranco em rampa, não fenda). */
const LAYER1_BED_SIDE_SHARE = 0.45;
/** Camada 1: água (m) que fica no canal cavado pelo rio. */
const LAYER1_CHANNEL_WATER = 0.45;
/** Desnível máximo (m) para um vizinho em que o leito do rio ainda é cavado. */
const RIVER_BED_MAX_STEP = 0.5;
/** Quedas a menos que isto (m) uma da outra, caindo para o mesmo lado, viram uma cortina só. */
const FALL_MERGE_DISTANCE = 2.5;
/** Largura máxima (m) da cortina juntada. */
const FALL_MERGE_MAX_WIDTH = 10;

/**
 * Junta as quedas vizinhas que caem para o mesmo lado (Camada 1): água larga que transborda pela margem gerava uma
 * cortina por ponto da beira, dezenas sobrepostas. Cada grupo vira uma cortina com a largura somada de través. O
 * grupo só aceita quedas parecidas com a primeira dele (cerca de 30°): numa margem curva saem algumas cortinas que
 * acompanham a curva, em vez de uma reta só.
 */
function mergeFalls(falls: WaterFlow['falls']): WaterFlow['falls'] {
  const sorted = falls.slice().sort((a, b) => Math.atan2(a.dirX, a.dirZ) - Math.atan2(b.dirX, b.dirZ));
  const groups: WaterFlow['falls'][] = [];
  for (const f of sorted) {
    const group = groups.find(
      (g) =>
        g[0].dirX * f.dirX + g[0].dirZ * f.dirZ > 0.85 &&
        g.some((m) => Math.hypot(m.x - f.x, m.z - f.z) < FALL_MERGE_DISTANCE),
    );
    if (group) group.push(f);
    else groups.push([f]);
  }
  const out: WaterFlow['falls'] = [];
  for (const group of groups) {
    if (group.length === 1) {
      out.push(group[0]);
      continue;
    }
    let x = 0;
    let y = 0;
    let z = 0;
    let dx = 0;
    let dz = 0;
    let bottom = 0;
    for (const f of group) {
      x += f.x / group.length;
      y += f.y / group.length;
      z += f.z / group.length;
      dx += f.dirX;
      dz += f.dirZ;
      bottom += (f.y - (f.drop ?? 0)) / group.length;
    }
    const len = Math.hypot(dx, dz) || 1;
    const dirX = dx / len;
    const dirZ = dz / len;
    // Extensão de través à queda (a mesma direção do lado da cortina em createWater): de um ponto da beira ao outro,
    // mais meio metro de cada lado. A largura de cada ponto é a do rio inteiro, e somá-la alargava demais.
    let lo = Infinity;
    let hi = -Infinity;
    for (const f of group) {
      const side = (f.x - x) * -dirZ + (f.z - z) * dirX;
      lo = Math.min(lo, side);
      hi = Math.max(hi, side);
    }
    const mid = (lo + hi) / 2;
    if (y - bottom < FALL_MIN_DROP) continue;
    out.push({
      x: x - dirZ * mid,
      y,
      z: z + dirX * mid,
      dirX,
      dirZ,
      width: Math.min(FALL_MERGE_MAX_WIDTH, Math.max(1.5, hi - lo + 1)),
      drop: y - bottom,
    });
  }
  return out;
}

/**
 * Grade em que a água é calculada: o recorte da água da Camada 1 (`heightmap.water`) ou o próprio mapa nas camadas
 * que têm tipo de chão. Os índices de waterFlow seguem esta grade.
 */
export function waterGrid(level: LevelLayout): Heightmap | undefined {
  const hm = level.heightmap;
  if (hm?.water) return hm.water;
  return hm?.surface ? hm : undefined;
}

/** Quanto (m) o leito do rio está cavado em (x,z): interpolado entre os pontos da grade, então as margens descem suave. */
export function riverBedDepth(level: LevelLayout, x: number, z: number): number {
  const hm = waterGrid(level);
  if (!hm) return 0;
  const flow = waterFlow(level);
  if (!flow) return 0;
  const fx = (x - hm.minX) / hm.cell;
  const fz = (z - hm.minZ) / hm.cell;
  const i0 = Math.floor(fx);
  const j0 = Math.floor(fz);
  const tx = fx - i0;
  const tz = fz - j0;
  let sum = 0;
  for (let n = 0; n < 4; n++) {
    const i = i0 + (n & 1);
    const j = j0 + (n >> 1);
    if (i < 0 || j < 0 || i >= hm.cols || j >= hm.rows) continue;
    sum += flow.bed[j * hm.cols + i] * ((n & 1 ? tx : 1 - tx) * (n >> 1 ? tz : 1 - tz));
  }
  return RIVER_BED_DEPTH * sum;
}

/**
 * Altura da lâmina do rio em (x,z): o nível da água (interpolado entre os pontos molhados vizinhos, lagos incluídos).
 * O visual e a física usam esta mesma conta.
 */
export function riverSurfaceAt(level: LevelLayout, flow: WaterFlow, x: number, z: number): number {
  const hm = waterGrid(level)!;
  const fx = (x - hm.minX) / hm.cell;
  const fz = (z - hm.minZ) / hm.cell;
  const i0 = Math.floor(fx);
  const j0 = Math.floor(fz);
  const tx = fx - i0;
  const tz = fz - j0;
  let sum = 0;
  let weight = 0;
  for (let n = 0; n < 4; n++) {
    const i = i0 + (n & 1);
    const j = j0 + (n >> 1);
    if (i < 0 || j < 0 || i >= hm.cols || j >= hm.rows) continue;
    const k = j * hm.cols + i;
    if (!flow.kind[k]) continue;
    const w = (n & 1 ? tx : 1 - tx) * (n >> 1 ? tz : 1 - tz);
    sum += w * (Number.isNaN(flow.level[k]) ? flow.riverLevel[k] : flow.level[k]);
    weight += w;
  }
  return weight < 1e-6 ? groundHeight(level, x, z) + WATER_DEPTH : sum / weight;
}

const flowCache = new WeakMap<
  Heightmap,
  { surface: string; data: number[]; terrain: LevelLayout['terrain']; flow: WaterFlow }
>();

/** Rios e correnteza do mapa, ou undefined se a camada não tem água. Só recalcula quando o editor muda o terreno. */
export function waterFlow(level: LevelLayout): WaterFlow | undefined {
  const hm = waterGrid(level);
  // Camada 1: rios e lagos vêm da simulação (waterSim.ts), não do cálculo fixo.
  if (!hm || hm === level.heightmap?.water) return undefined;
  const cached = flowCache.get(hm);
  if (cached && cached.surface === hm.surface && cached.data === hm.data && cached.terrain === level.terrain)
    return cached.flow;
  const flow = computeWaterFlow(level, hm);
  flowCache.set(hm, { surface: hm.surface ?? '', data: hm.data, terrain: level.terrain, flow });
  return flow;
}

/** Guarda rios já calculados à parte (o servidor calcula numa thread): a física do nível não refaz a conta. */
export function primeWaterFlow(level: LevelLayout, flow: WaterFlow): void {
  const hm = waterGrid(level);
  if (hm) flowCache.set(hm, { surface: hm.surface ?? '', data: hm.data, terrain: level.terrain, flow });
}

/** Altura da superfície da água em (x,z), ou undefined se ali é seco: nível do lago, ou chão + lâmina em rios. */
export function waterSurfaceAt(level: LevelLayout, x: number, z: number): number | undefined {
  const sim = simWaterSurfaceAt(level, x, z);
  const inland = sim === null ? inlandWaterSurfaceAt(level, x, z) : sim;
  const sea = seaSurfaceAt(level, x, z);
  if (sea === undefined) return inland;
  return inland === undefined ? sea : Math.max(sea, inland);
}

/** Nível da água do mar ou de vale cheio em (x,z) (seaWater); a água rasa se atravessa a pé. */
function seaSurfaceAt(level: LevelLayout, x: number, z: number): number | undefined {
  const hm = level.heightmap;
  const sea = seaWaterOf(level);
  if (!hm || !sea) return undefined;
  const i = Math.round((x - hm.minX) / hm.cell);
  const j = Math.round((z - hm.minZ) / hm.cell);
  if (i < 0 || j < 0 || i >= hm.cols || j >= hm.rows) return undefined;
  const w = sea[j * hm.cols + i];
  return Number.isNaN(w) ? undefined : w;
}

function inlandWaterSurfaceAt(level: LevelLayout, x: number, z: number): number | undefined {
  const hm = waterGrid(level);
  if (!hm) return undefined;
  const i = Math.round((x - hm.minX) / hm.cell);
  const j = Math.round((z - hm.minZ) / hm.cell);
  if (i < 0 || j < 0 || i >= hm.cols || j >= hm.rows) return undefined;
  const flow = waterFlow(level)!;
  const k = j * hm.cols + i;
  if (!flow.kind[k]) return undefined;
  return Number.isNaN(flow.level[k]) ? riverSurfaceAt(level, flow, x, z) : flow.level[k];
}

/** Velocidade da correnteza em (x,z), ou null fora da água. */
export function waterCurrentAt(level: LevelLayout, x: number, z: number): { x: number; z: number } | null {
  const hm = waterGrid(level);
  if (!hm) return null;
  if (hm === level.heightmap?.water) return simWaterCurrentAt(level, x, z);
  const i = Math.round((x - hm.minX) / hm.cell);
  const j = Math.round((z - hm.minZ) / hm.cell);
  if (i < 0 || j < 0 || i >= hm.cols || j >= hm.rows) return null;
  const flow = waterFlow(level)!;
  const k = j * hm.cols + i;
  return flow.kind[k] ? { x: flow.currentX[k], z: flow.currentZ[k] } : null;
}
