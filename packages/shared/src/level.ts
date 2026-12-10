// Layout das camadas, gerado a partir de uma semente fixa por camada.
// A área jogável é uma malha de blocos abertos/sólidos (tipo Roblox/Minecraft): o mapa começa
// como uma caverna pequena cercada de rocha sólida, e o modo construtor abre blocos para esculpir
// e crescer o mapa livremente. Cliente (visual) e servidor (colisão) chegam exatamente às mesmas
// posições, porque os dois rodam este mesmo código com os mesmos dados.

import {
  GRID_CELL,
  LAYER_CEILING,
  PORTAL_RADIUS,
  CREATURE_KINDS,
  isCreatureKind,
  type CreatureKind,
  LAYER1_WATER_MARGIN,
  LAYER1_CUT_WATER_REACH,
} from './constants.ts';
import { isPickupKind, isPickupSize } from './pickups.ts';
import {
  MERCHANT_SPOT,
  MERCHANT_STALL,
  OWN_WORLD,
  OWN_WORLD_PORTAL,
  WORLD_EXIT_PORTAL,
  WORLD_SEA_LEVEL,
  isWorldLayer,
  worldTerrain,
} from './world.ts';
import { SUBTERRA, SUBTERRA_LAYER, SUBTERRA_ORIGIN, subterraTerrain } from './subterra.ts';
import { buildCave, caveAccessDug, caveAccessTrail, caveDescentDug, caveRoomDug, type CaveLayout } from './cave.ts';
import { propColliders, springCaveColliders, springCaves, type SpringCave } from './props.ts';
import {
  DIG_EXTENT,
  editShapes,
  editedTop,
  waterFloorSpan,
  seaInfo,
  groundHeight,
  terrainBumpAt,
  underVoid,
  valleyBeach,
  valleyLakeBed,
  type SeaInfo,
} from './terrain.ts';
import layer1HeightRaw from './layer1-height.json' with { type: 'json' };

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
  /** Portal do próprio jogo: o editor não mexe nele nem o grava na lista de portais da camada. */
  fixed?: boolean;
  /** Altura (m) perto da qual fica o chão do portal (sala debaixo do morro); sem ela, o relevo (ver portalFloor). */
  y?: number;
}

/**
 * Uma edição de volume (Camada 1). Sem `kind` é o corte de rocha (Remover bloco). `kind`: 'add' (Criar), 'raise'
 * (Elevar), 'lower' (Rebaixar), 'flat' (Aplainar antigo, enche a bola toda), 'level' (Aplainar: plano na altura `y`,
 * enchendo só onde já há chão), 'box' (tábua da ponte de madeira: caixa com topo inclinado), 'smooth' (Alisar, plano
 * inclinado: `delta` é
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
  /** Caixa (kind 'box'): meio comprimento (m) ao longo de `yaw`; `radius` é a meia largura e `height` a espessura. */
  length?: number;
  /** Obra de pedra do editor (ponte ou escada) de que a pincelada faz parte: é removida junto com as outras. */
  group?: string;
}

/** Mapa subterrâneo embaixo do relevo: chão e teto por ponto (Subterra), com a origem dele em (x, y, z) do mundo. */
export interface UnderMap {
  x: number;
  y: number;
  z: number;
  map: Heightmap;
}

export interface LevelLayout {
  /** Galerias embaixo da ilha: um vão a mais em cada coluna de rocha (ver underVoid em terrain.ts). */
  under?: UnderMap;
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
  /**
   * Cortes fixos do mapa, aplicados antes de `dug` e fora do editor (que reescreve `dug` com as próprias edições):
   * a sala da caverna da Camada 1 (caveRoomDug).
   */
  fixedDug?: DugEdit[];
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
  /** O chão segue a máscara de lava (lavaAt): líquida como água na física. */
  lavaMask?: boolean;
  /** Paredões com lajes de pedra (cliffRocks.ts), no desenho e na física. */
  cliffRocks?: boolean;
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
  /** Mapa de alturas: o chão vem dele. Sem ele o chão é plano em y = 0 (só páginas de teste). */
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
  /**
   * Teto de rocha (camada subterrânea): altura (cm) da base do teto em cada ponto da grade, na mesma grade de `data`;
   * NaN onde é céu aberto. A coluna vira duas faixas de rocha, até o chão e a partir do teto (ver ceilingHeight e
   * editSpans em terrain.ts). Teto no chão ou abaixo dele é rocha maciça (parede). Sem o campo, nada muda.
   */
  ceilingData?: Float32Array;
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

/**
 * Camadas que existem hoje: o destino de um portal é uma delas. Só a 1: a Subterra (antiga 2) fica embaixo da ilha, no
 * mesmo mapa, e o portal fica para trocar de mundo. Portais salvos que levavam a outras são ignorados (resolvePortals).
 */
export const PORTAL_LAYERS: readonly number[] = [1];

/** Camada válida para entrar: a pedida, se existe ou é o número de um mundo de jogador (o servidor confere no banco), senão a 1 (ex.: jogador que saiu do jogo numa camada removida). */
export function existingLayer(layerId: unknown): number {
  const n = Number(layerId);
  if (isWorldLayer(n)) return n;
  return PORTAL_LAYERS.includes(n) ? n : 1;
}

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
  /** Marca da linha salva da Subterra no banco (o id 2 era das Ilhas Suspensas; ver loadLayerCustom no servidor). */
  mundo?: string;
  /** Posições do portal e do mercador quando o mapa vem pronto (substitui a caverna semente). */
  portal?: Vec2;
  merchant?: Vec2;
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

/** Dados do editor da Camada 1 (do banco; vazios até o servidor ou o cliente carregarem). */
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

/**
 * Blocos abertos de um mapa de alturas: o retângulo cheio do mapa menos uma margem na borda, sem guardar uma chave por
 * bloco (eram ~1 milhão de textos no mapa grande). A rocha de verdade vem do relevo e do teto, não daqui.
 */
function mapOpenCells(hm: Heightmap): RectCellSet {
  const maxX = hm.minX + (hm.cols - 1) * hm.cell;
  const maxZ = hm.minZ + (hm.rows - 1) * hm.cell;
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
  return new RectCellSet(cx0, cx1, cz0, cz1);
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
  if (layer1OpenCells?.key !== openKey) layer1OpenCells = { key: openKey, cells: mapOpenCells(hm) };
  const openCells = layer1OpenCells.cells;
  const layout: LevelLayout = {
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
      height: p.height ?? LAYER_CEILING,
    })),
    ...editorExtras(custom),
    // Nascentes com a caverna do riacho: o modelo e a colisão da rocha do fundo.
    springCaves: springCaves(custom.surfacePaint),
    solids: [
      ...propColliders([...(custom.props ?? []), MERCHANT_STALL]),
      ...springCaveColliders(springCaves(custom.surfacePaint)),
    ],
    lavaPools: [],
    lavaMask: true,
    cliffRocks: true,
    rooms: [{ ...MERCHANT_SPOT, radius: 3, feature: 'merchant', wallHeight: 0 }],
    // O único portal de fábrica leva ao mundo do jogador; a Subterra se alcança a pé.
    portals: [
      ...resolvePortals(custom, []),
      { ...OWN_WORLD_PORTAL, radius: PORTAL_RADIUS, targetLayer: OWN_WORLD, fixed: true },
    ],
    heightmap: hm,
    seaLevel: hm.seaLevel,
    // Sala da caverna (fixa) + túneis que o editor cavou (ex.: minhoca na parede). Sem repetir a sala.
    // A sala da caverna é feita de cortes fixos (fixedDug); os módulos de túnel antigos dela não entram mais, nem as
    // cópias salvas deles.
    fixedDug: caveRoomDug(base.cave),
    tunnels: [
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
  // Caminho do vale até a boca (cortes fixos), medido no relevo sem as edições do editor. Entra antes da rampa e
  // da sala: na boca as pinceladas da rampa da caverna valem por cima das do caminho.
  layout.fixedDug = [...caveAccessDug({ ...layout, dug: [] }, base.cave), ...layout.fixedDug!];
  // A Subterra fica embaixo da ilha, na mesma física: um vão a mais na rocha, ligado à sala da caverna pela descida.
  const o = SUBTERRA_ORIGIN;
  layout.under = { ...o, map: subterraTerrain() };
  layout.lavaPools = SUBTERRA.lava.map((p) => ({ x: p.x + o.x, z: p.z + o.z, y: o.y, radius: p.radius, height: 0.5 }));
  // Coletáveis do gerador: `y` é a altura sobre o relevo (aqui negativa, até o chão da galeria).
  layout.pickups = [
    ...(layout.pickups ?? []),
    ...SUBTERRA.coletaveis.map((p) => {
      const x = p.x + o.x;
      const z = p.z + o.z;
      return { ...p, x, z, y: (underVoid(layout, x, z)?.lo ?? o.y) + p.y - groundHeight(layout, x, z) };
    }),
  ];
  layout.fixedDug.push(...caveDescentDug(base.cave));
  // A trilha de terra desenhada por cima dele (as do editor continuam em custom.trails).
  layout.trails = [...(layout.trails ?? []), ...caveAccessTrail(base.cave)];
  return layout;
}

let subterraOpenCells: RectCellSet | undefined;
let subterraPortal: { x: number; z: number; yaw: number } | undefined;

/** Distância (m) do centro do Salão da Chegada ao portal de volta para a Camada 1. */
const SUBTERRA_PORTAL_DIST = 12;
/** Raio (m) em volta do portal que precisa de chão plano e teto alto (o modelo tem 4,5 m). */
const SUBTERRA_PORTAL_CLEAR = 3;

/**
 * Portal da Subterra de volta à Camada 1: no Salão da Chegada (a origem), a SUBTERRA_PORTAL_DIST do centro, na direção
 * em que o chão em volta é plano e o teto mais alto, virado para o centro (quem chega olha para o salão).
 */
function subterraPortalSpot(hm: Heightmap): { x: number; z: number; yaw: number } {
  const ceil = hm.ceilingData!;
  const at = (x: number, z: number) => {
    const i = Math.round((x - hm.minX) / hm.cell);
    const j = Math.round((z - hm.minZ) / hm.cell);
    const k = j * hm.cols + i;
    return { g: hm.data[k] / 100, c: ceil[k] / 100 };
  };
  const center = at(0, 0).g;
  let best = { x: 0, z: SUBTERRA_PORTAL_DIST, yaw: Math.PI, score: -Infinity };
  for (let n = 0; n < 48; n++) {
    const ang = (n / 48) * Math.PI * 2;
    const px = Math.sin(ang) * SUBTERRA_PORTAL_DIST;
    const pz = Math.cos(ang) * SUBTERRA_PORTAL_DIST;
    let score = Infinity;
    for (let dz = -SUBTERRA_PORTAL_CLEAR; dz <= SUBTERRA_PORTAL_CLEAR; dz++) {
      for (let dx = -SUBTERRA_PORTAL_CLEAR; dx <= SUBTERRA_PORTAL_CLEAR; dx++) {
        if (Math.hypot(dx, dz) > SUBTERRA_PORTAL_CLEAR) continue;
        const p = at(px + dx, pz + dz);
        score = Math.min(score, p.c - p.g - 4 * Math.abs(p.g - center));
      }
    }
    if (score > best.score) best = { x: px, z: pz, yaw: ang + Math.PI, score };
  }
  return { x: best.x, z: best.z, yaw: best.yaw };
}

/**
 * Subterra (Camada 2): chão e teto do mapa gerado (subterra.ts), sem mar nem portal de fábrica, com as poças de lava
 * e os coletáveis do gerador mais o que o editor puser. As pinceladas de volume (`dug`) valem por cima do teto.
 */
export function buildSubterra(): LevelLayout {
  const hm = subterraTerrain();
  subterraOpenCells ??= mapOpenCells(hm);
  subterraPortal ??= subterraPortalSpot(hm);
  const custom = getLayerCustom(SUBTERRA_LAYER);
  const extras = editorExtras(custom);
  const maxX = hm.minX + (hm.cols - 1) * hm.cell;
  const maxZ = hm.minZ + (hm.rows - 1) * hm.cell;
  return {
    radius: Math.hypot(Math.max(Math.abs(hm.minX), Math.abs(maxX)), Math.max(Math.abs(hm.minZ), Math.abs(maxZ))),
    openCells: subterraOpenCells,
    rocks: (custom.rocks ?? []).map((r) => ({
      x: r.x,
      z: r.z,
      radius: r.radius ?? 1,
      height: r.height ?? 1.2,
      y: r.y,
      yaw: r.yaw,
      kind: r.kind,
    })),
    pillars: (custom.pillars ?? []).map((p) => ({ x: p.x, z: p.z, radius: p.radius ?? 1.4, height: p.height ?? 12 })),
    ...extras,
    pickups: [...SUBTERRA.coletaveis, ...extras.pickups],
    lavaPools: SUBTERRA.lava.map((p) => ({ x: p.x, z: p.z, radius: p.radius, height: 0.5 })),
    rooms: [],
    portals: resolvePortals(custom, [{ ...subterraPortal, radius: PORTAL_RADIUS, targetLayer: 1 }]),
    heightmap: { ...hm },
    tunnels: custom.tunnels ?? [],
    terrain: custom.terrain,
    surfacePaint: custom.surfacePaint ?? [],
    sculpt: custom.sculpt ?? [],
    dug: custom.dug ?? [],
  };
}

let worldOpenCells: RectCellSet | undefined;

/**
 * Mundo de um jogador (world.ts): a ilha inicial mais o que o dono construiu. O relevo de base nunca muda; cavar,
 * elevar e aplainar são edições de volume (`dug`), como na Camada 1.
 */
export function buildWorld(layerId: number): LevelLayout {
  const hm = worldTerrain();
  hm.sea ??= seaInfo(hm, WORLD_SEA_LEVEL, undefined);
  worldOpenCells ??= mapOpenCells(hm);
  const custom = getLayerCustom(layerId);
  return {
    radius: Math.hypot(hm.minX, hm.minZ),
    openCells: worldOpenCells,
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
      height: p.height ?? LAYER_CEILING,
    })),
    ...editorExtras(custom),
    pickups: [],
    creatures: mapCreatures(custom), // só as defesas (guardas e torres)
    terrain: [],
    lavaPools: [],
    rooms: [],
    portals: [{ ...WORLD_EXIT_PORTAL, radius: PORTAL_RADIUS, targetLayer: 1, fixed: true }],
    heightmap: { ...hm },
    seaLevel: WORLD_SEA_LEVEL,
    tunnels: [],
    surfacePaint: custom.surfacePaint ?? [],
    sculpt: [],
    dug: custom.dug ?? [],
  };
}

/**
 * Layout de uma camada. A Camada 1 é a ilha; a 2 (Subterra) já se monta, mas ainda não está em PORTAL_LAYERS
 * (ninguém entra nela até o cliente desenhar o teto). Qualquer outro número dá a Camada 1.
 */
export function buildLayout(layerId: number, opts: BuildLayoutOptions = {}): LevelLayout {
  if (isWorldLayer(layerId)) return buildWorld(layerId);
  if (layerId === SUBTERRA_LAYER) return buildSubterra();
  return buildLayer1(opts);
}
