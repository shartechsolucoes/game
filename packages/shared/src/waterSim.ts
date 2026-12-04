/**
 * Água simulada da Camada 1 (nascentes, rios e lagos que se formam sozinhos).
 *
 * Modelo de água rasa por "canos virtuais": a grade do recorte da água (`heightmap.water`) guarda quanta água tem em
 * cada ponto (`depth`, m) e quanto passa para cada vizinho (fluxo, m³/s). A cada passo a água escorre para onde a
 * superfície (chão + água) é mais baixa, ganha embalo e perde um pouco por atrito. Assim ela desce o morro, enche o
 * buraco até transbordar, sobe atrás de uma represa até achar outra saída e entra no canal cavado.
 *
 * - Nascente: cada pincelada de Água solta uma vazão fixa (SPRING_FLOW, maior para pincelada maior).
 * - Mar e lagos de vale (seaWater) são o "ralo": ficam sempre no nível deles e engolem o que chega.
 * - Evaporação leve: a área molhada se ajusta à vazão (vazão pequena faz córrego, grande faz lago) e a película fina
 *   que escorreria pelo campo plano seca.
 *
 * O servidor simula (verdade) e manda as mudanças (encodeWaterSync); o cliente só aplica e desenha. A física do
 * jogador (waterSurfaceAt, waterCurrentAt) lê a água viva (`liveWater`) nos dois lados.
 */
import type { Heightmap, LevelLayout } from './level.ts';
import { seaWaterOf, shownWaterLevel } from './terrain.ts';

/** Gravidade (m/s²) da conta dos canos. */
const GRAVITY = 9.81;
/** Passo da simulação (s): estável com células de 0,75 m e água de até ~4 m. */
export const WATER_SIM_STEP = 0.05;
/** Quanto do fluxo sobra de um passo para o outro (embalo); abaixo de 1 tira as oscilações. */
const FLUX_KEEP = 0.985;
/** Vazão (m³/s) de uma nascente de raio 1 m; a pincelada de Água de raio r solta r vezes isso. */
export const SPRING_FLOW = 0.35;
/** Vazão máxima (m³/s) de uma pincelada só. */
const SPRING_FLOW_MAX = 2;
/** Evaporação (m/s): uma nascente de 0,35 m³/s sustenta ~7.000 m² de água. */
const EVAPORATION = 0.00005;
/** Abaixo desta lâmina (m) a água não escorre mais (tensão superficial): o campo plano não vira uma película. */
const FILM = 0.004;
/** A partir desta lâmina (m) o ponto conta como água para a física e o desenho. */
export const WATER_WET = 0.02;
/**
 * Lâmina (m) a partir da qual a física sente a água. Em chão plano a nascente se espalha numa película de 2 a 7 cm que
 * quase não aparece: sem este limite o jogador ficava lento e espirrava água num campo que parecia seco.
 */
export const WATER_FELT = 0.1;

/** Grade da simulação: o recorte da água da Camada 1, com o chão, os ralos e as nascentes. */
export interface WaterSimGrid {
  minX: number;
  minZ: number;
  cell: number;
  cols: number;
  rows: number;
  /** Chão (m) de cada ponto, com os cortes de rocha (num túnel, o chão do túnel). */
  ground: Float32Array;
  /** Rocha (m) acima do chão de cada ponto (teto do túnel), Infinity onde é céu: a superfície da física não passa dela. */
  ceil: Float32Array;
  /** Topo da rocha (m) sobre o túnel, Infinity onde não há: com o nível acima dele, a água cobre a rocha também. */
  roof: Float32Array;
  /** Nível fixo (m) do mar ou lago de vale no ponto; NaN onde não é ralo. */
  fixed: Float32Array;
  /** Nascentes: os pontos de cada pincelada de Água e a vazão (m³/s) dela. */
  sources: { cells: number[]; rate: number }[];
  /** Mesma grade no servidor e no cliente: a sincronização só vale entre grades com a mesma assinatura. */
  sig: string;
  /** Recorte de onde a grade saiu (para saber quando o relevo mudou). */
  box: Heightmap;
  /** Pinceladas de onde saíram as nascentes (para saber quando uma nascente foi posta ou tirada). */
  paint: LevelLayout['surfacePaint'];
}

/** A grade não vale mais para o nível: o relevo ou as nascentes mudaram. */
export function waterSimGridStale(grid: WaterSimGrid, level: LevelLayout): boolean {
  return grid.box !== level.heightmap?.water || grid.paint !== level.surfacePaint;
}

/** Monta a grade da simulação a partir do nível (só Camada 1 com água pintada). */
export function buildWaterSimGrid(level: LevelLayout): WaterSimGrid | undefined {
  const hm = level.heightmap;
  const box = hm?.water;
  if (!hm || !box || level.seaLevel === undefined) return undefined;
  const { cols, rows, cell, minX, minZ } = box;
  const count = cols * rows;
  const ground = new Float32Array(count);
  const fixed = new Float32Array(count).fill(NaN);
  const ceil = box.ceil ?? new Float32Array(count).fill(Infinity);
  const roof = box.roof ?? new Float32Array(count).fill(Infinity);
  const sea = seaWaterOf(level);
  const offI = Math.round((minX - hm.minX) / cell);
  const offJ = Math.round((minZ - hm.minZ) / cell);
  let sum = 0;
  for (let j = 0; j < rows; j++) {
    for (let i = 0; i < cols; i++) {
      const k = j * cols + i;
      ground[k] = box.data[k] / 100;
      sum += box.data[k];
      const fi = i + offI;
      const fj = j + offJ;
      if (sea && fi >= 0 && fj >= 0 && fi < hm.cols && fj < hm.rows) {
        const w = sea[fj * hm.cols + fi];
        if (!Number.isNaN(w)) fixed[k] = w;
      }
    }
  }
  const sources: WaterSimGrid['sources'] = [];
  for (const s of level.surfacePaint ?? []) {
    if (s.kind !== 'w') continue;
    const cells: number[] = [];
    const r = Math.max(s.radius, cell * 0.75);
    const i0 = Math.max(0, Math.floor((s.x - r - minX) / cell));
    const i1 = Math.min(cols - 1, Math.ceil((s.x + r - minX) / cell));
    const j0 = Math.max(0, Math.floor((s.z - r - minZ) / cell));
    const j1 = Math.min(rows - 1, Math.ceil((s.z + r - minZ) / cell));
    for (let j = j0; j <= j1; j++)
      for (let i = i0; i <= i1; i++)
        if (Math.hypot(minX + i * cell - s.x, minZ + j * cell - s.z) <= r && Number.isNaN(fixed[j * cols + i]))
          cells.push(j * cols + i);
    if (cells.length) sources.push({ cells, rate: Math.min(SPRING_FLOW_MAX, SPRING_FLOW * Math.max(1, s.radius)) });
  }
  const sig = `${minX},${minZ},${cols},${rows},${sum},${sources.map((s) => `${s.cells[0]}:${s.rate}`).join(';')}`;
  return { minX, minZ, cell, cols, rows, ground, ceil, roof, fixed, sources, sig, box, paint: level.surfacePaint };
}

/** Água viva (a que a física lê): a do servidor que simula, ou a que o cliente recebeu. */
export interface LiveWater {
  grid: WaterSimGrid;
  depth: Float32Array;
  vx: Float32Array;
  vz: Float32Array;
}

let live: LiveWater | undefined;

/** Passa a usar esta água na física (waterSurfaceAt, waterCurrentAt). */
export function setLiveWater(w: LiveWater | undefined): void {
  live = w;
}

export function getLiveWater(): LiveWater | undefined {
  return live;
}

/** Ponto da grade viva em (x,z), se a água viva é deste nível. */
function liveCell(level: LevelLayout, x: number, z: number): number {
  const w = live;
  if (!w || w.grid.box !== level.heightmap?.water) return -1;
  const g = w.grid;
  const i = Math.round((x - g.minX) / g.cell);
  const j = Math.round((z - g.minZ) / g.cell);
  if (i < 0 || j < 0 || i >= g.cols || j >= g.rows) return -1;
  return j * g.cols + i;
}

/**
 * Superfície da água simulada em (x,z), ou undefined se ali é seco ou o nível não tem água simulada. `null` quando o
 * nível tem simulação mas a água viva ainda não chegou (quem chama não deve cair na água antiga).
 */
export function simWaterSurfaceAt(level: LevelLayout, x: number, z: number): number | undefined | null {
  if (!level.heightmap?.water || level.seaLevel === undefined) return null;
  const k = liveCell(level, x, z);
  if (k < 0) return undefined;
  const w = live!;
  if (!Number.isNaN(w.grid.fixed[k])) return undefined; // mar e vale: seaSurfaceAt
  // Túnel cheio: a água corre como num cano, mas a superfície fica no teto (quem está em cima do morro não se molha).
  const g = w.grid;
  return w.depth[k] >= WATER_FELT ? shownWaterLevel(g.ground[k] + w.depth[k], g.ceil[k], g.roof[k]) : undefined;
}

/** Correnteza da água simulada em (x,z) (m/s), ou null se seco. */
export function simWaterCurrentAt(level: LevelLayout, x: number, z: number): { x: number; z: number } | null {
  const k = liveCell(level, x, z);
  if (k < 0) return null;
  const w = live!;
  if (w.depth[k] < WATER_FELT) return null;
  return { x: w.vx[k], z: w.vz[k] };
}

/** A simulação (só no servidor). */
export class WaterSim implements LiveWater {
  grid: WaterSimGrid;
  depth: Float32Array;
  vx: Float32Array;
  vz: Float32Array;
  private fR: Float32Array;
  private fL: Float32Array;
  private fT: Float32Array;
  private fB: Float32Array;
  /**
   * Pontos calculados no passo: os molhados (fora dos ralos), os vizinhos deles e as nascentes. A ilha tem milhões de
   * pontos e só uma fração tem água: percorrer o retângulo entre as nascentes custava 16 ms por passo e travava a sala.
   */
  private wet = new Int32Array(0);
  private wetCount = 0;
  private act = new Int32Array(0);
  private mark = new Uint32Array(0);
  private gen = 0;
  /** Pontos calculados desde o último envio (só eles podem ter mudado). */
  private touched = new Uint8Array(0);
  private touchedList: number[] = [];
  private carry = 0;

  constructor(grid: WaterSimGrid) {
    this.grid = grid;
    const n = grid.cols * grid.rows;
    this.depth = new Float32Array(n);
    this.vx = new Float32Array(n);
    this.vz = new Float32Array(n);
    this.fR = new Float32Array(n);
    this.fL = new Float32Array(n);
    this.fT = new Float32Array(n);
    this.fB = new Float32Array(n);
    this.resetActive();
  }

  /** Troca a grade (relevo ou nascentes mudaram), levando a água de cada ponto para a grade nova pela posição. */
  setGrid(grid: WaterSimGrid): void {
    const old = this.grid;
    const oldDepth = this.depth;
    this.grid = grid;
    const n = grid.cols * grid.rows;
    this.depth = new Float32Array(n);
    this.vx = new Float32Array(n);
    this.vz = new Float32Array(n);
    this.fR = new Float32Array(n);
    this.fL = new Float32Array(n);
    this.fT = new Float32Array(n);
    this.fB = new Float32Array(n);
    const di = Math.round((old.minX - grid.minX) / grid.cell);
    const dj = Math.round((old.minZ - grid.minZ) / grid.cell);
    for (let j = 0; j < old.rows; j++) {
      for (let i = 0; i < old.cols; i++) {
        const d = oldDepth[j * old.cols + i];
        if (!d) continue;
        const ni = i + di;
        const nj = j + dj;
        if (ni < 0 || nj < 0 || ni >= grid.cols || nj >= grid.rows) continue;
        const k = nj * grid.cols + ni;
        // O chão pode ter mudado (corte, represa): mantém a superfície, não a lâmina.
        this.depth[k] = Math.max(0, old.ground[j * old.cols + i] + d - grid.ground[k]);
      }
    }
    this.resetActive();
  }

  private resetActive(): void {
    const n = this.depth.length;
    this.wet = new Int32Array(n);
    this.act = new Int32Array(n);
    this.mark = new Uint32Array(n);
    this.touched = new Uint8Array(n);
    this.touchedList = [];
    this.gen = 0;
    this.wetCount = 0;
    const { fixed } = this.grid;
    for (let k = 0; k < n; k++) if (this.depth[k] > 0 && Number.isNaN(fixed[k])) this.wet[this.wetCount++] = k;
  }

  /** Pontos com água agora (fora dos ralos). */
  wetCells(): Int32Array {
    return this.wet.subarray(0, this.wetCount);
  }

  /** Entrega e esquece os pontos calculados desde a última chamada (para o envio só do que mudou). */
  takeTouched(): number[] {
    const list = this.touchedList;
    for (const k of list) this.touched[k] = 0;
    this.touchedList = [];
    return list;
  }

  /** Avança `seconds` de simulação em passos de WATER_SIM_STEP. */
  advance(seconds: number): void {
    this.carry = Math.min(this.carry + seconds, WATER_SIM_STEP * 8);
    while (this.carry >= WATER_SIM_STEP) {
      this.carry -= WATER_SIM_STEP;
      this.step(WATER_SIM_STEP);
    }
  }

  /** Monta a lista dos pontos do passo: molhados, vizinhos deles e nascentes, sem repetir. */
  private gather(): number {
    const { cols, rows } = this.grid;
    const { act, mark, wet, touched } = this;
    if (++this.gen === 0xffffffff) {
      mark.fill(0);
      this.gen = 1;
    }
    const gen = this.gen;
    let count = 0;
    const add = (k: number) => {
      if (mark[k] === gen) return;
      mark[k] = gen;
      act[count++] = k;
      if (!touched[k]) {
        touched[k] = 1;
        this.touchedList.push(k);
      }
    };
    const around = (k: number) => {
      const i = k % cols;
      add(k);
      if (i > 0) add(k - 1);
      if (i < cols - 1) add(k + 1);
      if (k >= cols) add(k - cols);
      if (k < (rows - 1) * cols) add(k + cols);
    };
    for (let w = 0; w < this.wetCount; w++) around(wet[w]);
    for (const s of this.grid.sources) for (const k of s.cells) around(k);
    return count;
  }

  private step(dt: number): void {
    const { cols, rows, cell, ground, fixed } = this.grid;
    const { depth, fR, fL, fT, fB, act, vx, vz } = this;
    const area = cell * cell;
    const pipe = GRAVITY * cell; // seção do cano (cell²) / comprimento (cell)
    // Nascentes.
    for (const s of this.grid.sources) {
      const add = (s.rate * dt) / (area * s.cells.length);
      for (const k of s.cells) depth[k] += add;
    }
    const count = this.gather();
    // Fluxo para cada vizinho, pela diferença de superfície. Fora da lista o fluxo é sempre zero.
    for (let a = 0; a < count; a++) {
      const k = act[a];
      const d = depth[k];
      if (d < FILM) {
        fR[k] = fL[k] = fT[k] = fB[k] = 0;
        continue;
      }
      const i = k % cols;
      const h = ground[k] + d;
      const flow = (f: number, q: number, ok: boolean) =>
        ok ? Math.max(0, f * FLUX_KEEP + dt * pipe * (h - ground[q] - depth[q])) : 0;
      let r = flow(fR[k], k + 1, i < cols - 1);
      let l = flow(fL[k], k - 1, i > 0);
      let t = flow(fT[k], k + cols, k < (rows - 1) * cols);
      let b = flow(fB[k], k - cols, k >= cols);
      const out = (r + l + t + b) * dt;
      const have = d * area;
      if (out > have) {
        const s = have / out;
        r *= s;
        l *= s;
        t *= s;
        b *= s;
      }
      fR[k] = r;
      fL[k] = l;
      fT[k] = t;
      fB[k] = b;
    }
    // Lâmina nova e velocidade; ralos voltam ao nível deles; evaporação.
    const evap = EVAPORATION * dt;
    const wet = this.wet;
    let wetCount = 0;
    for (let a = 0; a < count; a++) {
      const k = act[a];
      const i = k % cols;
      const j = (k - i) / cols;
      const inR = i > 0 ? fR[k - 1] : 0;
      const inL = i < cols - 1 ? fL[k + 1] : 0;
      const inT = j > 0 ? fT[k - cols] : 0;
      const inB = j < rows - 1 ? fB[k + cols] : 0;
      const before = depth[k];
      let d = before + (dt * (inR + inL + inT + inB - fR[k] - fL[k] - fT[k] - fB[k])) / area;
      const lv = fixed[k];
      const drain = !Number.isNaN(lv);
      if (drain) d = Math.max(0, lv - ground[k]);
      else if (i === 0 || j === 0 || i === cols - 1 || j === rows - 1)
        d = 0; // sai do recorte
      else d = Math.max(0, d - evap);
      depth[k] = d;
      const mean = Math.max(0.05, (before + d) / 2);
      vx[k] = (inR - fL[k] + fR[k] - inL) / (2 * cell * mean);
      vz[k] = (inT - fB[k] + fT[k] - inB) / (2 * cell * mean);
      if (d > 0 && !drain) wet[wetCount++] = k;
    }
    // Quem secou ou é ralo pode sair da lista no próximo passo: zera o fluxo (já aplicado) para não sobrar água
    // fantasma entrando no vizinho.
    for (let a = 0; a < count; a++) {
      const k = act[a];
      if (depth[k] >= FILM && Number.isNaN(fixed[k])) continue;
      fR[k] = fL[k] = fT[k] = fB[k] = 0;
      if (depth[k] < FILM && Number.isNaN(fixed[k])) vx[k] = vz[k] = 0;
    }
    this.wetCount = wetCount;
  }
}

/** Lâmina (mm) e velocidade (passos de VELOCITY_STEP m/s) guardadas no último envio, para mandar só o que mudou. */
const VELOCITY_STEP = 0.05;
/** Muda menos que isso (mm) desde o último envio: não manda. */
const SYNC_MIN_CHANGE = 6;

/** Estado do último envio de um servidor (por grade). */
export interface WaterSyncMemory {
  sig: string;
  mm: Uint16Array;
}

/**
 * Pontos que mudaram desde o último envio (todos com água se `full`): 8 bytes cada (índice u32, lâmina mm u16,
 * velocidade x e z i8). Atualiza `memory`.
 */
export function encodeWaterSync(sim: WaterSim, memory: WaterSyncMemory | undefined, full: boolean): Uint8Array {
  const g = sim.grid;
  const n = g.cols * g.rows;
  const same = !!memory && memory.sig === g.sig;
  const mm = same ? memory.mm : new Uint16Array(n);
  const out: number[] = [];
  const visit = (k: number) => {
    if (!Number.isNaN(g.fixed[k])) return;
    const d = Math.min(65535, Math.round(sim.depth[k] * 1000));
    const was = mm[k];
    if (!full && Math.abs(d - was) < SYNC_MIN_CHANGE && !(d < 20 !== was < 20)) return;
    if (full && d === 0) return;
    mm[k] = d;
    out.push(k, d, sim.vx[k], sim.vz[k]);
  };
  // Só os pontos calculados desde o último envio podem ter mudado; no completo, só os molhados têm o que mandar.
  const touched = memory ? sim.takeTouched() : [];
  if (full) for (const k of sim.wetCells()) visit(k);
  else if (same) for (const k of touched) visit(k);
  else for (let k = 0; k < n; k++) visit(k);
  if (memory) {
    memory.sig = g.sig;
    memory.mm = mm;
  }
  const buf = new Uint8Array((out.length / 4) * 8);
  const view = new DataView(buf.buffer);
  for (let n4 = 0, o = 0; n4 < out.length; n4 += 4, o += 8) {
    view.setUint32(o, out[n4], true);
    view.setUint16(o + 4, out[n4 + 1], true);
    view.setInt8(o + 6, Math.max(-127, Math.min(127, Math.round(out[n4 + 2] / VELOCITY_STEP))));
    view.setInt8(o + 7, Math.max(-127, Math.min(127, Math.round(out[n4 + 3] / VELOCITY_STEP))));
  }
  return buf;
}

/** Aplica um envio do servidor na água do cliente (mesma grade). */
export function applyWaterSync(w: LiveWater, data: Uint8Array, full: boolean): void {
  if (full) {
    w.depth.fill(0);
    w.vx.fill(0);
    w.vz.fill(0);
  }
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const n = w.depth.length;
  for (let o = 0; o + 8 <= data.byteLength; o += 8) {
    const k = view.getUint32(o, true);
    if (k >= n) continue;
    w.depth[k] = view.getUint16(o + 4, true) / 1000;
    w.vx[k] = view.getInt8(o + 6) * VELOCITY_STEP;
    w.vz[k] = view.getInt8(o + 7) * VELOCITY_STEP;
  }
}

/** Mensagem de água do servidor. */
export interface WaterSyncEvent {
  sig: string;
  full: boolean;
  data: Uint8Array;
}
