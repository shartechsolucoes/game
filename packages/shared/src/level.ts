// Layout das camadas, gerado a partir de uma semente fixa por camada.
// A área jogável é uma malha de blocos abertos/sólidos (tipo Roblox/Minecraft): o mapa começa
// como uma caverna pequena cercada de rocha sólida, e o modo construtor abre blocos para esculpir
// e crescer o mapa livremente. Cliente (visual) e servidor (colisão) chegam exatamente às mesmas
// posições, porque os dois rodam este mesmo código com os mesmos dados.

import {
  GRID_CELL,
  GRID_MAX_RADIUS,
  LAYER2_CEILING,
  LAYER3_CEILING,
  PORTAL_RADIUS,
  CREATURE_KINDS,
  isCreatureKind,
  type CreatureKind,
  LAYER1_WATER_MARGIN,
  LAYER1_CUT_WATER_REACH,
} from './constants.ts';
import { isPickupKind, isPickupSize } from './pickups.ts';
import { buildCave, type CaveLayout } from './cave.ts';
import { propColliders, springCaveColliders, springCaves, type SpringCave } from './props.ts';
import {
  DIG_EXTENT,
  editShapes,
  editedTop,
  waterFloorSpan,
  seaInfo,
  terrainBumpAt,
  valleyBeach,
  valleyLakeBed,
  type SeaInfo,
} from './terrain.ts';
import { flattenLakes } from './water.ts';
import layer2HeightRaw from './layer2-height.json' with { type: 'json' };
import layer3HeightRaw from './layer3-height.json' with { type: 'json' };
import layer1HeightRaw from './layer1-height.json' with { type: 'json' };
import layer1CustomRaw from './layer1-custom.json' with { type: 'json' };
import { ISLAND_SCATTER, ISLAND_TERRAIN } from './island.ts';

export interface CircleCollider {
  x: number;
  z: number;
  radius: number;
  height: number;
  /** Giro (rad) do desenho; sem valor, o nível sorteia um. */
  yaw?: number;
  /** Elevação da base acima do chão (m), para itens empilhados sobre outros. */
  y?: number;
  /** Variante do desenho (árvores: pine, broadleaf, blossom ou snow). */
  kind?: string;
}

export interface Vec2 {
  x: number;
  z: number;
}

/** Contorno fechado, usado só para semear a forma inicial da caverna (não para colisão em si). */
export type Polygon = Vec2[];

/** Sala circular com teto em cúpula (ex.: a do mercador). As paredes vêm da malha, como tudo mais. */
export interface Room {
  x: number;
  z: number;
  radius: number;
  feature?: 'merchant';
  /** Altura da parede até o início da cúpula (m). */
  wallHeight: number;
}

/** Portal para outra camada: entrar no raio dele troca o jogador de camada. */
export interface Portal {
  x: number;
  z: number;
  radius: number;
  targetLayer: number;
  /** Direção para onde o portal "olha" (para dentro da gruta), quando ele fica encostado numa parede. */
  yaw?: number;
}

/**
 * Uma edição de volume (Camada 1). Sem `kind` é o corte de rocha (Remover bloco). `kind`: 'add' (Criar), 'raise'
 * (Elevar), 'lower' (Rebaixar), 'flat' (Aplainar antigo, enche a bola toda), 'level' (Aplainar: plano na altura `y`,
 * enchendo só onde já há chão), 'smooth' (Alisar, plano inclinado: `delta` é
 * a inclinação e `yaw` a direção). `height` é a meia altura do volume de Elevar e Rebaixar (m).
 */
export interface DugEdit {
  x: number;
  z: number;
  y?: number;
  radius?: number;
  kind?: string;
  height?: number;
  yaw?: number;
  delta?: number;
  /** Obra de pedra do editor (ponte ou escada) de que a pincelada faz parte: é removida junto com as outras. */
  group?: string;
}

export interface LevelLayout {
  /** Raio máximo da malha a partir do centro — até onde a câmera/chão/teto/minimapa se estendem. */
  radius: number;
  /** Nível do mar (m): o chão abaixo disso é água e bloqueia (ver isBlockedGround). Só a Camada 1 tem mar. */
  seaLevel?: number;
  /** Rampa da caverna da Camada 1 (ver cave.ts): o cliente corta o GLB nela e desenha a rampa. */
  cave?: CaveLayout;
  /**
   * Edições de volume da Camada 1 (Remover bloco, Criar, Remover, Elevar, Rebaixar, Aplainar, Alisar), na ordem em
   * que foram feitas. Com `radius`, cada uma tira ou põe rocha em volta do ponto (ver editShapes em terrain.ts);
   * sem `radius`, é um bloco de 1 m cavado (formato antigo).
   */
  dug?: DugEdit[];
  /** Blocos abertos (caminháveis) da malha, por chave "cx,cz". Tudo fora disso é rocha sólida. */
  openCells: Set<string>;
  rocks: CircleCollider[];
  pillars: CircleCollider[];
  mushrooms: { x: number; z: number; scale: number; y?: number; yaw?: number }[];
  /** Árvores (tronco com colisão; o modelo é desenhado pelo cliente). */
  trees?: CircleCollider[];
  /** Manchas de grama colocadas no editor (só visual, sem colisão). */
  grass?: { x: number; z: number; scale: number }[];
  /** Pontos de luz no teto colocados no editor (só visual). */
  ceilingLights?: { x: number; z: number; scale: number }[];
  /** Modelos de cenário prontos (só visual, sem colisão; `kind` é a chave em PROPS). */
  props?: { x: number; z: number; kind: string; scale: number; yaw: number }[];
  /** Ajustes de altura do chão feitos no editor: cada um é um morro (delta > 0) ou depressão (delta < 0) suave. */
  terrain?: { x: number; z: number; radius: number; delta: number }[];
  /** Peças de caminho de pedra colocadas no editor (só visual, sem colisão). */
  paths?: { x: number; z: number; scale: number; yaw: number }[];
  /** Trilhas de terra desenhadas no editor (só visual, ver TrailPoint). */
  trails?: TrailPoint[];
  /** Escadas colocadas no editor: o jogador sobe por elas (rampa invisível sob o modelo). */
  steps?: { x: number; z: number; scale: number; yaw: number }[];
  /** Ilhas flutuantes colocadas no editor (só visual; `y` é a altura em que flutuam). */
  islands?: { x: number; z: number; scale: number; yaw: number; y: number }[];
  /** Coletáveis colocados no editor (`kind` é a chave do item entregue; `y` é a elevação sobre o chão). */
  pickups?: { x: number; z: number; kind: string; y: number; size: string }[];
  /** Objetos de cenário sólidos (ver propColliders em props.ts): o jogador não atravessa. */
  solids?: CircleCollider[];
  /** Cavernas do riacho nas nascentes da Camada 1 (ver springCaves em props.ts). */
  springCaves?: SpringCave[];
  /** Monstros escolhidos no editor (ver LayerCustomData.creatures); ausente = monstros sorteados. */
  creatures?: { x: number; z: number; kind: CreatureKind; scale?: number; y?: number }[];
  /** Poças de lava (só Camada 2): sem colisão, mas causam dano contínuo. */
  lavaPools: CircleCollider[];
  rooms: Room[];
  portals: Portal[];
  /** Pinceladas de superfície do editor (ver applySurfacePaint). */
  surfacePaint?: SurfaceStroke[];
  /** Pinceladas de Aplainar e Alisar (ver applySculpt). */
  sculpt?: SculptStroke[];
  /** Módulos de túnel do editor; `y` é a altura absoluta do piso. */
  tunnels?: TunnelModule[];
  /** Peças de construção encaixáveis; `y` é a altura absoluta da base. */
  pieces?: PlacedPiece[];
  /** Chão com colinas (ver terrain.ts). Sem isto o chão é plano em y=0. */
  rough?: boolean;
  /** Mapa de alturas pré-calculado (Camada 3): o chão vem dele em vez de ruído. */
  heightmap?: Heightmap;
}

/** Grade de alturas do terreno de um modelo 3D. `data` em centímetros, linha por linha (z), relativo ao ponto de nascimento. */
export interface Heightmap {
  cell: number;
  cols: number;
  rows: number;
  minX: number;
  minZ: number;
  /** Escala e deslocamento que levam o modelo para o mundo: mundo = vértice * scale + offset. */
  scale: number;
  offset: [number, number, number];
  data: number[];
  /** Alturas do modelo antes das pinceladas do editor (Camada 1): valem dentro do terreno de voxels (ver terrain.ts). */
  baseData?: number[];
  /**
   * Tipo de cada ponto da grade: g grama, r rocha, w água, b madeira, d terra, p caminho, . vazio.
   * Maiúscula é chão visível onde o jogador não entra (poço sem saída).
   */
  surface?: string;
  /** Lagos de superfície plana, calculados por flattenLakes junto com `data`. */
  lakes?: LakeMap;
  /**
   * Grade só da água (Camada 1): recorte do mapa em volta das pinceladas de Água, com `surface` e `lakes` próprios.
   * O mapa inteiro tem milhões de pontos; os lagos e rios são calculados só neste recorte (ver waterGrid em water.ts).
   */
  water?: Heightmap;
  /**
   * Só no recorte da água da Camada 1: rocha (m) acima do chão de cada ponto (teto do túnel), Infinity onde é céu. A
   * superfície da água desenhada e a que a física lê não passam dele.
   */
  ceil?: Float32Array;
  /** Só no recorte da água da Camada 1: topo da rocha (m) sobre o túnel; Infinity onde não há túnel. */
  roof?: Float32Array;
  /**
   * Mar e vales cheios da Camada 1 (ver seaWater em terrain.ts), calculados por layer1Water com o relevo de antes do
   * fundo dos lagos. Use seaWaterOf: recalcular pelo `data` atual não acharia mais o vale.
   */
  sea?: SeaInfo;
  /**
   * 1 nos pontos da margem dos lagos de vale que layer1Water rebaixou (praia): o modelo do mapa ficaria acima do chão
   * novo, então o cliente o tira dali e desenha a grade.
   */
  shore?: Uint8Array;
  /**
   * Entre os pontos da grade, o chão é uma curva suave (bicúbica) em vez de dois triângulos planos.
   * Só a Camada 2 usa; o visual subdivide cada célula para desenhar essa curva (ver heightmapAt em terrain.ts).
   */
  smooth?: boolean;
}

export interface LakeMap {
  /** Nível (m) de cada ponto de lago; NaN nos demais. */
  level: Float32Array;
  /** 1 onde o mapa pinta água, mas o chão ficou acima do nível do lago e virou terra seca. */
  dried: Uint8Array;
}

/** Dados extras editados no modo construtor (Camada 1), carregados de layer1-custom.json. */
/** Pincelada do editor: troca o tipo do chão num círculo e cria chão onde era vazio (expande a ilha). */
export interface SurfaceStroke {
  x: number;
  z: number;
  radius: number;
  kind: string;
  /** Altura (m) do chão criado onde era vazio: fica plano nela, sem herdar o relevo vizinho. */
  y?: number;
  /** Nascente: para onde a boca da caverna do riacho olha (ver springCaves em props.ts). */
  yaw?: number;
}

/** Pincelada de relevo: `flat` deixa o círculo plano na altura `y`; `smooth` suaviza os polígonos dentro dele. */
export interface SculptStroke {
  x: number;
  z: number;
  radius: number;
  kind: string;
  y?: number;
}

export interface TunnelModule {
  x: number;
  z: number;
  y: number;
  yaw: number;
}

export interface PlacedPiece {
  x: number;
  z: number;
  y: number;
  yaw: number;
  kind: string;
  /** Tamanho da peça (1 = normal); muda o visual e a colisão juntos. */
  scale?: number;
}

/** Portal posto pelo editor. `kind` é a camada de destino, como texto ("1", "2" ou "3"); `yaw` é para onde ele olha. */
export interface PlacedPortal {
  x: number;
  z: number;
  yaw?: number;
  kind: string;
}

/** Camadas que existem hoje: o destino de um portal é uma delas. */
export const PORTAL_LAYERS = [1, 2, 3] as const;

/**
 * Ponto de uma trilha de terra (ferramenta Trilha do editor; só visual). Os pontos com o mesmo `kind` (id da trilha),
 * na ordem da lista, formam uma linha; `radius` é a meia largura da trilha nesse ponto.
 */
export interface TrailPoint {
  x: number;
  z: number;
  radius: number;
  kind: string;
}

export interface LayerCustomData {
  /**
   * Portais da camada feitos no editor. Quando a lista existe (mesmo vazia), ela substitui os portais de fábrica
   * da camada; sem ela valem os padrões. O servidor copia os de fábrica para cá na primeira edição.
   */
  portals?: PlacedPortal[];
  sculpt?: SculptStroke[];
  tunnels?: TunnelModule[];
  /** Edições de volume do editor (Remover bloco e os pincéis de relevo da Camada 1), ver LevelLayout.dug. */
  dug?: DugEdit[];
  surfacePaint?: SurfaceStroke[];
  pieces?: PlacedPiece[];
  rocks: { x: number; z: number; radius?: number; height?: number; y?: number; yaw?: number; kind?: string }[];
  pillars: { x: number; z: number; radius?: number; height?: number }[];
  mushrooms: { x: number; z: number; scale?: number; y?: number; yaw?: number }[];
  trees?: { x: number; z: number; scale?: number; y?: number; yaw?: number; kind?: string }[];
  grass?: { x: number; z: number; scale?: number }[];
  ceilingLights?: { x: number; z: number; scale?: number }[];
  props?: { x: number; z: number; kind?: string; scale?: number; yaw?: number; y?: number }[];
  terrain?: { x: number; z: number; radius: number; delta: number }[];
  paths?: { x: number; z: number; scale?: number; yaw?: number }[];
  trails?: TrailPoint[];
  steps?: { x: number; z: number; scale?: number; yaw?: number }[];
  islands?: { x: number; z: number; scale?: number; yaw?: number; y?: number }[];
  pickups?: { x: number; z: number; kind?: string; y?: number; size?: string }[];
  /**
   * Monstros escolhidos no editor: onde cada um nasce e de que tipo. Quando a lista existe (mesmo vazia), só eles
   * nascem nesta camada; sem ela, valem os monstros sorteados de CREATURE_LAYERS.
   */
  creatures?: { x: number; z: number; kind?: string; scale?: number; y?: number }[];
  /** Blocos abertos a mais pelo modo construtor, como pares [cx, cz]. */
  openCells: [number, number][];
  /** Posições do portal e do mercador quando o mapa vem pronto (substitui a caverna semente). */
  portal?: Vec2;
  merchant?: Vec2;
}

/**
 * Encosta cada portal na parede mais próxima: ele fica em pé, a ~2,4 m da fronteira do bloco, virado para o espaço aberto.
 * Sem parede por perto (14 m), o portal fica onde estava.
 */
export function snapPortalsToWall(portals: Portal[], openCells: Set<string>): Portal[] {
  const isOpen = (x: number, z: number) => openCells.has(cellKey(...worldToCell(x, z)));
  return portals.map((p) => {
    let best: { dist: number; dx: number; dz: number } | null = null;
    for (let i = 0; i < 32; i++) {
      const a = (i / 32) * Math.PI * 2;
      const dx = Math.sin(a);
      const dz = Math.cos(a);
      for (let d = 0.25; d <= 14; d += 0.25) {
        if (!isOpen(p.x + dx * d, p.z + dz * d)) {
          if (!best || d < best.dist) best = { dist: d, dx, dz };
          break;
        }
      }
    }
    if (!best) return p;
    const gap = 2.4; // as paredes desenhadas avançam até ~1,8 m além da fronteira do bloco
    const back = best.dist - gap;
    return { ...p, x: p.x + best.dx * back, z: p.z + best.dz * back, yaw: Math.atan2(-best.dx, -best.dz) };
  });
}

/** Os portais editados (se a camada tem a lista) no lugar dos de fábrica. Os do editor ficam exatamente onde foram postos. */
export function resolvePortals(custom: Partial<LayerCustomData>, factory: Portal[]): Portal[] {
  if (!custom.portals) return factory;
  return custom.portals
    .filter((p) => (PORTAL_LAYERS as readonly number[]).includes(Number(p.kind)))
    .map((p) => ({ x: p.x, z: p.z, radius: PORTAL_RADIUS, targetLayer: Number(p.kind), yaw: p.yaw ?? 0 }));
}

/** Gerador pseudoaleatório determinístico (mulberry32). */
export function createRng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Chave única de um bloco da malha, usada no Set de blocos abertos. */
export function cellKey(cx: number, cz: number): string {
  return `${cx},${cz}`;
}

/** Converte uma posição do mundo para o bloco da malha que a contém. */
export function worldToCell(x: number, z: number): [number, number] {
  return [Math.floor(x / GRID_CELL), Math.floor(z / GRID_CELL)];
}

/** Centro, em coordenadas do mundo, de um bloco da malha. */
/**
 * Conjunto de blocos abertos que é um retângulo cheio (cx0..cx1 × cz0..cz1) mais blocos avulsos: responde `has` pela
 * conta, sem guardar uma chave por bloco. Mesma interface de Set<string> (chaves "cx,cz").
 */
export class RectCellSet extends Set<string> {
  constructor(
    readonly cx0: number,
    readonly cx1: number,
    readonly cz0: number,
    readonly cz1: number,
  ) {
    super();
  }
  private inRect(key: string): boolean {
    const comma = key.indexOf(',');
    const cx = Number(key.slice(0, comma));
    const cz = Number(key.slice(comma + 1));
    return cx >= this.cx0 && cx <= this.cx1 && cz >= this.cz0 && cz <= this.cz1;
  }
  override has(key: string): boolean {
    return this.inRect(key) || super.has(key);
  }
  override add(key: string): this {
    if (!this.inRect(key)) super.add(key);
    return this;
  }
  override delete(key: string): boolean {
    return super.delete(key);
  }
  override get size(): number {
    return (this.cx1 - this.cx0 + 1) * (this.cz1 - this.cz0 + 1) + super.size;
  }
  override *keys(): SetIterator<string> {
    for (let cx = this.cx0; cx <= this.cx1; cx++) for (let cz = this.cz0; cz <= this.cz1; cz++) yield `${cx},${cz}`;
    yield* super.keys();
  }
  override values(): SetIterator<string> {
    return this.keys();
  }
  override [Symbol.iterator](): SetIterator<string> {
    return this.keys();
  }
  override forEach(cb: (value: string, key: string, set: Set<string>) => void): void {
    for (const k of this.keys()) cb(k, k, this);
  }
}

export function cellCenter(cx: number, cz: number): Vec2 {
  return { x: (cx + 0.5) * GRID_CELL, z: (cz + 0.5) * GRID_CELL };
}

/** O bloco da malha que contém (x,z) está aberto (caminhável)? */
export function isCellOpen(level: LevelLayout, x: number, z: number): boolean {
  const [cx, cz] = worldToCell(x, z);
  return level.openCells.has(cellKey(cx, cz));
}

/** Abre todos os blocos dentro de `radius` metros de (x,z), sem passar de `maxRadius` do centro do mundo. */
export function openCellsAround(openCells: Set<string>, x: number, z: number, radius: number, maxRadius: number): void {
  const [ccx, ccz] = worldToCell(x, z);
  const reach = Math.ceil(radius / GRID_CELL) + 1;
  for (let dcx = -reach; dcx <= reach; dcx++) {
    for (let dcz = -reach; dcz <= reach; dcz++) {
      const cx = ccx + dcx;
      const cz = ccz + dcz;
      const c = cellCenter(cx, cz);
      if (Math.hypot(c.x - x, c.z - z) > radius) continue;
      if (Math.hypot(c.x, c.z) > maxRadius) continue;
      openCells.add(cellKey(cx, cz));
    }
  }
}

/** Ponto mais próximo de (px,pz) no segmento a-b. */
export function closestPointOnSegment(px: number, pz: number, ax: number, az: number, bx: number, bz: number): Vec2 {
  const abx = bx - ax;
  const abz = bz - az;
  const lenSq = abx * abx + abz * abz || 1;
  const t = Math.max(0, Math.min(1, ((px - ax) * abx + (pz - az) * abz) / lenSq));
  return { x: ax + abx * t, z: az + abz * t };
}

/** Teste par-ímpar (ray casting): o ponto está dentro do polígono? */
export function pointInPolygon(x: number, z: number, poly: Polygon): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const xi = poly[i].x;
    const zi = poly[i].z;
    const xj = poly[j].x;
    const zj = poly[j].z;
    const intersect = zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

/** Ponto médio de uma aresta do polígono e sua normal apontando para fora (longe do centróide). */
function edgeMidpointAndOutwardNormal(poly: Polygon, edgeIndex: number): { mid: Vec2; normal: Vec2 } {
  const a = poly[edgeIndex];
  const b = poly[(edgeIndex + 1) % poly.length];
  const mid = { x: (a.x + b.x) / 2, z: (a.z + b.z) / 2 };
  const ex = b.x - a.x;
  const ez = b.z - a.z;
  const len = Math.hypot(ex, ez) || 1;
  let nx = -ez / len;
  let nz = ex / len;
  let cx = 0;
  let cz = 0;
  for (const p of poly) {
    cx += p.x;
    cz += p.z;
  }
  cx /= poly.length;
  cz /= poly.length;
  if (nx * (mid.x - cx) + nz * (mid.z - cz) < 0) {
    nx = -nx;
    nz = -nz;
  }
  return { mid, normal: { x: nx, z: nz } };
}

/** Marca como abertos os blocos cujo centro caia dentro do polígono, de um corredor ou de uma sala. */
function rasterizeSeed(
  openCells: Set<string>,
  outline: Polygon,
  corridors: { x1: number; z1: number; x2: number; z2: number; halfWidth: number }[],
  rooms: Room[],
): void {
  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  for (const p of outline) {
    minX = Math.min(minX, p.x);
    maxX = Math.max(maxX, p.x);
    minZ = Math.min(minZ, p.z);
    maxZ = Math.max(maxZ, p.z);
  }
  for (const r of rooms) {
    minX = Math.min(minX, r.x - r.radius);
    maxX = Math.max(maxX, r.x + r.radius);
    minZ = Math.min(minZ, r.z - r.radius);
    maxZ = Math.max(maxZ, r.z + r.radius);
  }

  const cx0 = Math.floor(minX / GRID_CELL) - 1;
  const cx1 = Math.ceil(maxX / GRID_CELL) + 1;
  const cz0 = Math.floor(minZ / GRID_CELL) - 1;
  const cz1 = Math.ceil(maxZ / GRID_CELL) + 1;

  for (let cx = cx0; cx <= cx1; cx++) {
    for (let cz = cz0; cz <= cz1; cz++) {
      const c = cellCenter(cx, cz);
      const inOutline = pointInPolygon(c.x, c.z, outline);
      const inCorridor = corridors.some((co) => {
        const cp = closestPointOnSegment(c.x, c.z, co.x1, co.z1, co.x2, co.z2);
        return Math.hypot(c.x - cp.x, c.z - cp.z) <= co.halfWidth;
      });
      const inRoom = rooms.some((r) => Math.hypot(c.x - r.x, c.z - r.z) <= r.radius);
      if (inOutline || inCorridor || inRoom) openCells.add(cellKey(cx, cz));
    }
  }
}

// Contorno orgânico usado só como semente da forma inicial da Camada 1 — uma caverna alongada.
const LAYER1_SEED_OUTLINE: Polygon = [
  { x: -4, z: 36 },
  { x: 10, z: 33 },
  { x: 16, z: 25 },
  { x: 11, z: 19 },
  { x: 20, z: 16 },
  { x: 17, z: 6 },
  { x: 11, z: -2 },
  { x: 15, z: -12 },
  { x: 8, z: -22 },
  { x: 1, z: -34 },
  { x: -6, z: -25 },
  { x: -12, z: -16 },
  { x: -16, z: -5 },
  { x: -11, z: 7 },
  { x: -18, z: 17 },
  { x: -13, z: 28 },
];

/** A Camada 1 é a ilha: os dados antigos da caverna (layer1-custom.json) só servem a `buildCaveLayer1`. */
let layer1Custom: Partial<LayerCustomData> = {};
const otherLayerCustom = new Map<number, Partial<LayerCustomData>>();

/** Dados da Camada 1 em uso: o JSON embutido até o servidor (ou o cliente) trocar pelos do banco. */
export function getLayer1Custom(): Partial<LayerCustomData> {
  return layer1Custom;
}

/** Troca os dados da Camada 1 (vindos do banco). Vale para os próximos `buildLayer1`. */
export function setLayer1Custom(data: Partial<LayerCustomData>): void {
  layer1Custom = data;
}

/** Dados do modo construtor de qualquer camada. */
export function getLayerCustom(layerId: number): Partial<LayerCustomData> {
  return layerId === 1 ? layer1Custom : (otherLayerCustom.get(layerId) ?? {});
}

const customListeners = new Set<(layerId: number) => void>();

/** Avisa quando os dados de uma camada mudam (o servidor atualiza as salas que já estão rodando). */
export function onLayerCustomChange(cb: (layerId: number) => void): () => void {
  customListeners.add(cb);
  return () => customListeners.delete(cb);
}

export function setLayerCustom(layerId: number, data: Partial<LayerCustomData>): void {
  if (layerId === 1) layer1Custom = data;
  else otherLayerCustom.set(layerId, data);
  for (const cb of customListeners) cb(layerId);
}

/** Camada 1 antiga (caverna de blocos), desativada: ninguém entra nela, o código fica guardado. */
export function buildCaveLayer1(): LevelLayout {
  const preset = layer1CustomRaw as unknown as Partial<LayerCustomData>;
  if (preset.portal && preset.merchant) return buildLayer1FromMap(preset);
  const outline = LAYER1_SEED_OUTLINE;

  // Câmara do mercador: uma sala fora da caverna principal, ligada por um corredor estreito —
  // tudo isso vira só blocos abertos na malha, igual ao resto.
  const { mid: attach, normal: outDir } = edgeMidpointAndOutwardNormal(outline, 3);
  const corridorLength = 7;
  const corridorHalfWidth = 1.3;
  const corridorEnd = { x: attach.x + outDir.x * corridorLength, z: attach.z + outDir.z * corridorLength };
  const merchantRadius = 6;
  const merchantCenter = {
    x: corridorEnd.x + outDir.x * merchantRadius,
    z: corridorEnd.z + outDir.z * merchantRadius,
  };

  const rooms: Room[] = [
    { x: merchantCenter.x, z: merchantCenter.z, radius: merchantRadius, feature: 'merchant', wallHeight: 3.8 },
  ];

  // Portal para a Camada 2, na ponta mais estreita da caverna.
  const portalPoint = { x: 1, z: -34 };
  const portalDist = Math.hypot(portalPoint.x, portalPoint.z) || 1;
  const portalDir = { x: portalPoint.x / portalDist, z: portalPoint.z / portalDist };
  const portals: Portal[] = [
    { x: portalPoint.x + portalDir.x * 2, z: portalPoint.z + portalDir.z * 2, radius: PORTAL_RADIUS, targetLayer: 2 },
  ];

  const openCells = new Set<string>();
  rasterizeSeed(
    openCells,
    outline,
    [{ x1: attach.x, z1: attach.z, x2: corridorEnd.x, z2: corridorEnd.z, halfWidth: corridorHalfWidth }],
    rooms,
  );

  // Camada 1 começa sem pedras/colunas/cogumelos sorteados: tudo é montado à mão no modo
  // construtor e salvo em layer1-custom.json — inclusive os blocos abertos a mais (escavação).
  const custom = layer1CustomRaw as unknown as Partial<LayerCustomData>;
  const rocks: CircleCollider[] = (custom.rocks ?? []).map((r) => ({
    x: r.x,
    z: r.z,
    radius: r.radius ?? 1,
    height: r.height ?? 1.2,
    y: r.y,
    yaw: r.yaw,
    kind: r.kind,
  }));
  const pillars: CircleCollider[] = (custom.pillars ?? []).map((p) => ({
    x: p.x,
    z: p.z,
    radius: p.radius ?? 1.4,
    height: p.height ?? 16,
  }));
  const mushrooms: LevelLayout['mushrooms'] = (custom.mushrooms ?? []).map((m) => ({
    x: m.x,
    z: m.z,
    scale: m.scale ?? 0.8,
    y: m.y,
    yaw: m.yaw,
  }));
  for (const [cx, cz] of custom.openCells ?? []) {
    if (Math.hypot(cx * GRID_CELL, cz * GRID_CELL) <= GRID_MAX_RADIUS) openCells.add(cellKey(cx, cz));
  }

  return {
    radius: GRID_MAX_RADIUS,
    openCells,
    rocks,
    pillars,
    mushrooms,
    lavaPools: [],
    rooms,
    portals: resolvePortals(custom, snapPortalsToWall(portals, openCells)),
    rough: true,
  };
}

/** Camada 1 a partir do mapa desenhado (blocos já rasterizados em layer1-custom.json), com spawn na origem. */
function buildLayer1FromMap(custom: Partial<LayerCustomData>): LevelLayout {
  const openCells = new Set<string>();
  for (const [cx, cz] of custom.openCells ?? []) {
    if (Math.hypot(cx * GRID_CELL, cz * GRID_CELL) <= GRID_MAX_RADIUS) openCells.add(cellKey(cx, cz));
  }
  const rooms: Room[] = [{ ...custom.merchant!, radius: 6, feature: 'merchant', wallHeight: 3.8 }];
  for (const r of rooms) openCellsAround(openCells, r.x, r.z, r.radius, GRID_MAX_RADIUS);
  const portals: Portal[] = [{ ...custom.portal!, radius: PORTAL_RADIUS, targetLayer: 2 }];
  const rocks = (custom.rocks ?? []).map((r) => ({
    x: r.x,
    z: r.z,
    radius: r.radius ?? 1,
    height: r.height ?? 1.2,
    y: r.y,
    yaw: r.yaw,
    kind: r.kind,
  }));
  const pillars = (custom.pillars ?? []).map((p) => ({
    x: p.x,
    z: p.z,
    radius: p.radius ?? 1.4,
    height: p.height ?? 16,
  }));
  const mushrooms = (custom.mushrooms ?? []).map((m) => ({
    x: m.x,
    z: m.z,
    scale: m.scale ?? 0.8,
    y: m.y,
    yaw: m.yaw,
  }));
  // Tronco: círculo de 0,8 m (escala 1) e 8 m de altura; a copa passa por cima do jogador.
  const trees = (custom.trees ?? []).map((t) => ({
    x: t.x,
    z: t.z,
    radius: 0.8 * (t.scale ?? 1),
    height: 8 * (t.scale ?? 1),
    y: t.y,
    yaw: t.yaw,
    kind: t.kind,
  }));
  return {
    radius: GRID_MAX_RADIUS,
    openCells,
    rocks,
    pillars,
    mushrooms,
    trees,
    grass: (custom.grass ?? []).map((g) => ({ x: g.x, z: g.z, scale: g.scale ?? 1 })),
    ceilingLights: (custom.ceilingLights ?? []).map((l) => ({ x: l.x, z: l.z, scale: l.scale ?? 1 })),
    solids: propColliders(custom.props ?? []),
    props: (custom.props ?? []).map((q) => ({
      x: q.x,
      z: q.z,
      kind: q.kind ?? 'fern',
      scale: q.scale ?? 1,
      yaw: q.yaw ?? 0,
      y: q.y, // altura em relação ao relevo (negativa dentro de caverna cavada)
    })),
    islands: (custom.islands ?? []).map((q) => ({
      x: q.x,
      z: q.z,
      scale: q.scale ?? 1.5,
      yaw: q.yaw ?? 0,
      y: q.y ?? 4,
    })),
    terrain: (custom.terrain ?? []).map((t) => ({ x: t.x, z: t.z, radius: t.radius, delta: t.delta })),
    paths: (custom.paths ?? []).map((q) => ({ x: q.x, z: q.z, scale: q.scale ?? 1, yaw: q.yaw ?? 0 })),
    trails: (custom.trails ?? []).map((q) => ({ x: q.x, z: q.z, radius: q.radius ?? 1, kind: String(q.kind ?? '') })),
    steps: (custom.steps ?? []).map((q) => ({ x: q.x, z: q.z, scale: q.scale ?? 1, yaw: q.yaw ?? 0 })),
    pieces: custom.pieces ?? [],
    pickups: mapPickups(custom),
    creatures: mapCreatures(custom),
    lavaPools: [],
    rooms,
    portals: resolvePortals(custom, snapPortalsToWall(portals, openCells)),
    rough: true,
  };
}

/** Itens do editor que não dependem da camada: cogumelos, árvores, grama, caminhos, ilhas e ajustes de terreno. */
function editorExtras(custom: Partial<LayerCustomData>) {
  return {
    mushrooms: (custom.mushrooms ?? []).map((m) => ({ x: m.x, z: m.z, scale: m.scale ?? 0.8, y: m.y, yaw: m.yaw })),
    trees: (custom.trees ?? []).map((t) => ({
      x: t.x,
      z: t.z,
      radius: 0.8 * (t.scale ?? 1),
      height: 8 * (t.scale ?? 1),
      y: t.y,
      yaw: t.yaw,
      kind: t.kind,
    })),
    grass: (custom.grass ?? []).map((g) => ({ x: g.x, z: g.z, scale: g.scale ?? 1 })),
    ceilingLights: (custom.ceilingLights ?? []).map((l) => ({ x: l.x, z: l.z, scale: l.scale ?? 1 })),
    solids: propColliders(custom.props ?? []),
    props: (custom.props ?? []).map((q) => ({
      x: q.x,
      z: q.z,
      kind: q.kind ?? 'fern',
      scale: q.scale ?? 1,
      yaw: q.yaw ?? 0,
      y: q.y, // altura em relação ao relevo (negativa dentro de caverna cavada)
    })),
    paths: (custom.paths ?? []).map((q) => ({ x: q.x, z: q.z, scale: q.scale ?? 1, yaw: q.yaw ?? 0 })),
    trails: (custom.trails ?? []).map((q) => ({ x: q.x, z: q.z, radius: q.radius ?? 1, kind: String(q.kind ?? '') })),
    steps: (custom.steps ?? []).map((q) => ({ x: q.x, z: q.z, scale: q.scale ?? 1, yaw: q.yaw ?? 0 })),
    pieces: custom.pieces ?? [],
    islands: (custom.islands ?? []).map((q) => ({
      x: q.x,
      z: q.z,
      scale: q.scale ?? 1.5,
      yaw: q.yaw ?? 0,
      y: q.y ?? 4,
    })),
    terrain: (custom.terrain ?? []).map((t) => ({ x: t.x, z: t.z, radius: t.radius, delta: t.delta })),
    pickups: mapPickups(custom),
    creatures: mapCreatures(custom),
  };
}

/** Coletáveis do mapa; tipos desconhecidos viram Fragmento de Âmbar. */
function mapCreatures(custom: Partial<LayerCustomData>): LevelLayout['creatures'] {
  if (!custom.creatures) return undefined;
  return custom.creatures.map((c) => ({
    x: c.x,
    z: c.z,
    kind: isCreatureKind(c.kind) ? c.kind : CREATURE_KINDS[0],
    scale: c.scale ?? 1,
    y: c.y, // negativa dentro de caverna cavada (ver caveOffset)
  }));
}

function mapPickups(custom: Partial<LayerCustomData>): NonNullable<LevelLayout['pickups']> {
  return (custom.pickups ?? []).map((p) => ({
    x: p.x,
    z: p.z,
    kind: isPickupKind(p.kind) ? p.kind : 'amber_shard',
    y: p.y ?? 0,
    size: isPickupSize(p.size) ? p.size : 'pequeno',
  }));
}

/** Dados do terreno da Camada 2 (gerados do modelo por scripts/bake-layer2-height.mjs). */
export const LAYER2_TERRAIN = layer2HeightRaw as unknown as Heightmap & {
  surface: string;
  portalBack: { x: number; z: number; yaw: number };
  portalNext: { x: number; z: number; yaw: number };
};

/** Tipos que uma pincelada pode gravar; '.' remove o terreno. */
const PAINT_KINDS = 'dwgrp.';

/** Superfície final do mapa: a original com as pinceladas do editor por cima, na ordem em que foram feitas. */
export function applySurfacePaint(hm: Heightmap, strokes: SurfaceStroke[] = []): string {
  if (!hm.surface || !strokes.length) return hm.surface ?? '';
  const out = hm.surface.split('');
  for (const st of strokes) {
    if (!PAINT_KINDS.includes(st.kind)) continue;
    const r = Math.min(st.radius, 30);
    const i0 = Math.max(0, Math.ceil((st.x - r - hm.minX) / hm.cell));
    const i1 = Math.min(hm.cols - 1, Math.floor((st.x + r - hm.minX) / hm.cell));
    const j0 = Math.max(0, Math.ceil((st.z - r - hm.minZ) / hm.cell));
    const j1 = Math.min(hm.rows - 1, Math.floor((st.z + r - hm.minZ) / hm.cell));
    for (let j = j0; j <= j1; j++)
      for (let i = i0; i <= i1; i++)
        if (Math.hypot(hm.minX + i * hm.cell - st.x, hm.minZ + j * hm.cell - st.z) <= r) {
          // Sem altura é só pintura: não cria chão onde é vazio.
          if (st.y !== undefined || st.kind === '.' || out[j * hm.cols + i] !== '.') out[j * hm.cols + i] = st.kind;
        }
  }
  return out.join('');
}

/** Alturas finais do mapa: o chão criado sobre o vazio fica na altura da pincelada que o criou. */
export function applyPaintHeights(hm: Heightmap, strokes: SurfaceStroke[] = []): number[] {
  if (!hm.surface || !strokes.some((st) => st.y !== undefined)) return hm.data;
  const data = hm.data.slice();
  const created = new Set<number>();
  for (const st of strokes) {
    if (st.y === undefined || st.kind === '.' || !PAINT_KINDS.includes(st.kind)) continue;
    const r = Math.min(st.radius, 30);
    const i0 = Math.max(0, Math.ceil((st.x - r - hm.minX) / hm.cell));
    const i1 = Math.min(hm.cols - 1, Math.floor((st.x + r - hm.minX) / hm.cell));
    const j0 = Math.max(0, Math.ceil((st.z - r - hm.minZ) / hm.cell));
    const j1 = Math.min(hm.rows - 1, Math.floor((st.z + r - hm.minZ) / hm.cell));
    for (let j = j0; j <= j1; j++) {
      for (let i = i0; i <= i1; i++) {
        const k = j * hm.cols + i;
        if (hm.surface[k] !== '.' || created.has(k)) continue;
        if (Math.hypot(hm.minX + i * hm.cell - st.x, hm.minZ + j * hm.cell - st.z) > r) continue;
        data[k] = Math.round(st.y * 100);
        created.add(k);
      }
    }
  }
  return data;
}

/** Passadas da média de vizinhos em cada pincelada de Alisar. */
const SMOOTH_PASSES = 3;

/** Aplica Aplainar e Alisar sobre as alturas, na ordem das pinceladas, já contando Elevar/Rebaixar. */
export function applySculpt(
  hm: Heightmap,
  base: number[],
  terrain: LevelLayout['terrain'],
  strokes: SculptStroke[] = [],
): number[] {
  if (!strokes.length) return base;
  const data = base.slice();
  const bump = (i: number, j: number) => terrainBumpAt({ terrain }, hm.minX + i * hm.cell, hm.minZ + j * hm.cell);
  for (const st of strokes) {
    const r = Math.min(st.radius, 30);
    const i0 = Math.max(0, Math.ceil((st.x - r - hm.minX) / hm.cell));
    const i1 = Math.min(hm.cols - 1, Math.floor((st.x + r - hm.minX) / hm.cell));
    const j0 = Math.max(0, Math.ceil((st.z - r - hm.minZ) / hm.cell));
    const j1 = Math.min(hm.rows - 1, Math.floor((st.z + r - hm.minZ) / hm.cell));
    const weight = (i: number, j: number) => {
      const d = Math.hypot(hm.minX + i * hm.cell - st.x, hm.minZ + j * hm.cell - st.z) / r;
      return d >= 1 ? 0 : d <= 0.7 ? 1 : (1 - d) / 0.3; // borda suave, para não criar degrau em volta
    };
    // Só a janela do pincel é recalculada (antes cada passada copiava o mapa inteiro, ~3 milhões de pontos).
    const w0 = i1 - i0 + 1;
    const next = new Float64Array(Math.max(0, w0 * (j1 - j0 + 1)));
    for (let pass = 0; pass < (st.kind === 'flat' ? 1 : SMOOTH_PASSES); pass++) {
      for (let j = j0; j <= j1; j++) {
        for (let i = i0; i <= i1; i++) {
          const w = weight(i, j);
          const k = j * hm.cols + i;
          if (!w || hm.surface?.[k] === '.') continue;
          const b = bump(i, j) * 100;
          let target: number;
          if (st.kind === 'flat') {
            target = (st.y ?? 0) * 100;
          } else {
            let sum = 0;
            let n = 0;
            for (let dj = -1; dj <= 1; dj++) {
              for (let di = -1; di <= 1; di++) {
                const ii = i + di;
                const jj = j + dj;
                const q = jj * hm.cols + ii;
                if (ii < 0 || jj < 0 || ii >= hm.cols || jj >= hm.rows || hm.surface?.[q] === '.') continue;
                sum += data[q] + bump(ii, jj) * 100;
                n++;
              }
            }
            target = sum / n;
          }
          next[(j - j0) * w0 + (i - i0)] = Math.round(data[k] + (target - b - data[k]) * w);
        }
      }
      for (let j = j0; j <= j1; j++) {
        for (let i = i0; i <= i1; i++) {
          const k = j * hm.cols + i;
          if (!weight(i, j) || hm.surface?.[k] === '.') continue;
          data[k] = next[(j - j0) * w0 + (i - i0)];
        }
      }
    }
  }
  return data;
}

/** Camada 2: ilhas suspensas ligadas por pontes. O chão vem do mapa de alturas; o vazio bloqueia (ver movement.ts). */
export function buildLayer2(layerId: 1 | 2 = 2): LevelLayout {
  const island = layerId === 1;
  const hm = island ? ISLAND_TERRAIN : LAYER2_TERRAIN;
  const custom = getLayerCustom(layerId);
  const extras = editorExtras(custom);
  const surface = applySurfacePaint(hm, custom.surfacePaint);
  const openCells = new Set<string>();
  const maxX = hm.minX + (hm.cols - 1) * hm.cell;
  const maxZ = hm.minZ + (hm.rows - 1) * hm.cell;
  const reachX = Math.ceil(Math.max(Math.abs(hm.minX), Math.abs(maxX)) / GRID_CELL) + 1;
  const reachZ = Math.ceil(Math.max(Math.abs(hm.minZ), Math.abs(maxZ)) / GRID_CELL) + 1;
  for (let cx = -reachX; cx <= reachX; cx++) {
    for (let cz = -reachZ; cz <= reachZ; cz++) {
      const c = cellCenter(cx, cz);
      if (c.x > hm.minX && c.x < maxX && c.z > hm.minZ && c.z < maxZ) openCells.add(cellKey(cx, cz));
    }
  }
  const portals: Portal[] = island
    ? [{ ...ISLAND_TERRAIN.portal, radius: PORTAL_RADIUS, targetLayer: 2 }]
    : [
        { ...LAYER2_TERRAIN.portalBack, radius: PORTAL_RADIUS, targetLayer: 1 },
        { ...LAYER2_TERRAIN.portalNext, radius: PORTAL_RADIUS, targetLayer: 3 },
      ];
  const layout: LevelLayout = {
    radius: Math.hypot(Math.max(Math.abs(hm.minX), Math.abs(maxX)), Math.max(Math.abs(hm.minZ), Math.abs(maxZ))),
    openCells,
    rocks: [
      ...(island ? ISLAND_SCATTER.rocks : []),
      ...(custom.rocks ?? []).map((r) => ({
        x: r.x,
        z: r.z,
        radius: r.radius ?? 1,
        height: r.height ?? 1.2,
        y: r.y,
        yaw: r.yaw,
        kind: r.kind,
      })),
    ],
    pillars: (custom.pillars ?? []).map((p) => ({
      x: p.x,
      z: p.z,
      radius: p.radius ?? 1.4,
      height: p.height ?? LAYER2_CEILING,
    })),
    ...extras,
    trees: [...(island ? ISLAND_SCATTER.trees : []), ...(extras.trees ?? [])],
    lavaPools: [],
    rooms: [],
    portals: resolvePortals(custom, portals),
    heightmap: {
      ...hm,
      surface,
      smooth: true,
      ...flattenLakes(
        { ...hm, surface },
        applySculpt({ ...hm, surface }, applyPaintHeights(hm, custom.surfacePaint), custom.terrain, custom.sculpt),
        custom.terrain,
      ),
    },
    surfacePaint: custom.surfacePaint ?? [],
    // Pinceladas do método antigo não têm giro: ficam de fora.
    sculpt: custom.sculpt ?? [],
    tunnels: (custom.tunnels ?? []).filter((t) => typeof t.yaw === 'number'),
  };
  return layout;
}

/** Dados do terreno da Camada 3 (gerados do modelo por scripts/bake-height). */
/** Largura (m) da muralha que fecha a borda do mapa da Camada 3 e a altura (m) dela acima do ponto de nascimento. */
export const LAYER3_RIM_WIDTH = 0; // 0 = sem muralha (era 8 m)
const LAYER3_RIM_HEIGHT = 60;

/**
 * Fecha a borda do modelo: onde o relevo original tinha buracos e vãos junto das bordas, sobe um paredão
 * (íngreme demais para andar, ver MAX_WALK_SLOPE). Roda uma vez, igual no servidor e no cliente.
 */
function closeLayer3Rim<T extends Heightmap>(hm: T): T {
  for (let j = 0; j < hm.rows; j++) {
    for (let i = 0; i < hm.cols; i++) {
      const d = Math.min(i, hm.cols - 1 - i, j, hm.rows - 1 - j) * hm.cell;
      if (d < LAYER3_RIM_WIDTH) hm.data[j * hm.cols + i] = Math.max(hm.data[j * hm.cols + i], LAYER3_RIM_HEIGHT * 100);
    }
  }
  return hm;
}

export const LAYER3_TERRAIN = closeLayer3Rim(
  layer3HeightRaw as unknown as Heightmap & { portal: { x: number; z: number; yaw: number } },
);

/** Peças da cidadela (torres) no ponto mais alto do mapa de alturas: o visual e a colisão usam esta mesma lista. */
export const LAYER3_CITADEL = (() => {
  const hm = LAYER3_TERRAIN;
  let peak = { i: 0, j: 0, h: -Infinity };
  const skip = Math.ceil(LAYER3_RIM_WIDTH / hm.cell) + 1; // fora da muralha da borda
  for (let j = skip; j < hm.rows - skip; j++)
    for (let i = skip; i < hm.cols - skip; i++)
      if (hm.data[j * hm.cols + i] > peak.h) peak = { i, j, h: hm.data[j * hm.cols + i] };
  const x = hm.minX + peak.i * hm.cell;
  const z = hm.minZ + peak.j * hm.cell;
  const towers = Array.from({ length: 4 }, (_, k) => {
    const a = Math.PI / 4 + (k * Math.PI) / 2;
    return { x: x + Math.sin(a) * 5.4, z: z + Math.cos(a) * 5.4, radius: 1.3, height: 9 };
  });
  return { x, z, keep: { x, z, radius: 3.2, height: 14 }, towers };
})();

/** Camada 3: cânion com cidadela. O chão vem do mapa de alturas; paredes íngremes bloqueiam (ver movement.ts). */
export function buildLayer3(): LevelLayout {
  const hm = LAYER3_TERRAIN;
  const custom = getLayerCustom(3);
  const openCells = new Set<string>();
  const margin = 3; // mantém os blocos abertos longe da borda do modelo
  const maxX = hm.minX + (hm.cols - 1) * hm.cell;
  const maxZ = hm.minZ + (hm.rows - 1) * hm.cell;
  const reachX = Math.ceil(Math.max(Math.abs(hm.minX), Math.abs(maxX)) / GRID_CELL) + 1;
  const reachZ = Math.ceil(Math.max(Math.abs(hm.minZ), Math.abs(maxZ)) / GRID_CELL) + 1;
  for (let cx = -reachX; cx <= reachX; cx++) {
    for (let cz = -reachZ; cz <= reachZ; cz++) {
      const c = cellCenter(cx, cz);
      if (c.x > hm.minX + margin && c.x < maxX - margin && c.z > hm.minZ + margin && c.z < maxZ - margin)
        openCells.add(cellKey(cx, cz));
    }
  }
  const portals: Portal[] = [
    { x: hm.portal.x, z: hm.portal.z, radius: PORTAL_RADIUS, targetLayer: 2, yaw: hm.portal.yaw },
  ];
  return {
    radius: Math.hypot(Math.max(Math.abs(hm.minX), Math.abs(maxX)), Math.max(Math.abs(hm.minZ), Math.abs(maxZ))),
    openCells,
    rocks: (custom.rocks ?? []).map((r) => ({
      x: r.x,
      z: r.z,
      radius: r.radius ?? 1,
      height: r.height ?? 1.2,
      y: r.y,
      yaw: r.yaw,
      kind: r.kind,
    })),
    pillars: [
      LAYER3_CITADEL.keep,
      ...LAYER3_CITADEL.towers,
      ...(custom.pillars ?? []).map((p) => ({
        x: p.x,
        z: p.z,
        radius: p.radius ?? 1.4,
        height: p.height ?? LAYER3_CEILING,
      })),
    ],
    ...editorExtras(custom),
    lavaPools: [],
    rooms: [],
    portals: resolvePortals(custom, portals),
    heightmap: hm,
  };
}

/**
 * Dados do terreno da Camada 1 (mundo.glb, gerados por scripts/bake-layer1-height.mjs). As alturas e o layout são
 * relativos ao ponto de nascimento (origem); `offset` e `scale` servem para posicionar o modelo visual no mesmo lugar.
 */
/**
 * Alturas da Camada 1 no formato compacto (`data16`: inteiros de 16 bits em cm, em base64; ver scripts/layer1-dados.mjs)
 * ou no antigo (`data`: lista). Vira Float32Array: no mapa grande uma lista comum estourava a memória da aba.
 */
function layer1Heights(raw: { data?: number[]; data16?: string }): Float32Array {
  if (!raw.data16) return Float32Array.from(raw.data ?? []);
  const bin = (globalThis as unknown as { atob(s: string): string }).atob(raw.data16); // Node e navegador
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return Float32Array.from(new Int16Array(bytes.buffer));
}

export const LAYER1_TERRAIN = {
  ...(layer1HeightRaw as object),
  data16: undefined,
  data: layer1Heights(layer1HeightRaw as { data?: number[]; data16?: string }) as unknown as number[],
} as unknown as Heightmap & {
  offset: [number, number, number];
  scale: number;
  /** Nível do mar (m, relativo ao nascimento): a altura média das bordas, calculada no bake. */
  seaLevel: number;
  portal: { x: number; z: number; yaw: number };
};

/** Camada 1: mapa do mundo.glb. O chão vem do mapa de alturas; paredes íngremes bloqueiam (ver movement.ts). */
let layer1BaseCache: { hm: typeof LAYER1_TERRAIN; cave: CaveLayout; tiles: TunnelModule[] } | undefined;

/** Mapa da Camada 1 com a caverna já esculpida, antes das pinceladas do editor. Cacheado: montar a caverna é caro. */
export function layer1Base(): { hm: typeof LAYER1_TERRAIN; cave: CaveLayout; tiles: TunnelModule[] } {
  if (!layer1BaseCache) {
    const hm0 = LAYER1_TERRAIN;
    // hm0.data é Float32Array (layer1Heights): as cópias derivadas (slice) também ficam compactas.
    const made = buildCave({
      minX: hm0.minX,
      minZ: hm0.minZ,
      cell: hm0.cell,
      cols: hm0.cols,
      rows: hm0.rows,
      data: hm0.data,
    });
    layer1BaseCache = { hm: { ...hm0, data: made.data }, cave: made.cave, tiles: made.tiles };
  }
  return layer1BaseCache;
}

/** Altura (cm) do chão em (x,z) depois das edições de volume: desce pelos cortes e sobe na rocha criada. */
function dugFloorCm(shapes: ReturnType<typeof editShapes>, x: number, z: number, groundCm: number): number {
  return editedTop(shapes, x, z, groundCm / 100) * 100;
}

/** Lado (m) dos quadrados em que os cortes são separados por área em layer1Water. */
const CUT_TILE = 8;

/**
 * Último relevo que entrou em layer1Water. Cada montagem gera um vetor novo com as mesmas alturas, e o mar, os leitos
 * e as praias (~0,5 s) ficam guardados pela referência do vetor: com o conteúdo igual, reaproveita a referência antiga.
 */
let layer1WaterInput: number[] | undefined;
const valleyCache = new WeakMap<
  SeaInfo,
  { bed: Map<number, { top: number; replace: boolean }>; beach: Map<number, number> }
>();

function sameHeights(a: number[], b: number[]): boolean {
  if (a.length !== b.length) return false;
  for (let k = 0; k < a.length; k++) if (a[k] !== b[k]) return false;
  return true;
}

/**
 * Corte de rocha que pode levar água do mar ou de um vale cheio: alcança abaixo de seaLevel + LAYER1_CUT_WATER_REACH.
 * Os mais altos não mudam a água e ficam fora da conta (e da assinatura do relevo).
 */
function cutReachesWater(d: DugEdit, seaLevel: number): boolean {
  if (!d.radius) return false;
  return (d.y ?? 0) - d.radius * DIG_EXTENT < seaLevel + LAYER1_CUT_WATER_REACH;
}

/** Último relevo com os cortes (cutFloodHeights): com o conteúdo igual, reaproveita a referência (cache do mar). */
let layer1FloodInput: number[] | undefined;

/**
 * Alturas (cm) que o mar e os vales cheios enxergam: o relevo com os cortes de rocha que descem perto do nível da água
 * (topo da rocha depois das edições, editedTop). Um canal cavado da costa para dentro abaixo do nível do mar enche.
 * Sem esses cortes, devolve o próprio `data`.
 */
function cutFloodHeights(hm: Heightmap, data: number[], dug: LevelLayout['dug'], seaLevel: number): number[] {
  const near = (dug ?? []).filter((d) => cutReachesWater(d, seaLevel));
  if (!near.length) return data;
  const { cols, rows, cell, minX, minZ } = hm;
  // Todas as edições (na ordem) valem no topo, mas só os pontos ao alcance dos cortes baixos são testados.
  const shapes = editShapes({ dug });
  const tw = Math.ceil((cols * cell) / CUT_TILE) + 1;
  const tiles = new Map<number, typeof shapes>();
  for (const s of shapes) {
    const R = s.radius * DIG_EXTENT;
    const tx0 = Math.max(0, Math.floor((s.x - R - minX) / CUT_TILE));
    const tx1 = Math.floor((s.x + R - minX) / CUT_TILE);
    const tz0 = Math.max(0, Math.floor((s.z - R - minZ) / CUT_TILE));
    const tz1 = Math.floor((s.z + R - minZ) / CUT_TILE);
    for (let tz = tz0; tz <= tz1; tz++)
      for (let tx = tx0; tx <= tx1; tx++) {
        const key = tz * tw + tx;
        let list = tiles.get(key);
        if (!list) tiles.set(key, (list = []));
        list.push(s);
      }
  }
  const out = data.slice();
  const seen = new Uint8Array(cols * rows);
  for (const d of near) {
    const R = d.radius! * DIG_EXTENT;
    const i0 = Math.max(0, Math.floor((d.x - R - minX) / cell));
    const i1 = Math.min(cols - 1, Math.ceil((d.x + R - minX) / cell));
    const j0 = Math.max(0, Math.floor((d.z - R - minZ) / cell));
    const j1 = Math.min(rows - 1, Math.ceil((d.z + R - minZ) / cell));
    for (let j = j0; j <= j1; j++) {
      for (let i = i0; i <= i1; i++) {
        const k = j * cols + i;
        if (seen[k]) continue;
        seen[k] = 1;
        const x = minX + i * cell;
        const z = minZ + j * cell;
        const list = tiles.get(Math.floor((z - minZ) / CUT_TILE) * tw + Math.floor((x - minX) / CUT_TILE));
        if (list) out[k] = Math.round(Math.min(data[k], dugFloorCm(list, x, z, data[k])));
      }
    }
  }
  if (layer1FloodInput && sameHeights(layer1FloodInput, out)) return layer1FloodInput;
  layer1FloodInput = out;
  return out;
}

/**
 * Água da Camada 1: só as pinceladas de Água contam. O mar e os vales cheios (`sea`, ver seaWater) saem do relevo
 * atual; o vale cheio ganha um fundo raso por onde se anda (valleyLakeBed), em `data` e em `baseData`. Os lagos
 * (flattenLakes) e depois os rios são calculados num recorte em volta das pinceladas (`water`), com o mar e os vales
 * cheios como vazio, então a água desce até eles e deságua. O fundo escavado dos lagos também volta para `data`. Sem
 * água pintada não há recorte. Igual no servidor, no cliente e no editor.
 */
export function layer1Water(
  hm: Heightmap & { seaLevel?: number },
  data: number[],
  terrain: LevelLayout['terrain'],
  strokes: SurfaceStroke[] = [],
  /** Cortes de rocha (Remover): a água corre e para no chão cavado, não no relevo original. */
  dug: LevelLayout['dug'] = [],
  /** Alturas do modelo sem as pinceladas (valem no terreno de voxels): o fundo dos vales cheios entra nelas também. */
  baseData?: number[],
): {
  data: number[];
  water: Heightmap | undefined;
  sea: SeaInfo | undefined;
  baseData: number[] | undefined;
  shore: Uint8Array | undefined;
} {
  // A altura da pincelada (`y`) só cria chão sobre o vazio na Camada 2. Aqui o "vazio" é mar ou vale cheio, que já
  // tem água: sem tirar a altura, a pincelada virava nascente debaixo do lago. O editor já grava sem ela.
  const water = strokes.filter((st) => st.kind === 'w').map(({ x, z, radius, kind }) => ({ x, z, radius, kind }));
  const { cell, cols, rows } = hm;
  if (layer1WaterInput !== data && layer1WaterInput && sameHeights(layer1WaterInput, data)) data = layer1WaterInput;
  else layer1WaterInput = data;
  // O mar e os vales enxergam os cortes que descem perto do nível: canal cavado ligado à água enche.
  const flood = hm.seaLevel !== undefined ? cutFloodHeights(hm, data, dug, hm.seaLevel) : data;
  const sea =
    hm.seaLevel !== undefined
      ? seaInfo({ cols, rows, cell, minX: hm.minX, minZ: hm.minZ, data: flood }, hm.seaLevel, water)
      : undefined;
  if (sea && flood !== data) {
    // Água onde o chão sem os cortes fica acima do nível: entrou pelo canal cavado.
    const cut = new Uint8Array(cols * rows);
    let any = false;
    for (let k = 0; k < cut.length; k++) {
      if (flood[k] !== data[k] && !Number.isNaN(sea.water[k]) && data[k] >= sea.water[k] * 100) {
        cut[k] = 1;
        any = true;
      }
    }
    sea.cut = any ? cut : undefined;
  } else if (sea) sea.cut = undefined;
  // Fundo dos vales fechados (lagos da ilha): só sobe o chão, nos dois mapas (fora e dentro do terreno de voxels).
  const withBed = (heights: number[]): number[] => {
    const out = heights === data ? data.slice() : heights;
    for (const [k, b] of bed) out[k] = b.replace ? b.top : Math.max(out[k], b.top);
    for (const [k, top] of beach) out[k] = Math.min(out[k], top);
    return out;
  };
  // Faixas secas baixas em volta dos lagos de vale viram praia suave (valleyBeach). Os dois só dependem do mar, que
  // seaInfo guarda pelo relevo e pela água pintada.
  let valley = sea ? valleyCache.get(sea) : undefined;
  if (sea && !valley) {
    valley = {
      bed: valleyLakeBed({ cols, rows, cell, minX: hm.minX, minZ: hm.minZ }, sea),
      beach: valleyBeach({ cols, rows, cell, minX: hm.minX, minZ: hm.minZ, data }, sea),
    };
    valleyCache.set(sea, valley);
  }
  const bed = valley?.bed ?? new Map<number, { top: number; replace: boolean }>();
  const beach = valley?.beach ?? new Map<number, number>();
  const reshaped = bed.size > 0 || beach.size > 0;
  const base = baseData && reshaped ? withBed(baseData.slice()) : baseData;
  // Pontos de margem rebaixados: ali o cliente tira o modelo do mapa (que ficaria acima do chão novo) e desenha a grade.
  let shore: Uint8Array | undefined;
  if (beach.size) {
    shore = new Uint8Array(cols * rows);
    for (const k of beach.keys()) shore[k] = 1;
  }
  if (!water.length) return { data: reshaped ? withBed(data) : data, water: undefined, sea, baseData: base, shore };
  const pad = LAYER1_WATER_MARGIN;
  const i0 = Math.max(0, Math.floor((Math.min(...water.map((s) => s.x - s.radius)) - pad - hm.minX) / cell));
  const i1 = Math.min(cols - 1, Math.ceil((Math.max(...water.map((s) => s.x + s.radius)) + pad - hm.minX) / cell));
  const j0 = Math.max(0, Math.floor((Math.min(...water.map((s) => s.z - s.radius)) - pad - hm.minZ) / cell));
  const j1 = Math.min(rows - 1, Math.ceil((Math.max(...water.map((s) => s.z + s.radius)) + pad - hm.minZ) / cell));
  const w = i1 - i0 + 1;
  const h = j1 - j0 + 1;
  const sub: number[] = new Array(w * h);
  const ceil = new Float32Array(w * h).fill(Infinity);
  const roof = new Float32Array(w * h).fill(Infinity);
  const ground: string[] = new Array(w * h);
  // Chão abaixo do nível do mar é mar (vazio para o lago): a água ali é a do mar.
  const seaCells = sea?.mask ?? null;
  // Cortes separados em quadrados de CUT_TILE (na ordem em que foram feitos): cada ponto só testa os que o alcançam.
  // Testar todos os cortes em todos os pontos do recorte custava ~0,8 s por remontagem, com a sala parada.
  const cuts = editShapes({ dug });
  const ox = hm.minX + i0 * cell;
  const oz = hm.minZ + j0 * cell;
  const tw = Math.ceil((w * cell) / CUT_TILE) + 1;
  const th = Math.ceil((h * cell) / CUT_TILE) + 1;
  const tiles: (typeof cuts)[] = [];
  for (const s of cuts) {
    const R = s.radius * DIG_EXTENT;
    const tx0 = Math.max(0, Math.floor((s.x - R - ox) / CUT_TILE));
    const tx1 = Math.min(tw - 1, Math.floor((s.x + R - ox) / CUT_TILE));
    const tz0 = Math.max(0, Math.floor((s.z - R - oz) / CUT_TILE));
    const tz1 = Math.min(th - 1, Math.floor((s.z + R - oz) / CUT_TILE));
    for (let tz = tz0; tz <= tz1; tz++) for (let tx = tx0; tx <= tx1; tx++) (tiles[tz * tw + tx] ??= []).push(s);
  }
  for (let j = 0; j < h; j++) {
    for (let i = 0; i < w; i++) {
      const k = (j + j0) * cols + i + i0;
      const near = tiles[Math.floor((j * cell) / CUT_TILE) * tw + Math.floor((i * cell) / CUT_TILE)];
      // Túnel, arco ou ponte criada: a água corre no chão do vão de baixo, não por cima da rocha.
      if (near) {
        const gap = waterFloorSpan(near, hm.minX + (i + i0) * cell, hm.minZ + (j + j0) * cell, data[k] / 100);
        sub[j * w + i] = Math.round(gap.floor * 100);
        ceil[j * w + i] = gap.ceil;
        roof[j * w + i] = gap.roof;
      } else sub[j * w + i] = data[k];
      ground[j * w + i] = seaCells?.[k] ? '.' : 'g';
    }
  }
  const box: Heightmap = {
    ...hm,
    minX: hm.minX + i0 * cell,
    minZ: hm.minZ + j0 * cell,
    cols: w,
    rows: h,
    data: sub,
    ceil,
    roof,
    baseData: undefined,
    water: undefined,
    sea: undefined,
    shore: undefined,
    smooth: undefined,
  };
  box.surface = applySurfacePaint({ ...box, surface: ground.join('') }, water);
  // A água pintada não vira lago calculado: é nascente da simulação (waterSim.ts), que corre por este chão (com os
  // cortes de rocha), enche os buracos e forma os lagos sozinha. O relevo não muda por causa dela.
  void terrain;
  return { data: reshaped ? withBed(data) : data, water: box, sea, baseData: base, shore };
}

let layer1ReliefCache:
  { sig: string; restSig: string; hm: ReturnType<typeof layer1Base>['hm'] & Partial<Heightmap> } | undefined;
let layer1WaterStale = false;

/** A última montagem da Camada 1 reaproveitou o relevo e a água de antes das edições novas (ver `deferRelief`). */
export function layer1WaterPending(): boolean {
  return layer1WaterStale;
}

/**
 * Opções de montagem. `deferRelief`: se já existe um relevo calculado, usa ele mesmo que as edições tenham mudado
 * (o corte em si vale pela física dos cortes); quem chama recalcula à parte (computeLayer1Relief) e entrega com
 * adoptLayer1Relief. O servidor faz isso numa thread, sem parar a sala.
 */
export interface BuildLayoutOptions {
  deferRelief?: boolean;
}

/** Relevo e água da Camada 1 já calculados (o que layer1Water devolve), com as assinaturas das entradas. */
export interface Layer1Relief {
  sig: string;
  restSig: string;
  data: number[];
  water: Heightmap | undefined;
  sea: SeaInfo | undefined;
  /** undefined = as alturas do modelo sem mudança (layer1Base). */
  baseData: number[] | undefined;
  shore: Uint8Array | undefined;
}

/** Assinaturas do relevo (com e sem os cortes) para os dados do editor. */
export function layer1ReliefSigs(custom: Partial<LayerCustomData>): { sig: string; restSig: string } {
  return {
    sig: layer1ReliefSig(custom.terrain, custom.sculpt, custom.surfacePaint, custom.dug),
    restSig: layer1ReliefSig(custom.terrain, custom.sculpt, custom.surfacePaint, []),
  };
}

/** Conta pesada do relevo da Camada 1 (0,3 a 1,5 s): pinceladas, mar, vales e lagos. Não mexe no que está em uso. */
export function computeLayer1Relief(custom: Partial<LayerCustomData>): Layer1Relief {
  const base = layer1Base();
  // Pinceladas do editor (Elevar, Rebaixar, Aplainar, Alisar) por cima da caverna já esculpida.
  const data = applySculpt(base.hm, base.hm.data, custom.terrain, custom.sculpt);
  // Água pintada no editor: lagos e rios iguais aos da Camada 2, calculados num recorte em volta das pinceladas, e o
  // fundo dos vales cheios (também nas alturas do modelo, que valem no terreno de voxels).
  const out = layer1Water({ ...base.hm, data }, data, custom.terrain, custom.surfacePaint, custom.dug, base.hm.data);
  return {
    ...layer1ReliefSigs(custom),
    ...out,
    baseData: out.baseData === base.hm.data ? undefined : out.baseData,
  };
}

/** Passa a usar um relevo calculado à parte: as próximas montagens da Camada 1 saem dele sem recalcular. */
export function adoptLayer1Relief(r: Layer1Relief): void {
  const base = layer1Base();
  layer1ReliefCache = {
    sig: r.sig,
    restSig: r.restSig,
    hm: {
      ...base.hm,
      data: r.data,
      baseData: r.baseData ?? base.hm.data,
      water: r.water,
      sea: r.sea,
      shore: r.shore,
    },
  };
}

/**
 * Assinatura das entradas do relevo e da água da Camada 1. Os cortes de rocha só contam dentro do recorte da água
 * (pinceladas de água + LAYER1_WATER_MARGIN, ver layer1Water); longe dela não mudam o resultado.
 */
export function layer1ReliefSig(
  terrain: LevelLayout['terrain'],
  sculpt: SculptStroke[] | undefined,
  paint: SurfaceStroke[] | undefined,
  dug: LevelLayout['dug'],
): string {
  const water = (paint ?? []).filter((p) => p.kind === 'w');
  // A mesma caixa do recorte (todas as pinceladas + margem), com folga para o raio do corte.
  const reach = LAYER1_WATER_MARGIN + 5;
  const minX = Math.min(...water.map((w) => w.x - w.radius)) - reach;
  const maxX = Math.max(...water.map((w) => w.x + w.radius)) + reach;
  const minZ = Math.min(...water.map((w) => w.z - w.radius)) - reach;
  const maxZ = Math.max(...water.map((w) => w.z + w.radius)) + reach;
  const dugNearWater = (dug ?? []).filter(
    (d) =>
      d.x + (d.radius ?? 1) >= minX &&
      d.x - (d.radius ?? 1) <= maxX &&
      d.z + (d.radius ?? 1) >= minZ &&
      d.z - (d.radius ?? 1) <= maxZ,
  );
  // Cortes que descem perto do nível do mar mudam o mar e os vales (cutFloodHeights), longe ou não da água pintada.
  const sea = LAYER1_TERRAIN.seaLevel;
  const dugLow = (dug ?? []).filter((d) => !dugNearWater.includes(d) && cutReachesWater(d, sea));
  return JSON.stringify([terrain ?? [], sculpt ?? [], water]) + JSON.stringify(dugNearWater) + JSON.stringify(dugLow);
}

/** Células abertas da Camada 1, guardadas pelo tamanho do mapa (ver buildLayer1). Ninguém altera o conjunto. */
let layer1OpenCells: { key: string; cells: Set<string> } | undefined;

export function buildLayer1(opts: BuildLayoutOptions = {}): LevelLayout {
  const base = layer1Base();
  const custom = getLayerCustom(1);
  // Relevo e água do mapa inteiro custam ~2 s: guardados enquanto as entradas não mudam. Pôr pedra, árvore ou prop no
  // editor refaz o layout no servidor, e sem isso a sala parava para todos a cada item.
  const { sig } = layer1ReliefSigs(custom);
  // Quem chama aceita esperar: usa o relevo e os lagos de antes e avisa por layer1WaterPending que falta recalcular.
  layer1WaterStale = !!layer1ReliefCache && layer1ReliefCache.sig !== sig && !!opts.deferRelief;
  if (layer1ReliefCache?.sig !== sig && !layer1WaterStale) adoptLayer1Relief(computeLayer1Relief(custom));
  // Cópia rasa: quem recebe o layout (o editor) troca campos do mapa sem mexer no cache. Os vetores não são alterados.
  const hm = { ...layer1ReliefCache!.hm };
  const maxX = hm.minX + (hm.cols - 1) * hm.cell;
  const maxZ = hm.minZ + (hm.rows - 1) * hm.cell;
  // As células abertas (~420 mil chaves) só dependem do tamanho do mapa: montadas uma vez. Refazer a cada edição
  // custava ~70 ms por pincelada no servidor, com a sala parada para todos (e o mesmo no editor do cliente).
  const openKey = `${hm.minX},${hm.minZ},${hm.cols},${hm.rows},${hm.cell}`;
  if (layer1OpenCells?.key !== openKey) {
    // Retângulo cheio de blocos abertos, sem guardar uma chave por bloco (eram ~1 milhão de textos no mapa grande).
    const margin = 3; // mantém os blocos abertos longe da borda do mapa
    const inside = (c: number, lo: number, hi: number) => c > lo + margin && c < hi - margin;
    let cx0 = Math.ceil(hm.minX / GRID_CELL) - 1;
    while (!inside((cx0 + 0.5) * GRID_CELL, hm.minX, maxX)) cx0++;
    let cx1 = Math.floor(maxX / GRID_CELL) + 1;
    while (!inside((cx1 + 0.5) * GRID_CELL, hm.minX, maxX)) cx1--;
    let cz0 = Math.ceil(hm.minZ / GRID_CELL) - 1;
    while (!inside((cz0 + 0.5) * GRID_CELL, hm.minZ, maxZ)) cz0++;
    let cz1 = Math.floor(maxZ / GRID_CELL) + 1;
    while (!inside((cz1 + 0.5) * GRID_CELL, hm.minZ, maxZ)) cz1--;
    layer1OpenCells = { key: openKey, cells: new RectCellSet(cx0, cx1, cz0, cz1) };
  }
  const openCells = layer1OpenCells.cells;
  const portals: Portal[] = [
    { x: hm.portal.x, z: hm.portal.z, radius: PORTAL_RADIUS, targetLayer: 2, yaw: hm.portal.yaw },
  ];
  return {
    radius: Math.hypot(Math.max(Math.abs(hm.minX), Math.abs(maxX)), Math.max(Math.abs(hm.minZ), Math.abs(maxZ))),
    openCells,
    rocks: (custom.rocks ?? []).map((r) => ({
      x: r.x,
      z: r.z,
      radius: r.radius ?? 1,
      height: r.height ?? 1.2,
      y: r.y,
      yaw: r.yaw,
      kind: r.kind,
    })),
    pillars: (custom.pillars ?? []).map((p) => ({
      x: p.x,
      z: p.z,
      radius: p.radius ?? 1.4,
      height: p.height ?? LAYER2_CEILING,
    })),
    ...editorExtras(custom),
    // Nascentes com a caverna do riacho: o modelo e a colisão da rocha do fundo.
    springCaves: springCaves(custom.surfacePaint),
    solids: [...propColliders(custom.props ?? []), ...springCaveColliders(springCaves(custom.surfacePaint))],
    lavaPools: [],
    rooms: [],
    portals: resolvePortals(custom, portals),
    heightmap: hm,
    seaLevel: hm.seaLevel,
    // Sala da caverna (fixa) + túneis que o editor cavou (ex.: minhoca na parede). Sem repetir a sala.
    tunnels: [
      ...base.tiles,
      ...(custom.tunnels ?? []).filter(
        (t) => typeof t.yaw === 'number' && !base.tiles.some((b) => Math.hypot(b.x - t.x, b.z - t.z) < 0.01),
      ),
    ],
    cave: base.cave,
    terrain: custom.terrain,
    // Pintura do chão (Terra, Grama, Rocha, Caminho): na Camada 1 é só visual (ver TerrainMaterial no cliente).
    surfacePaint: custom.surfacePaint ?? [],
    sculpt: custom.sculpt ?? [],
    dug: custom.dug ?? [],
  };
}

export function buildLayout(layerId: number, opts: BuildLayoutOptions = {}): LevelLayout {
  if (layerId === 3) return buildLayer3();
  return layerId === 1 ? buildLayer1(opts) : buildLayer2(2);
}
