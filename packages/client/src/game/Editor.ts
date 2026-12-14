import { Color3 } from '@babylonjs/core/Maths/math.color';
import '@babylonjs/core/Meshes/instancedMesh';
import '@babylonjs/loaders/glTF/2.0/glTFLoader';
import { importarModelo as ImportMeshAsync } from './importarModelo.ts';
import type { LinesMesh } from '@babylonjs/core/Meshes/linesMesh';
import { Vector3 } from '@babylonjs/core/Maths/math.vector';
import { Mesh } from '@babylonjs/core/Meshes/mesh';
import { MeshBuilder } from '@babylonjs/core/Meshes/meshBuilder';
import { StandardMaterial } from '@babylonjs/core/Materials/standardMaterial';
import { TransformNode } from '@babylonjs/core/Meshes/transformNode';
import type { Scene } from '@babylonjs/core/scene';
import {
  CAVE_ACCESS_TRAIL,
  caveOffset,
  propColliders,
  springCaveColliders,
  springCaves,
  SPRING_RADIUS,
  LAYER1_CEILING,
  LAYER_CEILING,
  TUNNEL_LENGTH,
  solidSpans,
  walkFloor,
  isBlockedGround,
  GRID_CELL,
  PIECE_LEVEL,
  PIECE_SHAPES,
  piecesTopAt,
  applySurfacePaint,
  layer1Water,
  layer1ReliefSig,
  LAYER1_WATER_DEFER_MS,
  applySculpt,
  layer1Base,
  pointSolid,
  inVoxelRegion,
  SMOOTH_BAND,
  VOLUME_STEP,
  TRAIL_ROAD_SLOPE,
  trailRoadProfile,
  trailRoadStrokes,
  PICKUPS,
  PICKUP_KINDS,
  PICKUP_SIZE_KINDS,
  type PickupSize,
  MERCHANT_STALL,
  PORTAL_LAYERS,
  isWorldLayer,
  type WorldEdit,
  SUBTERRA_LAYER,
  portalClearance,
  portalFloor,
  PORTAL_RADIUS,
  PROPS,
  PROP_KINDS,
  groundHeight,
  type LevelLayout,
  CREATURE_KINDS,
  CREATURE_LABELS,
  isCreatureKind,
  type CreatureKind,
  propFootprint,
  propSink,
  settleHeight,
  HOUSE_PIECES,
  HOUSE_PIECE_LABELS,
  isHousePiece,
  raycastPieces,
  type HousePiece,
  type PlacedPiece,
} from '@ambar/shared';
import { createBulbMesh, refreshCeilingLights } from './CeilingLights.ts';
import { createGrassPatch } from './Grass.ts';
import { createPickupMesh } from './RemotePickups.ts';
import { createPortalVisual } from './Portal.ts';
import { MeshyCreature, creatureSpec } from './MeshyCreature.ts';
import { ROCK_KINDS, ROCK_LABELS, rockKindOf, rockMesh, type RockKind } from './Rocks.ts';
import { TREE_KINDS, TREE_LABELS, createTreeMesh, treeKindOf, type TreeKind } from './Trees.ts';
import {
  NATURE_MODELS,
  isNatureKind,
  loadNatureVariant,
  natureFootprint,
  natureSink,
  natureVariant,
} from './NatureModels.ts';
import { rebuildLevel1Terrain } from './Level1.ts';
import { addPieceInstance, addTunnelModule } from './Pieces.ts';
import { addPillarInstance } from './Pillar.ts';
import { refreshReliefGround } from './Relief.ts';
import { refreshSpringCaves } from './Props.ts';
import { ROAD_PREFIX, WHEAT_PREFIX, refreshTrails } from './Trails.ts';
import { authHeaders, serverUrl } from '../net/Network.ts';
import { StoneTools } from './StoneTools.ts';

/** Altura (m) em que a ilha flutuante nasce. */
const ISLAND_HEIGHT = 4;
/** Quanto cada clique do pincel de terreno sobe ou desce o chão (m). */
const TERRAIN_STEP = 0.75;
/** Raio (m) do pincel de elevar/rebaixar no tamanho 1x; o tamanho vai de 0,25x (0,4 m) a 4x (6 m). */
const TERRAIN_BRUSH_RADIUS = 1.5;
/** Tentativas (e intervalo, ms) de salvar um item quando o servidor está fora do ar ou reiniciando. */
const SAVE_RETRIES = 30;
const SAVE_RETRY_MS = 2000;
const MIN_SIZE = 0.25;
const MAX_SIZE = 4;

/** Passos guardados para o Ctrl+Z do editor. */
const UNDO_LIMIT = 100;

export type EditorTool =
  | 'rock'
  | 'pillar'
  | 'mushroom'
  | 'tree'
  | 'grass'
  | 'path'
  | 'trail'
  | 'island'
  | 'raise'
  | 'lower'
  | 'paintDirt'
  | 'paintWater'
  | 'spring'
  | 'paintGrass'
  | 'paintRock'
  | 'paintPath'
  | 'createGround'
  | 'removeGround'
  | 'tunnel'
  | 'dig'
  | 'flatten'
  | 'smooth'
  | 'pieceBlock'
  | 'pieceSlab'
  | 'pieceStairs'
  | 'pieceWall'
  | 'pieceBridge'
  | HousePiece
  | 'steps'
  | 'pickup'
  | 'creature'
  | 'portal'
  | 'prop'
  | 'light'
  | 'bridge'
  | 'stoneStairs';

/** Pincéis de superfície e o tipo gravado no mapa de alturas. */
const PAINT_TOOLS: Partial<Record<EditorTool, { kind: string; label: string; color: Color3 }>> = {
  paintDirt: { kind: 'd', label: 'Terra', color: new Color3(0.6, 0.38, 0.2) },
  paintWater: { kind: 'w', label: 'Água', color: new Color3(0.25, 0.6, 0.95) },
  // Nascente: um ponto de água (raio SPRING_RADIUS). Na encosta vira rio que desce até o mar ou outra água; no buraco
  // enche um lago que transborda e segue rio abaixo (computeWaterFlow, shared/water.ts).
  spring: { kind: 'w', label: 'Nascente', color: new Color3(0.35, 0.85, 1) },
  paintGrass: { kind: 'g', label: 'Grama (chão)', color: new Color3(0.4, 0.8, 0.25) },
  paintRock: { kind: 'r', label: 'Rocha', color: new Color3(0.6, 0.6, 0.65) },
  paintPath: { kind: 'p', label: 'Caminho (chão)', color: new Color3(0.9, 0.78, 0.5) },
  // Criar usa o último tipo escolhido em Pintar; Remover abre vazio.
  createGround: { kind: 'd', label: 'Criar terreno', color: new Color3(0.4, 1, 0.5) },
  removeGround: { kind: '.', label: 'Remover terreno', color: new Color3(1, 0.3, 0.25) },
};
/** Pincéis de relevo: Aplainar deixa plano na altura do primeiro clique; Alisar suaviza os polígonos. */
const SCULPT_TOOLS: Partial<Record<EditorTool, { kind: string; label: string; color: Color3 }>> = {
  flatten: { kind: 'flat', label: 'Aplainar', color: new Color3(1, 0.9, 0.3) },
  smooth: { kind: 'smooth', label: 'Alisar', color: new Color3(0.4, 0.95, 0.85) },
};
/**
 * Camada 1: pincéis de relevo que trabalham em volume, como o Remover bloco (bola na mira, segurar continua, roda do
 * mouse muda o tamanho). Cada pincelada vira uma edição em `dug`; `op` vai em `kind` (sem op = corte de rocha).
 */
const VOLUME_TOOLS: Partial<Record<EditorTool, { op?: string; label: string; done: string; color: Color3 }>> = {
  dig: { label: 'Remover bloco', done: 'removida', color: new Color3(1, 0.45, 0.2) },
  removeGround: { label: 'Remover', done: 'removida', color: new Color3(1, 0.45, 0.2) },
  createGround: { op: 'add', label: 'Criar', done: 'criada', color: new Color3(0.35, 0.95, 0.45) },
  raise: { op: 'raise', label: 'Elevar', done: 'elevada', color: new Color3(0.3, 0.9, 0.4) },
  lower: { op: 'lower', label: 'Rebaixar', done: 'rebaixada', color: new Color3(0.95, 0.55, 0.2) },
  flatten: { op: 'level', label: 'Aplainar', done: 'aplainada', color: new Color3(1, 0.9, 0.3) },
  smooth: { op: 'smooth', label: 'Alisar', done: 'alisada', color: new Color3(0.4, 0.95, 0.85) },
};
/** Intervalo (ms) entre pinceladas segurando o botão: Elevar e Rebaixar repetem no mesmo lugar, então vão mais devagar. */
const VOLUME_REPEAT_MS = 180;
const VOLUME_STACK_MS = 300;
/** Peças de construção encaixáveis. */
const PIECE_TOOLS: Partial<Record<EditorTool, { kind: string; label: string }>> = {
  pieceBlock: { kind: 'block', label: 'Bloco' },
  pieceSlab: { kind: 'slab', label: 'Piso' },
  pieceStairs: { kind: 'stairs', label: 'Escada' },
  pieceWall: { kind: 'wall', label: 'Muro' },
  pieceBridge: { kind: 'bridge', label: 'Ponte de madeira (peça)' },
  // Kit de casa: a ferramenta tem o mesmo nome do tipo da peça.
  ...Object.fromEntries(HOUSE_PIECES.map((k) => [k, { kind: k, label: HOUSE_PIECE_LABELS[k] }])),
};
/** Paredes e afins do kit de casa: só cabe uma delas por aresta e andar. */
const HOUSE_EDGE_FILL = new Set<string>(['houseWall', 'houseDoor', 'houseWindow', 'houseRailing', 'houseGable']);
/** Ferramenta do kit de casa sob uso, ou null. */
const houseKind = (tool: EditorTool): HousePiece | null => (isHousePiece(tool) ? tool : null);
/** Distância (m) do ponto editado quando a mira não encontra chão. */
const AIM_FREE_REACH = 10;
/** Distância máxima (m) do jogador à ponta de um túnel para o módulo novo emendar nela. */
const TUNNEL_JOIN_REACH = 7;
/** Meia largura padrão (m) da Trilha; o tamanho escolhido multiplica. */
const TRAIL_HALF_WIDTH = 1.1;
/** Distância (m) entre os pontos de uma trilha ao arrastar. */
const TRAIL_POINT_SPACING = 1.5;
/** Pontos do contorno do pincel. */
const BRUSH_RING_POINTS = 48;
/** Quanto cada clique do pincel de chão sobe o terreno no modo criar (m). */
const CREATE_LAYER_HEIGHT = 0.75;
/** Até onde (m) um terreno criado no vazio procura terra ou peça para se prender. */
const ANCHOR_REACH = 7;
/** Intervalo mínimo (ms) entre refazer a malha do terreno enquanto se arrasta o pincel. */
const TERRAIN_REBUILD_MS = 250;

export type ItemAction = 'remove' | 'rotate' | 'grow' | 'shrink' | 'sink' | 'target' | 'move';
export interface ItemMenu {
  title: string;
  actions: { id: ItemAction; label: string }[];
}

/** Quanto cada clique de aumentar/diminuir muda o tamanho do item. */
const RESIZE_FACTOR = 1.25;
/** Passo do giro pelo menu (rad). */
const ROTATE_STEP = Math.PI / 12;
const MODEL_TOOLS: EditorTool[] = ['tree', 'rock', 'mushroom', 'path', 'island', 'steps'];
/** Arquivos das ferramentas com modelo fixo (os que não estão aqui usam public/assets/camada1/models/<nome>.glb). */
const MODEL_FILES: Record<string, string> = {
  rock: '/assets/meshy/rocha-penhasco.glb',
  mushroom: '/assets/meshy/cogumelo-gigante.glb',
  steps: '/assets/meshy/escada-pedra.glb',
};

interface PlacedItem {
  /** Tamanho do coletável (PICKUP_SIZES). */
  size?: PickupSize;
  tool: EditorTool;
  x: number;
  z: number;
  radius?: number;
  height?: number;
  scale?: number;
  /** Elevação da base acima do chão (m): itens empilhados sobre outros. */
  y?: number;
  /** Giro (rad) das peças de caminho. */
  yaw?: number;
  /** Ajuste de altura do terreno (m, negativo = depressão); o raio do pincel fica em `radius`. */
  delta?: number;
  /** Caixa da ponte de madeira (pincelada `box`): meio comprimento (m). */
  length?: number;
  /** Tipo do coletável (chave do item entregue no inventário); no portal, a camada de destino ("1", "2" ou "3"). */
  kind?: string;
  /** Obra de pedra (ponte ou escada) de que a pincelada faz parte: o clique direito remove a obra inteira. */
  group?: string;
  /** Visual criado pelo editor (só nos itens novos; os que já existiam são desenhados pelo nível). */
  mesh?: TransformNode;
}

/**
 * Modo construtor (dev-only), tipo Roblox/Minecraft: o mapa é uma malha de blocos de rocha.
 * Mira no chão para colocar pedras/colunas/cogumelos/árvores; "S" salva.
 * Tudo que você coloca ou remove vale na hora (visual, colisão no servidor e no cliente) e é
 * salvo sozinho no banco; "S" só força um salvamento.
 */
export class Editor {
  active = false;
  tool: EditorTool = 'rock';
  /** Multiplicador de tamanho dos próximos itens (1 = tamanho padrão). */
  size = 1;
  /** Modo empilhar: o item novo apoia sobre a pedra ou o cogumelo que estiver embaixo da mira. */
  stack = false;
  /** Giro (rad) das próximas peças de caminho. */
  rotation: number | null = null;
  /** Tipo do próximo coletável a colocar. */
  pickupKind = PICKUP_KINDS[0];
  pickupSize: PickupSize = PICKUP_SIZE_KINDS[0];
  creatureKind: CreatureKind = CREATURE_KINDS[0];
  /** Tipo do próximo modelo de cenário. */
  propKind = PROP_KINDS[0];
  /** Camada para onde o próximo portal leva (nunca a própria camada). */
  portalTarget: number;
  /** Tipo da próxima árvore (B troca). */
  treeKind: TreeKind = 'broadleaf';
  /** Tipo da próxima pedra (B troca). */
  rockKind: RockKind = 'pile';
  private pickupMaterials = new Map<string, StandardMaterial>();
  /** Giro sorteado para o próximo item enquanto o giro está em automático. */
  private nextAutoYaw = Math.random() * Math.PI * 2;

  /** Botão esquerdo apertado: com a grama, arrastar pinta uma área contínua. */
  painting = false;
  private lastPaint: { x: number; z: number } | null = null;
  /** Id da trilha da passada atual (ferramenta Trilha): cada vez que se segura o botão começa uma trilha nova. */
  private trailId = '';
  /** Trilha de terra ou estrada de pedra (mesma ferramenta, id da passada diferente). */
  private trailStyle: 'dirt' | 'stone' | 'wheat' = 'dirt';
  /**
   * Estrada da Trilha (Camada 1): ao soltar o botão, a passada esculpe o relevo numa pista plana de lado a lado, com a
   * subida limitada (trailRoad.ts). `width` = largura total (m) no tamanho 1; a roda do mouse multiplica.
   */
  private trailRoad = { carve: true, width: TRAIL_HALF_WIDTH * 2, slope: TRAIL_ROAD_SLOPE };

  private items: PlacedItem[] = [];
  /** Ctrl+Z: cada entrada é o que um clique (ou uma passada segurando o botão) colocou. */
  private undoStack: PlacedItem[][] = [];
  /** O próximo item colocado abre um passo novo de desfazer (vira true ao soltar o botão). */
  private undoNewStep = true;
  private cursor: Mesh;
  private cursorVisible = false;
  /** Prévia do item da ferramenta atual, que segue a mira. */
  private ghost: TransformNode | null = null;
  private ghostTool: EditorTool | null = null;
  private models = new Map<string, Mesh[]>();
  /** Anel que marca o item que o clique direito vai editar. */
  private highlight: Mesh;
  /** Destaque ligado/desligado (tecla H). */
  highlightOn = true;
  private loading = new Set<string>();
  /** Ponte de pedra e Escada de pedra (pontas/caminho, prévia, opções e conferência da travessia). */
  readonly stone: StoneTools;

  constructor(
    private scene: Scene,
    private layerId: number,
    private level: LevelLayout,
    private onStatus: (text: string) => void,
  ) {
    if (isWorldLayer(layerId)) this.creatureKind = 'guarda';
    this.portalTarget = PORTAL_LAYERS.find((l) => l !== layerId) ?? 1;
    this.stone = new StoneTools(scene, level, onStatus);
    this.cursor = MeshBuilder.CreateSphere('editor-cursor', { diameter: 0.4 }, scene);
    const mat = new StandardMaterial('editor-cursor-mat', scene);
    mat.emissiveColor = new Color3(1, 1, 0.3);
    mat.disableLighting = true;
    this.cursor.material = mat;
    this.cursor.isPickable = false;
    this.cursor.setEnabled(false);

    this.highlight = MeshBuilder.CreateTorus(
      'editor-highlight',
      { diameter: 2, thickness: 0.05, tessellation: 48 },
      scene,
    );
    const hm = new StandardMaterial('editor-highlight-mat', scene);
    hm.emissiveColor = new Color3(1, 0.85, 0.2);
    hm.disableLighting = true;
    this.highlight.material = hm;
    this.highlight.isPickable = false;
    this.highlight.setEnabled(false);

    // Objetos já existentes no mapa entram como itens editáveis (aparecem como marcadores ao ligar o editor).
    for (const r of level.rocks)
      this.addExisting('rock', r.x, r.z, {
        radius: r.radius,
        height: r.height,
        y: r.y,
        yaw: r.yaw,
        kind: rockKindOf(r.kind),
      });
    for (const p of level.pillars) this.addExisting('pillar', p.x, p.z, { radius: p.radius, height: p.height });
    for (const m of level.mushrooms) this.addExisting('mushroom', m.x, m.z, { scale: m.scale, y: m.y, yaw: m.yaw });
    for (const g of level.grass ?? []) this.addExisting('grass', g.x, g.z, { scale: g.scale });
    for (const q of level.paths ?? []) this.addExisting('path', q.x, q.z, { scale: q.scale, yaw: q.yaw });
    // A trilha do caminho da caverna é do mapa (cave.ts), não do editor: não vira item editável.
    for (const t of level.trails ?? [])
      if (t.kind !== CAVE_ACCESS_TRAIL) this.addExisting('trail', t.x, t.z, { radius: t.radius, kind: t.kind });
    for (const t of level.terrain ?? [])
      this.addExisting(t.delta >= 0 ? 'raise' : 'lower', t.x, t.z, { radius: t.radius, delta: t.delta });
    for (const p of level.surfacePaint ?? []) {
      const tool =
        p.kind === '.'
          ? 'removeGround'
          : p.y !== undefined
            ? 'createGround'
            : p.kind === 'w' && p.radius <= SPRING_RADIUS
              ? 'spring'
              : (Object.keys(PAINT_TOOLS) as EditorTool[]).find(
                  (t) => PAINT_TOOLS[t]!.kind === p.kind && t !== 'createGround' && t !== 'spring',
                );
      if (tool) this.addExisting(tool, p.x, p.z, { radius: p.radius, kind: p.kind, y: p.y, yaw: p.yaw });
    }
    for (const t of level.sculpt ?? [])
      this.addExisting(t.kind === 'flat' ? 'flatten' : 'smooth', t.x, t.z, { radius: t.radius, kind: t.kind, y: t.y });
    // Na Camada 1 a sala da caverna vem do próprio mapa (não é item do editor): só entram os túneis cavados.
    const fixedTiles = this.layerId === 1 ? layer1Base().tiles : [];
    for (const t of level.tunnels ?? []) {
      if (fixedTiles.some((b) => Math.hypot(b.x - t.x, b.z - t.z) < 0.01)) continue;
      this.addExisting('tunnel', t.x, t.z, { y: t.y, yaw: t.yaw });
    }
    for (const d of level.dug ?? [])
      this.addExisting('dig', d.x, d.z, {
        y: d.y,
        radius: d.radius,
        kind: d.kind,
        height: d.height,
        yaw: d.yaw,
        delta: d.delta,
        length: d.length,
        group: d.group,
      });
    for (const p of level.pieces ?? []) {
      const tool = (Object.keys(PIECE_TOOLS) as EditorTool[]).find((t) => PIECE_TOOLS[t]!.kind === p.kind);
      if (tool) this.addExisting(tool, p.x, p.z, { y: p.y, yaw: p.yaw, kind: p.kind, scale: p.scale });
    }
    for (const q of level.steps ?? []) this.addExisting('steps', q.x, q.z, { scale: q.scale, yaw: q.yaw });
    for (const q of level.islands ?? []) this.addExisting('island', q.x, q.z, { scale: q.scale, yaw: q.yaw, y: q.y });
    for (const t of level.trees ?? [])
      this.addExisting('tree', t.x, t.z, { scale: t.radius / 0.8, y: t.y, yaw: t.yaw, kind: treeKindOf(t.kind) });
    for (const l of level.ceilingLights ?? []) this.addExisting('light', l.x, l.z, { scale: l.scale });
    for (const q of level.props ?? []) this.addExisting('prop', q.x, q.z, { kind: q.kind, scale: q.scale, yaw: q.yaw });
    for (const p of level.pickups ?? []) this.addExisting('pickup', p.x, p.z, { kind: p.kind, y: p.y });
    for (const c of level.creatures ?? []) this.addExisting('creature', c.x, c.z, { kind: c.kind, scale: c.scale });
    // Portais do próprio jogo ficam fora do editor: não se movem nem se removem.
    this.fixedPortals = level.portals.filter((p) => p.fixed);
    for (const p of level.portals.filter((q) => !q.fixed))
      this.addExisting('portal', p.x, p.z, { yaw: p.yaw ?? 0, kind: String(p.targetLayer) });
  }

  /** Próxima camada de destino para um portal desta camada (as outras, em ordem; Shift volta). */
  private nextPortalTarget(from: number, back = false): number {
    const options = PORTAL_LAYERS.filter((l) => l !== this.layerId);
    const i = options.indexOf(from as (typeof PORTAL_LAYERS)[number]);
    return options[(i + (back ? -1 : 1) + options.length) % options.length] ?? from;
  }

  /** Escolhe o tipo da próxima pedra (seletor visual). */
  setRockKind(kind: RockKind) {
    this.rockKind = kind;
    this.ghostTool = null;
    this.onStatus(`Ferramenta: ${this.toolName('rock')} · tamanho ${this.size}x`);
  }

  /** Escolhe o próximo monstro (aba Monstros do menu). */
  setCreatureKind(kind: string) {
    if (!isCreatureKind(kind)) return;
    this.creatureKind = kind;
    this.ghostTool = null;
  }

  /** Escolhe o destino do próximo portal (um item por camada no menu Portais). */
  setPortalTarget(layer: number) {
    if (!(PORTAL_LAYERS as readonly number[]).includes(layer)) return;
    this.portalTarget = layer;
    this.ghostTool = null;
    this.onStatus(`Portal → Camada ${layer}`);
  }

  /** Escolhe o tipo do próximo coletável (aba Coletáveis do menu). */
  setPickupKind(kind: string) {
    if (!PICKUPS[kind]) return;
    this.pickupKind = kind;
    this.ghostTool = null;
  }

  /** Escolhe o tipo do próximo objeto de cenário (seletor visual). */
  setPropKind(kind: string) {
    if (!PROPS[kind]) return;
    this.propKind = kind;
    this.ghostTool = null;
    this.onStatus(`Ferramenta: ${this.toolName('prop')} · tamanho ${this.size}x`);
  }

  /** Escolhe o tipo da próxima árvore (seletor visual). */
  setTreeKind(kind: TreeKind) {
    this.treeKind = kind;
    this.ghostTool = null;
    this.onStatus(`Ferramenta: ${this.toolName('tree')} · tamanho ${this.size}x`);
  }

  /** Troca o tipo do próximo coletável (Shift volta ao anterior). */
  /** Tecla N: troca o tamanho do próximo coletável (pequeno, médio, grande). */
  cyclePickupSize() {
    const i = PICKUP_SIZE_KINDS.indexOf(this.pickupSize);
    this.pickupSize = PICKUP_SIZE_KINDS[(i + 1) % PICKUP_SIZE_KINDS.length];
    this.onStatus(`Tamanho do coletável: ${this.pickupSize}`);
  }

  cyclePickup(back = false) {
    if (this.tool === 'portal') {
      this.portalTarget = this.nextPortalTarget(this.portalTarget, back);
      this.ghostTool = null;
      this.onStatus(`Ferramenta: ${this.toolName(this.tool)}`);
      return;
    }
    if (this.tool === 'rock') {
      const n = ROCK_KINDS.indexOf(this.rockKind);
      this.rockKind = ROCK_KINDS[(n + (back ? -1 : 1) + ROCK_KINDS.length) % ROCK_KINDS.length];
      this.ghostTool = null;
      this.onStatus(`Ferramenta: ${this.toolName(this.tool)} · tamanho ${this.size}x`);
      return;
    }
    if (this.tool === 'tree') {
      const n = TREE_KINDS.indexOf(this.treeKind);
      this.treeKind = TREE_KINDS[(n + (back ? -1 : 1) + TREE_KINDS.length) % TREE_KINDS.length];
      this.ghostTool = null;
      this.onStatus(`Ferramenta: ${this.toolName(this.tool)} · tamanho ${this.size}x`);
      return;
    }
    if (this.tool === 'prop') {
      const n = PROP_KINDS.indexOf(this.propKind);
      this.propKind = PROP_KINDS[(n + (back ? -1 : 1) + PROP_KINDS.length) % PROP_KINDS.length];
      this.ghostTool = null;
      this.onStatus(`Ferramenta: ${this.toolName(this.tool)} · tamanho ${this.size}x`);
      return;
    }
    const i = PICKUP_KINDS.indexOf(this.pickupKind);
    this.pickupKind = PICKUP_KINDS[(i + (back ? -1 : 1) + PICKUP_KINDS.length) % PICKUP_KINDS.length];
    this.ghostTool = null;
    this.onStatus(`Ferramenta: ${this.toolName(this.tool)} · tamanho ${this.size}x`);
  }

  /** Nome da ferramenta para o painel; o coletável mostra o tipo escolhido. */
  private toolName(tool: EditorTool): string {
    const vol = this.volumeTool(tool);
    if (vol) {
      const how: Record<string, string> = {
        cut: 'tira a rocha da bola',
        add: 'põe rocha na bola, com o topo reto (segurando, fica na altura do primeiro clique)',
        raise: 'sobe o chão em volta da bola',
        lower: 'desce o chão em volta da bola',
        flat: 'deixa o chão plano na altura do primeiro clique',
        level: 'deixa o chão plano na altura do primeiro clique (só onde já tem chão: não cria área nova)',
        smooth: 'suaviza o relevo em volta da bola',
      };
      return `${vol.label} · ${how[vol.op ?? 'cut']}; segure o botão para continuar; a roda do mouse muda o tamanho`;
    }
    if (tool === 'dig') return 'Remover bloco · só está disponível na Camada 1';
    if (tool === 'rock') return `Pedra (${ROCK_LABELS[this.rockKind]}) · B troca o tipo`;
    if (tool === 'tree') return `Árvore (${TREE_LABELS[this.treeKind]}) · B troca o tipo`;
    if (tool === 'prop') return `Cenário (${PROPS[this.propKind].label}) · B troca o tipo`;
    if (tool === 'createGround') {
      return 'Criar terreno · sobre terra nasce rente; no vazio, preso à terra ou peça mais perto · T/G sobe e desce · tamanho com Z/X';
    }
    if (tool === 'portal') {
      return `Portal → Camada ${this.portalTarget} · B troca o destino · R gira (sem R, olha para você) · clique direito num portal: girar, mover, destino`;
    }
    return tool === 'pickup' ? `Coletável (${PICKUPS[this.pickupKind].label}) · B troca o tipo` : toolLabel(tool);
  }

  private addExisting(tool: EditorTool, x: number, z: number, extra: Partial<PlacedItem>) {
    this.items.push({ tool, x, z, ...extra });
  }

  /** Aumenta/diminui o tamanho dos próximos itens (passos de 0,25, de 0,25x a 4x). */
  changeSize(steps: number) {
    this.size = Math.min(MAX_SIZE, Math.max(MIN_SIZE, Math.round((this.size + steps * 0.25) * 100) / 100));
    this.ghostTool = null; // refaz a prévia com o novo tamanho
    this.onStatus(`Ferramenta: ${toolLabel(this.tool)} · tamanho ${this.size}x`);
  }

  /** Giro das próximas peças em passos de 15° (Shift gira ao contrário). Depois de uma volta, volta ao automático (sorteado). */
  rotate(back = false) {
    if (this.tool === 'tunnel') {
      this.tunnelTurn += back ? -1 : 1;
      this.onStatus(`Curva do próximo módulo: ${this.tunnelTurn * 15}°`);
      return;
    }
    const house = houseKind(this.tool);
    if (house) {
      // Casa: piso, escada e telhado giram em quartos de volta; paredes viram de lado na mesma aresta.
      const snap = PIECE_SHAPES[house].snap;
      if (snap === 'edge') {
        this.houseFlip = !this.houseFlip;
        this.onStatus(this.houseFlip ? 'Peça virada para o outro lado' : 'Peça na posição normal');
      } else if (snap === 'cell') {
        this.houseTurn = (this.houseTurn + (back ? 3 : 1)) % 4;
        this.onStatus(`Giro da peça: ${this.houseTurn * 90}°`);
      } else {
        this.onStatus('A coluna encaixa sozinha no canto mais perto da mira.');
      }
      return;
    }
    if (PIECE_TOOLS[this.tool]) {
      // Peças giram de 15 em 15 graus; a posição continua presa à grade.
      this.pieceYaw = (this.pieceYaw + (back ? 23 : 1)) % 24;
      this.ghostTool = null;
      this.onStatus(`Giro da peça: ${this.pieceYaw * 15}°`);
      return;
    }
    const step = Math.PI / 12;
    if (this.rotation === null) this.rotation = back ? Math.PI * 2 - step : 0;
    else this.rotation += back ? -step : step;
    if (this.rotation < -1e-6 || this.rotation > Math.PI * 2 - 1e-6) this.rotation = null;
    this.ghostTool = null;
    this.onStatus(
      this.rotation === null ? 'Giro: automático' : `Giro: ${Math.round((this.rotation * 180) / Math.PI)}°`,
    );
  }

  /** Giro a aplicar a um item novo: o escolhido, ou o sorteado quando está em automático. */
  private currentYaw(): number {
    return this.rotation ?? this.nextAutoYaw;
  }

  /**
   * Para onde o próximo portal olha (a abertura sai para o +Z local): o giro escolhido com R, ou, em automático,
   * para o jogador, em passos de 15°, como quem põe o portal de frente para si.
   */
  private portalYaw(): number {
    if (this.rotation !== null) return this.rotation;
    const step = Math.PI / 12;
    const towardsPlayer = Math.atan2(this.feetX - this.cursor.position.x, this.feetZ - this.cursor.position.z);
    return Math.round(towardsPlayer / step) * step;
  }

  /** Ponto de encaixe da peça sob a mira: centro da célula da grade e altura em andares, sobre o que já houver ali. */
  private snapPiece(x: number, z: number) {
    const sx = (Math.floor(x / GRID_CELL) + 0.5) * GRID_CELL;
    const sz = (Math.floor(z / GRID_CELL) + 0.5) * GRID_CELL;
    let base = Math.round(groundHeight(this.level, sx, sz) / PIECE_LEVEL) * PIECE_LEVEL;
    const kind = PIECE_TOOLS[this.tool]?.kind;
    for (const it of this.items) {
      const shape = it.kind ? PIECE_SHAPES[it.kind] : undefined;
      if (!PIECE_TOOLS[it.tool] || !shape || it.kind === 'wall' || kind === 'wall') continue;
      if (Math.abs(it.x - sx) < 0.01 && Math.abs(it.z - sz) < 0.01) base = Math.max(base, (it.y ?? 0) + shape.top);
    }
    return { x: sx, y: base + this.pieceLift * PIECE_LEVEL, z: sz };
  }

  /**
   * Encaixe do kit de casa sob a mira. Piso, escada e telhado vão para o centro da célula; parede, porta, janela,
   * cerca, viga e empena, para o meio da aresta mais perto (já viradas para ela); coluna, para o canto mais perto.
   * A altura é a do que está embaixo e foi mirado (piso, topo da parede...), ou a da mesma peça ao lado.
   */
  private snapHouse(kind: HousePiece, x: number, z: number) {
    const shape = PIECE_SHAPES[kind];
    const C = GRID_CELL;
    // O ponto mirado fica na face da peça: um passo para o lado do jogador escolhe a célula de quem olha
    // (de dentro da sala, o piso de cima vai para dentro). O telhado vai para o outro lado: mirando a ponta alta
    // de uma fileira, a seguinte entra na célula de trás.
    const hl = Math.hypot(this.aimDir.x, this.aimDir.z) || 1;
    const nudge = kind === 'houseRoof' ? 0.15 : -0.15;
    const ax = x + (this.aimDir.x / hl) * nudge;
    const az = z + (this.aimDir.z / hl) * nudge;
    let sx: number;
    let sz: number;
    let quarters = 0;
    if (shape.snap === 'corner') {
      sx = Math.round(ax / C) * C;
      sz = Math.round(az / C) * C;
    } else if (shape.snap === 'edge') {
      const cx = Math.floor(ax / C);
      const cz = Math.floor(az / C);
      const fx = ax / C - cx;
      const fz = az / C - cz;
      if (Math.min(fz, 1 - fz) <= Math.min(fx, 1 - fx)) {
        sx = (cx + 0.5) * C;
        sz = (cz + (fz < 0.5 ? 0 : 1)) * C;
      } else {
        sx = (cx + (fx < 0.5 ? 0 : 1)) * C;
        sz = (cz + 0.5) * C;
        quarters = 1;
      }
      if (this.houseFlip) quarters += 2;
    } else {
      sx = (Math.floor(ax / C) + 0.5) * C;
      sz = (Math.floor(az / C) + 0.5) * C;
      quarters = this.houseTurn;
    }
    const yaw = ((quarters % 4) * Math.PI) / 2;
    return { x: sx, z: sz, yaw, y: this.houseBase(kind, sx, sz, yaw) + this.pieceLift * PIECE_LEVEL };
  }

  /** Altura da base de uma peça da casa em (x,z): apoio mirado, a mesma peça ao lado ou o chão. */
  private houseBase(kind: HousePiece, x: number, z: number, yaw: number): number {
    const shape = PIECE_SHAPES[kind];
    const hitY = this.aimHitY;
    const limit = hitY + 0.35; // só conta o que está até um pouco acima do ponto mirado
    const sin = Math.sin(yaw);
    const cos = Math.cos(yaw);
    const world = (lx: number, lz: number) => ({ x: x + lx * cos + lz * sin, z: z - lx * sin + lz * cos });
    // Pontos da área da peça (as paredes olham dos dois lados da aresta, para achar o piso).
    const inset = (h: number) => [-(h - 0.05), 0, h - 0.05];
    const xs = shape.snap === 'corner' ? [-0.3, 0, 0.3] : inset(shape.halfW);
    const zs =
      shape.snap === 'corner' || shape.snap === 'edge'
        ? [-0.3, 0, 0.3]
        : inset(shape.halfD).map((v) => v + shape.offsetZ);
    let support = -Infinity;
    let ground = -Infinity;
    for (const lx of xs) {
      for (const lz of zs) {
        const w = world(lx, lz);
        const top = piecesTopAt(this.level, w.x, w.z, limit);
        if (top !== null) support = Math.max(support, top);
        ground = Math.max(ground, groundHeight(this.level, w.x, w.z));
      }
    }
    if (kind === 'houseRoof') {
      // Fileira de cima do telhado: a ponta baixa dela apoia na ponta alta da fileira da frente.
      for (const lx of [-0.9, 0, 0.9]) {
        const w = world(lx, shape.halfD + 0.002);
        const top = piecesTopAt(this.level, w.x, w.z, limit);
        if (top !== null) support = Math.max(support, top);
      }
    }
    // A mesma peça na célula ou aresta vizinha, perto da altura mirada: fica no mesmo nível dela (terreno
    // irregular, telhado que continua ao longo da cumeeira).
    let align = -Infinity;
    let gap = Infinity;
    for (const it of this.items) {
      if (it.kind !== kind || Math.hypot(it.x - x, it.z - z) > GRID_CELL * 1.01) continue;
      const y = it.y ?? 0;
      if (y < hitY - 0.6 || y > limit || Math.abs(y - hitY) >= gap) continue;
      gap = Math.abs(y - hitY);
      align = y;
    }
    const best = Math.max(support, align);
    if (best > -Infinity) return Math.round(best * 100) / 100;
    return Math.round(ground * 4) / 4;
  }

  /** Terreno ou peça mais perto de (x,z), até ANCHOR_REACH: onde um terreno novo no vazio se prende e de que altura nasce. */
  private groundAnchor(x: number, z: number): { y: number; what: string } | null {
    let best: { y: number; what: string } | null = null;
    let bestDist = ANCHOR_REACH;
    const hm = this.level.heightmap;
    if (hm?.surface) {
      const r = ANCHOR_REACH;
      const i0 = Math.max(0, Math.floor((x - r - hm.minX) / hm.cell));
      const i1 = Math.min(hm.cols - 1, Math.ceil((x + r - hm.minX) / hm.cell));
      const j0 = Math.max(0, Math.floor((z - r - hm.minZ) / hm.cell));
      const j1 = Math.min(hm.rows - 1, Math.ceil((z + r - hm.minZ) / hm.cell));
      for (let j = j0; j <= j1; j++) {
        for (let i = i0; i <= i1; i++) {
          if (hm.surface[j * hm.cols + i] === '.') continue;
          const cx = hm.minX + i * hm.cell;
          const cz = hm.minZ + j * hm.cell;
          const d = Math.hypot(cx - x, cz - z);
          if (d < bestDist) {
            bestDist = d;
            best = { y: groundHeight(this.level, cx, cz), what: 'terra' };
          }
        }
      }
    }
    for (const it of this.items) {
      const shape = PIECE_TOOLS[it.tool] && it.kind ? PIECE_SHAPES[it.kind] : undefined;
      if (!shape) continue;
      const d = Math.hypot(it.x - x, it.z - z) - GRID_CELL / 2;
      if (d < bestDist) {
        bestDist = d;
        best = { y: (it.y ?? 0) + shape.top, what: 'uma peça' };
      }
    }
    return best;
  }

  /** Sobe ou desce em andares o encaixe das próximas peças (para pontes e andares altos). */
  changePieceLift(steps: number) {
    if (this.tool === 'createGround') {
      this.groundLift += steps;
      this.onStatus(
        `Terreno novo: ${this.groundLift >= 0 ? '+' : ''}${this.groundLift} camada(s) de ${CREATE_LAYER_HEIGHT} m sobre o apoio`,
      );
      return;
    }
    if (!PIECE_TOOLS[this.tool]) return;
    this.pieceLift += steps;
    this.onStatus(
      houseKind(this.tool)
        ? `Altura extra das peças da casa: ${this.pieceLift >= 0 ? '+' : ''}${this.pieceLift * PIECE_LEVEL} m`
        : `Altura do encaixe: ${this.pieceLift >= 0 ? '+' : ''}${this.pieceLift} andar(es)`,
    );
  }

  /** Liga/desliga o modo empilhar. */
  toggleStack() {
    this.stack = !this.stack;
    this.onStatus(
      `Empilhar: ${this.stack ? 'ligado (apoia sobre pedras e cogumelos)' : 'desligado'} · ${toolLabel(this.tool)} ${this.size}x`,
    );
  }

  /** Altura (m acima do chão) do topo de um item, ou null se nada pode ser apoiado nele (coluna, árvore). */
  private topOf(item: PlacedItem): number | null {
    if (item.tool === 'rock') return (item.y ?? 0) + (item.height ?? 1.2);
    if (item.tool === 'mushroom') return (item.y ?? 0) + (item.scale ?? 0.8) * 1.1;
    return null;
  }

  /** Elevação para um item novo em (x,z): o topo do item mais alto que está embaixo, ou 0 sem empilhar. */
  private stackOffset(x: number, z: number): number {
    if (!this.stack || this.tool === 'pillar') return 0;
    let best = 0;
    for (const item of this.items) {
      const top = this.topOf(item);
      if (top === null) continue;
      const reach = item.tool === 'rock' ? (item.radius ?? 1) : 0.3 * (item.scale ?? 0.8);
      if (Math.hypot(item.x - x, item.z - z) <= reach + 0.2) best = Math.max(best, top);
    }
    return best;
  }

  /** Tamanho do item novo: o padrão de cada ferramenta vezes o multiplicador escolhido. */
  private defaults(tool: EditorTool): Partial<PlacedItem> {
    const k = this.size;
    if (tool === 'rock') return { radius: 1 * k, height: 1.2 * k, yaw: this.currentYaw(), kind: this.rockKind };
    // Coluna: só engrossa; a altura continua indo até o teto.
    if (tool === 'pillar') return { radius: 1.4 * k, height: LAYER_CEILING };
    if (tool === 'raise' || tool === 'lower')
      return { radius: TERRAIN_BRUSH_RADIUS * k, delta: tool === 'raise' ? TERRAIN_STEP : -TERRAIN_STEP };
    if (SCULPT_TOOLS[tool])
      return {
        radius: Math.max(0.8, 2 * k),
        kind: SCULPT_TOOLS[tool].kind,
        y: tool === 'flatten' ? this.flattenY : undefined,
      };
    if (tool === 'tunnel') return { y: this.tunnelSnap.y, yaw: this.tunnelSnap.yaw };
    // Casa: tamanho fixo, para as peças sempre encaixarem umas nas outras; o giro vem do encaixe.
    if (houseKind(tool)) return { kind: tool, yaw: (this.houseTurn * Math.PI) / 2, scale: 1 };
    if (PIECE_TOOLS[tool]) return { kind: PIECE_TOOLS[tool].kind, yaw: (this.pieceYaw * Math.PI) / 12, scale: k };
    // A boca da caverna do riacho olha para quem coloca (como o portal; R escolhe o giro).
    if (tool === 'spring') return { radius: SPRING_RADIUS, kind: 'w', yaw: this.portalYaw() };
    if (PAINT_TOOLS[tool])
      return { radius: Math.max(1.2, 3 * k), kind: tool === 'createGround' ? this.groundKind : PAINT_TOOLS[tool].kind };
    if (tool === 'path' || tool === 'steps') return { scale: k, yaw: this.currentYaw() };
    if (tool === 'trail')
      return {
        radius: Math.round((this.trailRoad.width / 2) * k * (this.trailStyle === 'wheat' ? 2.5 : 1) * 100) / 100,
        kind: this.trailId,
      };
    if (tool === 'island') return { scale: 1.5 * k, yaw: this.currentYaw(), y: ISLAND_HEIGHT };
    if (tool === 'tree') return { scale: k, yaw: this.currentYaw(), kind: this.treeKind };
    if (tool === 'pickup') return { kind: this.pickupKind, size: this.pickupSize };
    if (tool === 'creature') return { kind: this.creatureKind };
    if (tool === 'portal') return { kind: String(this.portalTarget), yaw: this.portalYaw() };
    if (tool === 'prop') return { kind: this.propKind, scale: k, yaw: this.currentYaw() };
    if (tool === 'mushroom') return { scale: 0.8 * k, yaw: this.currentYaw() };
    return { scale: k };
  }

  /** Estilo da próxima passada da ferramenta Trilha (o botão Estrada de pedras usa 'stone'). */
  setTrailStyle(style: 'dirt' | 'stone' | 'wheat') {
    this.trailStyle = style;
  }

  /** Opções da estrada da Trilha (painel do editor): esculpir ou não, largura total (m) e subida máxima (m por m). */
  setTrailRoad(opts: Partial<{ carve: boolean; width: number; slope: number }>) {
    Object.assign(this.trailRoad, opts);
  }

  get trailRoadOptions() {
    return { ...this.trailRoad };
  }

  /**
   * Fim de uma passada da Trilha na Camada 1: transforma a faixa numa estrada (pinceladas `ramp` no fim de `dug`),
   * no mesmo passo de desfazer dos pontos da trilha e num pedido só ao servidor (um backup).
   */
  private carveTrail() {
    if (!this.voxel || !this.trailRoad.carve || this.trailId.startsWith(WHEAT_PREFIX)) return;
    const pts = this.items.filter((i) => i.tool === 'trail' && i.kind === this.trailId);
    if (pts.length < 2) return;
    const halfWidth = pts[0].radius ?? TRAIL_HALF_WIDTH;
    const opts = { halfWidth, maxSlope: this.trailRoad.slope };
    const strokes = trailRoadStrokes(this.level, pts, opts);
    if (!strokes.length) return;
    // Morro mais íngreme que a subida escolhida: a pista fica abaixo (ou acima) dele no fim; avisa para fazer zigue-zague.
    const prof = trailRoadProfile(this.level, pts, opts);
    const gap = prof.ground[prof.ground.length - 1] - prof.road[prof.road.length - 1];
    const step = this.undoStack[this.undoStack.length - 1];
    for (const d of strokes) {
      const mesh = new TransformNode('dig-marker', this.scene);
      mesh.position.set(d.x, d.y ?? 0, d.z);
      const it: PlacedItem = { tool: 'dig', ...d, mesh };
      this.items.push(it);
      step?.push(it);
    }
    this.syncLevel();
    refreshTrails(this.scene, this.level); // syncLevel desenha a faixa antes de aplicar os cortes novos
    this.send('add', 'dig', strokes[0], strokes);
    const pct = Math.round(this.trailRoad.slope * 100);
    this.onStatus(
      Math.abs(gap) > 3
        ? `Estrada esculpida, mas o morro é mais íngreme que ${pct}%: a pista termina ${Math.abs(gap).toFixed(0)} m ${gap > 0 ? 'abaixo' : 'acima'} do chão. Faça zigue-zague ou aumente a subida máxima.`
        : `Estrada esculpida (subida máxima ${pct}%). Ctrl+Z desfaz a passada.`,
    );
  }

  setTool(tool: EditorTool) {
    this.tool = tool;
    const painted = PAINT_TOOLS[tool]?.kind;
    if (painted && tool !== 'createGround' && tool !== 'removeGround') this.groundKind = painted;
    this.onStatus(`Ferramenta: ${this.toolName(tool)} · tamanho ${this.size}x`);
    this.ghostTool = null; // refaz a prévia no próximo quadro
    if (tool === 'bridge' || tool === 'stoneStairs') this.stone.open(tool === 'bridge' ? 'bridge' : 'stairs');
    else this.stone.cancel();
  }

  /** Modelo GLB do jogo (árvore, pilha de rochas), carregado só quando o editor precisa dele. */
  private ensureModel(key: string) {
    if (this.models.has(key) || this.loading.has(key)) return;
    if (key === 'tree') {
      // Árvores e arbustos: modelos do pacote de natureza, uma entrada por variação (a do lugar sai da posição).
      // Palmeira e cactos são gerados por código. Enquanto um modelo carrega, a prévia usa o gerado.
      for (const k of TREE_KINDS) {
        const count = NATURE_MODELS[k]?.files.length ?? 1;
        const fallback = [createTreeMesh(this.scene, k)];
        for (let v = 0; v < count; v++) {
          this.models.set(`tree:${k}:${v}`, fallback);
          if (!isNatureKind(k)) continue;
          void loadNatureVariant(this.scene, k, v)
            .then((meshes) => {
              this.models.set(`tree:${k}:${v}`, meshes);
              this.ghostTool = null;
            })
            .catch((err) => console.warn(`Modelo de árvore ${k} indisponível para a prévia`, err));
        }
      }
      this.models.set(key, []);
      this.ghostTool = null;
      return;
    }
    if (key === 'rock') {
      // As formações de arenito são geradas por código; a pilha original continua vindo do GLB abaixo.
      for (const k of ROCK_KINDS) if (k !== 'pile') this.models.set(`rock:${k}`, [rockMesh(this.scene, k)]);
    }
    this.loading.add(key);
    const prop = PROPS[key];
    const url = prop
      ? `/assets/${prop.dir ?? 'props'}/${prop.file}.glb`
      : (MODEL_FILES[key] ?? `/assets/camada1/models/${key}.glb`);
    void ImportMeshAsync(url, this.scene)
      .then((result) => {
        const meshes = result.meshes.filter((m): m is Mesh => m instanceof Mesh && m.getTotalVertices() > 0);
        result.meshes[0].setEnabled(false);
        for (const m of meshes) {
          m.isVisible = false;
          m.isPickable = false;
          m.setEnabled(true);
        }
        this.models.set(key, meshes);
        this.ghostTool = null;
      })
      .catch((err) => {
        console.warn(`Modelo ${key} indisponível para a prévia (${url})`, err);
        this.onStatus(`Modelo ${key} indisponível: o arquivo não existe em ${url}`);
      });
  }

  private addInstances(key: string, root: TransformNode, ghost: boolean): boolean {
    const meshes = this.models.get(key);
    if (!meshes) return false;
    for (const m of meshes) {
      const inst = m.createInstance(`editor-${key}-${m.name}`);
      inst.parent = root;
      inst.isPickable = false;
      inst.visibility = ghost ? 0.5 : 1;
      if (key === 'path') inst.position.y = -0.15; // igual ao nível: borda rente ao chão
      if (key === 'steps') inst.position.y = 0.49; // base da escada no chão (o modelo é centrado)
    }
    return true;
  }

  /**
   * Visual de um item em (x,z), apoiado no chão com colinas, igual ao que aparece no jogo depois
   * de salvar (árvore e pedra usam o modelo; coluna e cogumelo, a mesma forma do nível). Para a
   * prévia da mira (`ghost`), fica semitransparente. Sem o modelo carregado ainda, vira marcador simples.
   */
  private makeVisual(
    tool: EditorTool,
    x: number,
    z: number,
    ghost: boolean,
    extra: Partial<PlacedItem> = {},
  ): TransformNode {
    const root = new TransformNode(`editor-${ghost ? 'ghost' : 'item'}-${tool}`, this.scene);
    root.position.set(x, groundHeight(this.level, x, z) + caveOffset(this.level, x, z, extra.y), z);
    if (tool === 'tree' || tool === 'prop') {
      // Igual ao jogo: a base assenta no ponto mais baixo do chão sob ela.
      const scale = extra.scale ?? 1;
      const treeKind = treeKindOf(extra.kind ?? this.treeKind);
      const propKind = extra.kind ?? this.propKind;
      const base = tool === 'tree' ? natureFootprint(treeKind, scale) : propFootprint(propKind, scale);
      const sink = tool === 'tree' ? natureSink(treeKind, scale) : propSink(propKind, scale);
      root.position.y = settleHeight(this.level, x, z, base) - sink + caveOffset(this.level, x, z, extra.y);
    }
    const alpha = ghost ? 0.5 : 1;
    if (PIECE_TOOLS[tool]) {
      root.position.y = extra.y ?? 0;
      root.rotation.y = extra.yaw ?? 0;
      root.scaling.setAll(extra.scale ?? 1); // tamanho escolhido com + e -
      addPieceInstance(this.scene, extra.kind ?? PIECE_TOOLS[tool].kind, root, alpha);
      return root;
    }

    if (tool === 'grass') {
      // Prévia: só um disco com a área do pincel. A grama em si não pode servir de prévia.
      if (ghost) {
        const disc = MeshBuilder.CreateDisc(
          'editor-brush',
          { radius: 1.1 * (extra.scale ?? 1), tessellation: 32 },
          this.scene,
        );
        disc.rotation.x = Math.PI / 2;
        disc.position.y = 0.08;
        disc.isPickable = false;
        disc.material = solidMaterial(this.scene, 'brush-grass', Color3.Black(), new Color3(0.35, 0.9, 0.3), 0.35);
        disc.parent = root;
        return root;
      }
      // A mancha já nasce nas coordenadas do mundo, sem nó pai (igual à carregada do servidor).
      root.dispose();
      return createGrassPatch(this.scene, this.level, x, z, extra.scale ?? 1);
    }
    if (tool === 'light') {
      // Depois de colocado, quem desenha é refreshCeilingLights; a prévia é o ponto no teto e a marca no chão.
      if (ghost) {
        const bulb = createBulbMesh(this.scene, 'editor-light-ghost');
        bulb.position.y = LAYER_CEILING - 1;
        bulb.scaling.setAll(extra.scale ?? 1);
        bulb.parent = root;
        const disc = MeshBuilder.CreateDisc('editor-brush', { radius: 1.5, tessellation: 32 }, this.scene);
        disc.rotation.x = Math.PI / 2;
        disc.position.y = 0.08;
        disc.isPickable = false;
        disc.material = solidMaterial(this.scene, 'brush-light', Color3.Black(), new Color3(1, 0.72, 0.38), 0.4);
        disc.parent = root;
      }
      return root;
    }
    if (tool === 'creature') {
      // Num mundo de jogador o servidor põe a defesa na hora: um desenho aqui ficaria por cima dela.
      if (!ghost && isWorldLayer(this.layerId)) return root;
      // Ponto onde o monstro nasce: o modelo parado (meio transparente) e um anel vermelho no chão. O monstro de
      // verdade quem cria é o servidor, e ele sai andando a partir daqui.
      const model = new MeshyCreature(this.scene, `editor-creature-${x}-${z}`, creatureSpec(extra.kind));
      model.root.parent = root;
      model.root.scaling.setAll(extra.scale ?? 1);
      model.root.getChildTransformNodes(false).forEach((n) => n.setEnabled(true));
      root.getChildMeshes(false).forEach((m) => (m.visibility = ghost ? 0.5 : 0.35));
      const ring = MeshBuilder.CreateTorus(
        'editor-creature-ring',
        { diameter: 1.6, thickness: 0.08, tessellation: 32 },
        this.scene,
      );
      ring.position.y = 0.06;
      ring.isPickable = false;
      ring.material = solidMaterial(this.scene, 'creature-ring', Color3.Black(), new Color3(1, 0.3, 0.25), 0.8);
      ring.parent = root;
      return root;
    }
    if (tool === 'pickup') {
      // Depois de colocado, quem desenha o coletável é o servidor (o estado da sala); aqui só a prévia.
      if (ghost) {
        const gem = createPickupMesh(this.scene, extra.kind ?? this.pickupKind, this.pickupMaterials, 0.55);
        gem.position.y = 0.7;
        gem.parent = root;
      }
      return root;
    }
    if (tool === 'portal') {
      if (!ghost) {
        // Portal de verdade: o mesmo visual do nível (e o servidor teleporta ao entrar no raio dele).
        root.dispose();
        return createPortalVisual(
          this.scene,
          x,
          z,
          PORTAL_RADIUS,
          extra.yaw ?? 0,
          portalFloor(this.level, x, z),
          portalClearance(this.level, x, z),
        );
      }
      // Prévia: elipse da passagem, círculo do raio que dispara a troca e uma linha para onde ele olha (+Z local).
      const disc = MeshBuilder.CreateDisc('editor-portal-ghost', { radius: 0.5, tessellation: 32 }, this.scene);
      disc.scaling.set(1.9, 3, 1);
      disc.position.y = 1.6;
      disc.isPickable = false;
      disc.parent = root;
      disc.material = solidMaterial(this.scene, 'portal-ghost', Color3.Black(), new Color3(0.4, 0.85, 1), 0.45);
      (disc.material as StandardMaterial).backFaceCulling = false;
      const ring = MeshBuilder.CreateTorus(
        'editor-portal-radius',
        { diameter: PORTAL_RADIUS * 2, thickness: 0.06, tessellation: 40 },
        this.scene,
      );
      ring.position.y = 0.12;
      ring.isPickable = false;
      ring.parent = root;
      ring.material = solidMaterial(this.scene, 'portal-radius', Color3.Black(), new Color3(0.4, 0.85, 1), 0.7);
      const facing = MeshBuilder.CreateLines(
        'editor-portal-facing',
        { points: [new Vector3(0, 0.15, 0), new Vector3(0, 0.15, PORTAL_RADIUS + 1.5)] },
        this.scene,
      );
      facing.color = new Color3(1, 0.85, 0.2);
      facing.isPickable = false;
      facing.parent = root;
      return root;
    }
    if (tool === 'tunnel') {
      root.position.y = extra.y ?? 0;
      root.rotation.y = extra.yaw ?? 0;
      addTunnelModule(this.scene, root, alpha);
      return root;
    }
    if (tool === 'bridge' || tool === 'stoneStairs') {
      // Prévia na mira: um disco com a largura da obra (a prévia da obra inteira são as linhas de StoneTools).
      if (ghost) {
        const half = tool === 'bridge' ? this.stone.bridge.halfWidth : this.stone.stairs.halfWidth;
        const disc = MeshBuilder.CreateDisc('editor-brush', { radius: half, tessellation: 32 }, this.scene);
        disc.rotation.x = Math.PI / 2;
        disc.position.y = 0.1;
        disc.isPickable = false;
        disc.material = solidMaterial(this.scene, 'brush-stone', Color3.Black(), new Color3(0.75, 0.72, 0.66), 0.4);
        disc.parent = root;
      }
      return root;
    }
    if (tool === 'trail') {
      // Prévia: um disco com a largura da trilha. Depois de colocada, quem desenha é refreshTrails (a faixa inteira).
      if (ghost) {
        const disc = MeshBuilder.CreateDisc(
          'editor-brush',
          { radius: extra.radius ?? 1, tessellation: 32 },
          this.scene,
        );
        disc.rotation.x = Math.PI / 2;
        disc.position.y = 0.1;
        disc.isPickable = false;
        disc.material = solidMaterial(this.scene, 'brush-trail', Color3.Black(), new Color3(0.92, 0.8, 0.52), 0.4);
        disc.parent = root;
      }
      return root;
    }
    if (tool === 'raise' || tool === 'lower' || PAINT_TOOLS[tool] || SCULPT_TOOLS[tool]) {
      // Pincel: só a prévia é um contorno colorido; depois de colocado, o próprio chão muda. Na Camada 1 a prévia é a
      // bola (updateDigBall).
      if (ghost && !this.volumeTool(tool)) {
        const flat = Array.from({ length: BRUSH_RING_POINTS + 1 }, () => Vector3.Zero());
        const lines = MeshBuilder.CreateLineSystem(
          'editor-brush',
          { lines: [flat, flat], updatable: true },
          this.scene,
        );
        lines.color =
          PAINT_TOOLS[tool]?.color ??
          SCULPT_TOOLS[tool]?.color ??
          (tool === 'raise' ? new Color3(0.3, 0.9, 0.4) : new Color3(0.95, 0.55, 0.2));
        lines.renderingGroupId = 1; // visível mesmo atrás de uma saliência do relevo
        lines.alwaysSelectAsActiveMesh = true;
        lines.isPickable = false;
        lines.parent = root;
        this.brushRing = lines;
      }
      return root;
    }
    if (tool === 'prop') {
      const kind = extra.kind ?? this.propKind;
      this.ensureModel(kind);
      root.scaling.setAll((extra.scale ?? 1) * (PROPS[kind]?.baseScale ?? 1));
      root.rotation.y = extra.yaw ?? 0;
      if (this.addInstances(kind, root, ghost)) return root;
    } else if (tool === 'path' || tool === 'island' || tool === 'steps') {
      root.scaling.setAll(extra.scale ?? 1);
      root.rotation.y = extra.yaw ?? 0;
      if (this.addInstances(tool, root, ghost)) return root;
    } else if (tool === 'tree') {
      root.scaling.setAll(extra.scale ?? 1);
      root.rotation.y = extra.yaw ?? 0;
      const kind = treeKindOf(extra.kind ?? this.treeKind);
      const variant = isNatureKind(kind) ? natureVariant(kind, x, z) : 0;
      if (this.addInstances(`tree:${kind}:${variant}`, root, ghost)) return root;
    } else if (tool === 'rock') {
      const r = extra.radius ?? 1;
      const h = extra.height ?? 1.2;
      root.scaling.set(r * 2, (h / 0.84) * 0.9, r * 2);
      root.rotation.y = extra.yaw ?? 0;
      const rk = rockKindOf(extra.kind ?? this.rockKind);
      if (this.addInstances(rk === 'pile' ? 'rock' : `rock:${rk}`, root, ghost)) return root;
      root.scaling.setAll(1);
    } else if (tool === 'pillar') {
      // Coluna: pilastra do Meshy, esticada até o diâmetro e a altura da coluna.
      addPillarInstance(this.scene, root, extra.radius ?? 1.4, extra.height ?? 16, alpha);
      return root;
    } else if (tool === 'mushroom') {
      const s = extra.scale ?? 0.8;
      root.scaling.setAll(s);
      root.rotation.y = extra.yaw ?? 0;
      if (this.addInstances('mushroom', root, ghost)) return root;
      root.scaling.setAll(1);
      const stem = MeshBuilder.CreateCylinder(
        'editor-stem',
        { diameterTop: 0.12 * s, diameterBottom: 0.2 * s, height: s, tessellation: 8 },
        this.scene,
      );
      stem.position.y = 0.5 * s;
      stem.material = solidMaterial(this.scene, 'stem', new Color3(0.75, 0.8, 0.72), Color3.Black(), alpha);
      const cap = MeshBuilder.CreateSphere('editor-cap', { diameter: 1, segments: 10, slice: 0.5 }, this.scene);
      cap.scaling.set(s * 0.9, s * 0.55, s * 0.9);
      cap.position.y = s * 0.95;
      cap.material = solidMaterial(this.scene, 'cap', new Color3(0.2, 0.8, 0.85), new Color3(0.25, 0.95, 1), alpha);
      for (const m of [stem, cap]) {
        m.parent = root;
        m.isPickable = false;
      }
      return root;
    }

    const gizmo = createGizmo(this.scene, tool);
    gizmo.parent = root;
    if (ghost) (gizmo.material as StandardMaterial).alpha = 0.35;
    gizmo.isPickable = false;
    return root;
  }

  private refreshGhost() {
    if (this.ghost && this.ghostTool === this.tool) return;
    this.brushRing = null;
    this.ghost?.dispose();
    if (
      this.tool === 'tree' ||
      this.tool === 'rock' ||
      this.tool === 'mushroom' ||
      this.tool === 'path' ||
      this.tool === 'island' ||
      this.tool === 'steps'
    )
      this.ensureModel(this.tool);
    this.ghost = this.makeVisual(this.tool, 0, 0, true, this.defaults(this.tool));
    this.ghostTool = this.tool;
  }

  /** Liga/desliga o modo construtor. Devolve o novo estado. */
  toggle(): boolean {
    this.active = !this.active;
    if (!this.active) {
      this.cursor.setEnabled(false);
      this.ghost?.setEnabled(false);
      this.highlight.setEnabled(false);
      this.stone.cancel();
    } else if (this.tool === 'bridge' || this.tool === 'stoneStairs') {
      this.stone.open(this.tool === 'bridge' ? 'bridge' : 'stairs');
    }
    this.onStatus(this.active ? `Ferramenta: ${this.toolName(this.tool)} · tamanho ${this.size}x` : '');
    return this.active;
  }

  /** Chamado todo quadro com a posição dos olhos e a mira do jogador. */
  update(
    feet: { x: number; y: number; z: number },
    eye: { x: number; y: number; z: number },
    dir: { x: number; y: number; z: number },
  ) {
    if (this.terrainDirty && performance.now() - this.lastRebuild >= TERRAIN_REBUILD_MS) {
      this.terrainDirty = false;
      this.lastRebuild = performance.now();
      // Camada 1 e Subterra: terreno de voxels (a Subterra com o teto de rocha).
      if (this.voxel || this.layerId === SUBTERRA_LAYER) rebuildLevel1Terrain(this.scene, this.level);
      // A remontagem prende a página; o soltar do botão só chega depois dela. Sem isto, o tempo preso contava como
      // botão segurado e um clique virava duas pinceladas (a segunda mais funda, no buraco recém-aberto).
      this.lastDigAt = performance.now();
    }
    if (!this.active) return; // o terreno acima também muda pelo que os outros constroem

    this.feetY = feet.y;
    this.aimEye = { x: eye.x, y: eye.y, z: eye.z };
    this.aimDir = { x: dir.x, y: dir.y, z: dir.z };
    this.feetX = feet.x;
    this.feetZ = feet.z;
    const { x: eyeX, y: eyeY, z: eyeZ } = eye;
    // A luz do teto também aceita a mira para cima: marca o ponto do teto para onde se está olhando.
    const ceiling = LAYER_CEILING;
    const aimsUp = this.tool === 'light' && dir.y > 0.05;
    const reliefAim = !!this.level.heightmap || !!this.level.pieces?.length; // com relevo dá para mirar reto ou para cima
    if (dir.y >= -0.05 && !aimsUp && !reliefAim) {
      this.cursorVisible = false;
      this.cursor.setEnabled(false);
      this.ghost?.setEnabled(false);
      return;
    }
    let t = aimsUp ? (ceiling - eyeY) / dir.y : this.aimDistance(eyeX, eyeY, eyeZ, dir);
    // As peças contam pelas caixas de verdade (parede fina, face de lado, vão da porta), não só pelo topo.
    this.aimPiece = null;
    if (!aimsUp && this.level.pieces?.length) {
      const hit = raycastPieces(this.level, eye, dir, t + 0.01);
      if (hit && hit.t <= t) {
        t = hit.t;
        this.aimPiece = hit.piece;
      }
    }
    let x = eyeX + dir.x * t;
    let z = eyeZ + dir.z * t;
    this.aimHitY = eyeY + dir.y * t;
    // Altura do chão a partir de um ponto logo antes da rocha (lado livre): dentro da caverna é o chão dela.
    let gy = this.aimPiece ? this.aimHitY : walkFloor(this.level, x, z, eyeY + dir.y * Math.max(0, t - 0.15));
    this.aimFloorY = gy;
    if (PAINT_TOOLS[this.tool] && isBlockedGround(this.level, x, z)) gy = feet.y; // chão novo nasce na altura dos pés
    if (this.tool === 'tunnel') {
      this.tunnelSnap = this.nextTunnelModule(feet, dir);
      x = this.tunnelSnap.x;
      z = this.tunnelSnap.z;
      gy = this.tunnelSnap.y;
    }
    const lift = this.stackOffset(x, z);
    this.cursor.position.set(x, gy + lift + 0.1, z);
    this.cursorVisible = true;
    this.cursor.setEnabled(true);
    this.refreshGhost();
    this.ghost!.setEnabled(true);
    if (this.tool === 'tunnel') {
      // A prévia é o próprio módulo, no lugar exato em que vai encaixar.
      this.cursor.setEnabled(false);
      this.ghost!.position.set(x, gy, z);
      this.ghost!.rotation.y = this.tunnelSnap.yaw;
      this.updateHighlight(x, z);
      return;
    }
    this.ghost!.position.set(x, gy + lift + (this.tool === 'island' ? ISLAND_HEIGHT : 0), z);
    if (this.tool === 'portal') this.ghost!.rotation.y = this.portalYaw();
    const house = houseKind(this.tool);
    if (house) {
      const snap = this.snapHouse(house, x, z);
      this.ghost!.position.set(snap.x, snap.y, snap.z);
      this.ghost!.rotation.y = snap.yaw;
    } else if (PIECE_TOOLS[this.tool]) {
      const snap = this.snapPiece(x, z);
      this.ghost!.position.set(snap.x, snap.y, snap.z);
    }
    const brushRadius = this.brushRing ? this.defaults(this.tool).radius : undefined;
    if (brushRadius) this.updateBrushRing(x, z, gy, brushRadius);
    if (!this.painting) this.flattenY = Math.round(gy * 4) / 4; // a altura fica presa enquanto se arrasta
    this.updateHighlight(x, z);
    this.updateDigBall();
    if (this.tool === 'bridge') this.stone.hover(x, z);
    if (this.tool === 'stoneStairs' && this.painting) this.stone.extendPath(x, z);
    const vol = this.volumeTool();
    if (vol || this.tool === 'dig') {
      this.ghost?.setEnabled(false);
      this.cursor.setEnabled(false);
    }
    if (this.painting && vol) {
      const now = performance.now();
      const every = vol.op === 'raise' || vol.op === 'lower' ? VOLUME_STACK_MS : VOLUME_REPEAT_MS;
      if (now - this.lastDigAt >= every) {
        this.lastDigAt = now;
        this.place();
      }
    }
    // A Nascente é um clique por fonte: segurar o botão não espalha nascentes pelo caminho.
    const brush =
      this.tool === 'grass' ||
      this.tool === 'trail' ||
      (PAINT_TOOLS[this.tool] && this.tool !== 'spring') ||
      SCULPT_TOOLS[this.tool];
    if (!vol && this.painting && brush) {
      const spacing = this.tool === 'trail' ? TRAIL_POINT_SPACING : (this.tool === 'grass' ? 0.8 : 1.5) * this.size;
      if (!this.lastPaint || Math.hypot(x - this.lastPaint.x, z - this.lastPaint.z) >= spacing) this.place();
    }
  }

  /**
   * Onde entra o próximo módulo: emendado na ponta livre do túnel mais próximo (mesma altura), ou, sem túnel por
   * perto, um novo trecho à frente do jogador. R gira o módulo seguinte.
   */
  private nextTunnelModule(feet: { x: number; y: number; z: number }, dir: { x: number; z: number }) {
    const turn = (this.tunnelTurn * Math.PI) / 12;
    let best: { x: number; z: number; y: number; yaw: number } | null = null;
    let bestDist = TUNNEL_JOIN_REACH;
    const modules = this.items.filter((i) => i.tool === 'tunnel');
    for (const m of modules) {
      const yaw = m.yaw ?? 0;
      for (const way of [1, -1]) {
        // Ponta do módulo; ocupada se já há outro módulo logo depois dela.
        const endX = m.x + Math.sin(yaw) * way * (TUNNEL_LENGTH / 2);
        const endZ = m.z + Math.cos(yaw) * way * (TUNNEL_LENGTH / 2);
        if (modules.some((o) => o !== m && Math.hypot(o.x - endX, o.z - endZ) < TUNNEL_LENGTH * 0.75)) continue;
        const d = Math.hypot(endX - feet.x, endZ - feet.z);
        // Só a ponta para onde se está olhando conta, para não emendar nas costas do jogador.
        if (d >= bestDist || (endX - feet.x) * dir.x + (endZ - feet.z) * dir.z < -0.5) continue;
        bestDist = d;
        const nextYaw = (way === 1 ? yaw : yaw + Math.PI) + turn;
        best = {
          x: endX + Math.sin(nextYaw) * (TUNNEL_LENGTH / 2),
          z: endZ + Math.cos(nextYaw) * (TUNNEL_LENGTH / 2),
          y: m.y ?? 0,
          yaw: nextYaw,
        };
      }
    }
    if (best) return best;
    const step = Math.PI / 12;
    const yaw = Math.round(Math.atan2(dir.x, dir.z) / step) * step + turn;
    const ahead = TUNNEL_LENGTH / 2 + 0.6;
    return {
      x: feet.x + Math.sin(yaw) * ahead,
      z: feet.z + Math.cos(yaw) * ahead,
      y: Math.round(feet.y * 4) / 4,
      yaw,
    };
  }

  /** Distância até o chão na direção da mira. Com mapa de alturas o chão tem relevo: avança pelo raio até tocar nele. */
  private aimDistance(eyeX: number, eyeY: number, eyeZ: number, dir: { x: number; y: number; z: number }): number {
    if (!this.level.heightmap && !this.level.pieces?.length) return -eyeY / dir.y;
    const hits = (t: number) => {
      const px = eyeX + dir.x * t;
      const pz = eyeZ + dir.z * t;
      const py = eyeY + dir.y * t;
      // Sobre o vazio não há chão para tocar: a mira para na altura dos pés, ao lado da ilha, para expandir ali.
      if (isBlockedGround(this.level, px, pz)) {
        // Com pincel de chão, a mira rente ao horizonte não foge para longe: para no alcance, ainda perto da ilha.
        const far = !!PAINT_TOOLS[this.tool] && Math.hypot(px - this.feetX, pz - this.feetZ) >= AIM_FREE_REACH;
        return far || py <= this.feetY;
      }
      // No terreno de voxels (cavernas), a mira para na rocha de verdade: o vão do corte é espaço livre.
      if (inVoxelRegion(this.level, px, pz)) return pointSolid(this.level, px, py, pz);
      return py <= walkFloor(this.level, px, pz, py) || py <= (piecesTopAt(this.level, px, pz, py + 0.5) ?? -Infinity);
    };
    for (let t = 0.5; t < 200; t += 0.5) {
      if (!hits(t)) continue;
      // Refina entre o último passo livre e o que tocou, para o ponto ficar exatamente sob a mira.
      let free = t - 0.5;
      let hit = t;
      for (let k = 0; k < 6; k++) {
        const mid = (free + hit) / 2;
        if (hits(mid)) hit = mid;
        else free = mid;
      }
      return hit;
    }
    // A mira não toca em nada (reto, para o vazio): usa o ponto à frente, para editar e expandir na horizontal.
    return AIM_FREE_REACH / Math.max(Math.hypot(dir.x, dir.z), 0.2);
  }

  /** Contorno do pincel acompanhando o relevo: mostra exatamente a área que será alterada. */
  private updateBrushRing(x: number, z: number, y: number, radius: number) {
    this.ghost!.position.set(x, 0, z);
    const ring = (r: number) =>
      Array.from({ length: BRUSH_RING_POINTS + 1 }, (_, k) => {
        const a = (k / BRUSH_RING_POINTS) * Math.PI * 2;
        const px = Math.cos(a) * r;
        const pz = Math.sin(a) * r;
        const over = PAINT_TOOLS[this.tool] && isBlockedGround(this.level, x + px, z + pz);
        return new Vector3(px, (over ? y : walkFloor(this.level, x + px, z + pz, y)) + 0.12, pz);
      });
    MeshBuilder.CreateLineSystem('editor-brush', {
      lines: [ring(radius), ring(radius * 0.96)],
      instance: this.brushRing!,
    });
  }

  /** Começa/termina de pintar (botão esquerdo apertado/solto). */
  setPainting(on: boolean) {
    if (!on && this.painting && this.tool === 'trail' && this.lastPaint) this.carveTrail();
    this.painting = on;
    if (!on) this.undoNewStep = true;
    if (!on) this.lastDig = null;
    if (!on) this.lastPaint = null;
    if (!on && this.tool === 'stoneStairs') this.stone.endPath(this.cursor.position.x, this.cursor.position.z);
  }

  /** Item colocado mais perto do ponto (até 3 m), ou null. */
  private nearestItem(x: number, z: number): PlacedItem | null {
    // A peça que a mira acerta (parede, piso de cima...) vem antes da mais perto no chão.
    const aimed = this.aimPiece;
    if (aimed) {
      const hit = this.items.find(
        (i) =>
          PIECE_TOOLS[i.tool] &&
          (i.kind ?? PIECE_TOOLS[i.tool]!.kind) === aimed.kind &&
          Math.abs(i.x - aimed.x) < 0.01 &&
          Math.abs(i.z - aimed.z) < 0.01 &&
          (i.y ?? 0) === aimed.y &&
          (i.yaw ?? 0) === aimed.yaw,
      );
      if (hit) return hit;
    }
    let best: PlacedItem | null = null;
    let bestDist = 3;
    for (const item of this.items) {
      // Numa pilha de peças, a altura da mira decide qual delas.
      const dy = PIECE_TOOLS[item.tool] ? Math.abs((item.y ?? 0) + 0.5 - this.cursor.position.y) * 0.5 : 0;
      const d = Math.hypot(item.x - x, item.z - z) + dy;
      if (d < bestDist) {
        bestDist = d;
        best = item;
      }
    }
    return best;
  }

  /** Liga/desliga o destaque do item sob a mira. */
  toggleHighlight() {
    this.highlightOn = !this.highlightOn;
    if (!this.highlightOn) this.highlight.setEnabled(false);
    this.onStatus(`Destaque do item: ${this.highlightOn ? 'ligado' : 'desligado'}`);
  }

  /** Solta o item escolhido pelo menu (ele deixa de ficar em destaque fixo). */
  releaseSelection() {
    this.selected = null;
    this.highlight.setEnabled(false);
  }

  private updateHighlight(x: number, z: number) {
    const usingBrush =
      this.tool === 'raise' ||
      this.tool === 'lower' ||
      this.tool === 'tunnel' ||
      !!this.volumeTool() ||
      !!PAINT_TOOLS[this.tool] ||
      !!SCULPT_TOOLS[this.tool];
    const it = this.selected ?? (this.highlightOn && !usingBrush ? this.nearestItem(x, z) : null);
    if (!it) {
      this.highlight.setEnabled(false);
      return;
    }
    const r =
      it.tool === 'portal'
        ? PORTAL_RADIUS - 0.3
        : it.tool === 'rock' ||
            it.tool === 'pillar' ||
            it.tool === 'raise' ||
            it.tool === 'lower' ||
            it.tool === 'tunnel' ||
            PAINT_TOOLS[it.tool] ||
            SCULPT_TOOLS[it.tool]
          ? (it.radius ?? 1)
          : it.tool === 'tree'
            ? 0.8 * (it.scale ?? 1)
            : 0.9 * (it.scale ?? 1);
    const pulse = 1 + 0.06 * Math.sin(performance.now() / 150);
    this.highlight.scaling.set(r * pulse + 0.3, 1, r * pulse + 0.3);
    const baseY =
      it.tool === 'tunnel' || PIECE_TOOLS[it.tool] || PAINT_TOOLS[it.tool] ? 0 : groundHeight(this.level, it.x, it.z);
    this.highlight.position.set(it.x, baseY + (it.y ?? 0) + 0.08, it.z);
    this.highlight.setEnabled(true);
  }

  /** Clique esquerdo: coloca o objeto da ferramenta atual. */
  place() {
    if (!this.active) return;
    if (!this.cursorVisible) {
      this.onStatus(
        this.tool === 'light' ? 'Mire no teto ou no chão para colocar a luz.' : 'Mire no chão para colocar.',
      );
      return;
    }
    if (this.tool === 'portal' && this.portalTarget === this.layerId) {
      this.onStatus('Ainda não há outra camada para ligar: o portal volta quando a camada subterrânea existir.');
      return;
    }
    if (this.tool === 'bridge' || this.tool === 'stoneStairs') {
      if (!this.voxel) {
        this.onStatus('Ponte e escada de pedra só estão disponíveis na Camada 1.');
        return;
      }
      if (this.tool === 'bridge') this.stone.clickBridge(this.cursor.position.x, this.cursor.position.z);
      else if (!this.painting) this.stone.startPath(this.cursor.position.x, this.cursor.position.z);
      return;
    }
    if (
      (this.tool === 'tree' ||
        this.tool === 'rock' ||
        this.tool === 'path' ||
        this.tool === 'island' ||
        this.tool === 'steps') &&
      !this.models.has(this.tool)
    ) {
      this.ensureModel(this.tool);
      this.onStatus('Carregando o modelo, tente de novo em instantes...');
      return;
    }
    if (this.tool === 'prop' && !this.models.has(this.propKind)) {
      this.ensureModel(this.propKind);
      this.onStatus('Carregando o modelo, tente de novo em instantes...');
      return;
    }
    const house = houseKind(this.tool);
    if (house) {
      const snap = this.snapHouse(house, this.cursor.position.x, this.cursor.position.z);
      const extra = { kind: house, yaw: snap.yaw, scale: 1, y: snap.y };
      const taken = this.items.some(
        (i) =>
          PIECE_TOOLS[i.tool] &&
          Math.abs(i.x - snap.x) < 0.01 &&
          Math.abs(i.z - snap.z) < 0.01 &&
          Math.abs((i.y ?? 0) - snap.y) < 0.01 &&
          (i.kind === house || (HOUSE_EDGE_FILL.has(i.kind ?? '') && HOUSE_EDGE_FILL.has(house))),
      );
      if (taken) {
        this.onStatus('Já há uma peça neste encaixe.');
        return;
      }
      const mesh = this.makeVisual(this.tool, snap.x, snap.z, false, extra);
      this.items.push({ tool: this.tool, x: snap.x, z: snap.z, mesh, ...extra });
      this.syncLevel();
      this.send('add', this.tool, { x: snap.x, z: snap.z, ...extra });
      this.onStatus(`${toolLabel(this.tool)} encaixado(a). Total: ${this.items.length}`);
      return;
    }
    if (PIECE_TOOLS[this.tool]) {
      const snap = this.snapPiece(this.cursor.position.x, this.cursor.position.z);
      const extra = { ...this.defaults(this.tool), y: snap.y };
      const taken = this.items.some(
        (i) =>
          PIECE_TOOLS[i.tool] &&
          Math.abs(i.x - snap.x) < 0.01 &&
          Math.abs(i.z - snap.z) < 0.01 &&
          i.y === snap.y &&
          (i.kind !== 'wall' || (extra.kind === 'wall' && i.yaw === extra.yaw)),
      );
      if (taken) {
        this.onStatus('Já há uma peça neste encaixe.');
        return;
      }
      const mesh = this.makeVisual(this.tool, snap.x, snap.z, false, extra);
      this.items.push({ tool: this.tool, x: snap.x, z: snap.z, mesh, ...extra });
      this.syncLevel();
      this.send('add', this.tool, { x: snap.x, z: snap.z, ...extra });
      this.onStatus(`${toolLabel(this.tool)} encaixado(a). Total: ${this.items.length}`);
      return;
    }
    const x = this.cursor.position.x;
    const z = this.cursor.position.z;
    const vol = this.volumeTool();
    if (vol) {
      this.placeVolume(vol);
      return;
    }
    // Primeiro clique de uma passada: define a altura da camada nova de terreno, que fica igual até soltar o botão.
    if (this.tool === 'createGround' && !this.lastPaint) {
      // Sobre terra (ou peça), o chão novo nasce rente a ela: clicar de novo não empilha camada nem faz coluna.
      // No vazio, nasce na altura do apoio mais perto (terra ou peça), preso a ele, sem degrau; sem apoio por
      // perto, na altura dos pés. T e G sobem e descem o terreno novo em camadas.
      if (!isBlockedGround(this.level, x, z)) {
        this.createY = Math.round((this.cursor.position.y - 0.1) * 4) / 4;
        this.anchorNote = 'rente ao chão';
      } else {
        const anchor = this.groundAnchor(x, z);
        this.createY = Math.round((anchor ? anchor.y : this.feetY) * 4) / 4;
        this.anchorNote = anchor ? `preso a ${anchor.what}` : 'sem apoio por perto: na altura dos pés';
      }
      this.createY += this.groundLift * CREATE_LAYER_HEIGHT;
    }
    if (this.tool === 'dig') {
      this.onStatus('Remover bloco só está disponível na Camada 1.');
      return;
    }
    // Trilha: o primeiro ponto da passada abre uma trilha nova; os seguintes, segurando o botão, emendam nela.
    if (this.tool === 'trail' && !this.lastPaint)
      this.trailId = `${this.trailStyle === 'stone' ? ROAD_PREFIX : this.trailStyle === 'wheat' ? WHEAT_PREFIX : 't'}${Date.now().toString(36)}`;
    if (this.tool === 'grass' || this.tool === 'trail' || PAINT_TOOLS[this.tool] || SCULPT_TOOLS[this.tool])
      this.lastPaint = { x, z };
    // Tamanho padrão da ferramenta vezes o multiplicador escolhido (o nível usa os mesmos campos ao carregar).
    const extra = this.defaults(this.tool);
    const hm = this.level.heightmap;
    if (PAINT_TOOLS[this.tool] && hm?.surface && this.tool !== 'createGround' && !this.voxel) {
      const stroke = { x, z, radius: extra.radius ?? 3, kind: extra.kind ?? '' };
      if (applySurfacePaint({ ...hm, surface: hm.surface }, [stroke]) === hm.surface) {
        this.onStatus('Nada mudou aqui: já é esse tipo de chão ou está fora do limite do mapa.');
        return;
      }
    }
    if (this.tool === 'createGround') extra.y = this.createY;
    let y =
      this.tool === 'tunnel' || this.tool === 'portal' || this.tool === 'trail' || PAINT_TOOLS[this.tool]
        ? 0
        : this.stackOffset(x, z);
    // Dentro de uma caverna cavada, o item fica no chão da caverna (abaixo do relevo), não na superfície do morro.
    const caveDrop = this.aimFloorY - groundHeight(this.level, x, z);
    // Em cima de rocha criada (Criar, Elevar), fica no topo dela.
    const onEdit = caveDrop < -0.3 || (caveDrop > 0.3 && this.voxel);
    const flatTool =
      PAINT_TOOLS[this.tool] || SCULPT_TOOLS[this.tool] || this.tool === 'tunnel' || this.tool === 'trail';
    if (y === 0 && onEdit && !flatTool) {
      y = caveDrop;
    }
    if (y !== 0) extra.y = y;
    if (
      this.tool === 'creature' &&
      this.items.some((i) => i.tool === 'creature' && Math.hypot(i.x - x, i.z - z) < 0.5)
    ) {
      this.onStatus('Já há um monstro neste ponto.');
      return;
    }
    // Definitivo na hora: aparece como no jogo, colide para todos e é salvo sozinho.
    const mesh = this.makeVisual(this.tool, x, z, false, extra);
    this.items.push({ tool: this.tool, x, z, mesh, ...extra });
    if (this.tool === 'tunnel') this.tunnelTurn = 0;
    this.nextAutoYaw = Math.random() * Math.PI * 2;
    this.ghostTool = null;
    this.syncLevel();
    this.send('add', this.tool, { x, z, ...extra });
    this.onStatus(
      this.tool === 'createGround'
        ? `Terreno criado (${this.anchorNote}, altura ${this.createY.toFixed(2)} m). T/G sobem e descem o terreno novo.`
        : `${toolLabel(this.tool)} colocado(a). Total: ${this.items.length}`,
    );
  }

  /** Atualiza a colisão local (previsão do jogador) com o que está nos itens, igual ao que o servidor monta. */
  private syncLevel() {
    const of = (tool: EditorTool) => this.items.filter((i) => i.tool === tool);
    // Antes do relevo: o chão da Camada 1 fica plano em volta dos portais.
    this.level.portals = [
      ...of('portal').map((i) => ({
        x: i.x,
        z: i.z,
        radius: PORTAL_RADIUS,
        targetLayer: Number(i.kind) || 1,
        yaw: i.yaw ?? 0,
      })),
      ...this.fixedPortals,
    ];
    this.level.rocks = of('rock').map((i) => ({
      x: i.x,
      z: i.z,
      radius: i.radius ?? 1,
      height: i.height ?? 1.2,
      y: i.y,
      yaw: i.yaw,
      kind: i.kind,
    }));
    this.level.pillars = of('pillar').map((i) => ({
      x: i.x,
      z: i.z,
      radius: i.radius ?? 1.4,
      height: i.height ?? LAYER1_CEILING,
    }));
    this.level.trails = [
      ...of('trail').map((i) => ({ x: i.x, z: i.z, radius: i.radius ?? TRAIL_HALF_WIDTH, kind: i.kind ?? '' })),
      ...(this.level.trails ?? []).filter((t) => t.kind === CAVE_ACCESS_TRAIL),
    ];
    refreshTrails(this.scene, this.level);
    this.level.terrain = [...of('raise'), ...of('lower')].map((i) => ({
      x: i.x,
      z: i.z,
      radius: i.radius ?? 4,
      delta: i.delta ?? 0,
    }));
    const hm = this.level.heightmap;
    if (this.voxel && hm) {
      // Camada 1: Elevar/Rebaixar e Aplainar/Alisar sobre a caverna já esculpida; a malha é refeita no próximo quadro.
      this.level.sculpt = this.items
        .filter((i) => SCULPT_TOOLS[i.tool])
        .map((i) => ({ x: i.x, z: i.z, radius: i.radius ?? 2, kind: i.kind ?? 'smooth', y: i.y }));
      const world = isWorldLayer(this.layerId);
      // Túneis: a sala fixa da caverna mais os túneis cavados no editor.
      const fixed = world ? [] : layer1Base().tiles;
      const dug = this.items
        .filter((i) => i.tool === 'tunnel')
        .map((i) => ({ x: i.x, z: i.z, y: i.y ?? 0, yaw: i.yaw ?? 0 }))
        .filter((t) => !fixed.some((b) => Math.hypot(b.x - t.x, b.z - t.z) < 0.01));
      this.level.tunnels = [...fixed, ...dug];
      this.level.dug = this.items
        .filter((i) => i.tool === 'dig')
        .map((i) =>
          i.radius
            ? {
                x: i.x,
                z: i.z,
                y: i.y,
                radius: i.radius,
                ...(i.kind ? { kind: i.kind } : {}),
                ...(i.height !== undefined ? { height: i.height } : {}),
                ...(i.yaw !== undefined ? { yaw: i.yaw } : {}),
                ...(i.delta !== undefined ? { delta: i.delta } : {}),
                ...(i.length !== undefined ? { length: i.length } : {}),
                ...(i.group ? { group: i.group } : {}),
              }
            : { x: i.x, z: i.z, y: i.y },
        );
      // Pintura da Camada 1: a cor do chão (o mapa de pintura que o material do terreno lê) e a água (lagos e rios).
      this.level.surfacePaint = this.items
        .filter((i) => PAINT_TOOLS[i.tool] && i.tool !== 'createGround' && i.tool !== 'removeGround')
        .map((i) => ({
          x: i.x,
          z: i.z,
          radius: i.radius ?? 3,
          kind: i.kind ?? PAINT_TOOLS[i.tool]!.kind,
          ...(i.tool === 'spring' && i.yaw !== undefined ? { yaw: i.yaw } : {}),
        }));
      // Relevo e água do mapa inteiro (~2 s somando a remontagem): só refaz quando as entradas deles mudam. Pôr pedra,
      // prop ou luz, ou pintar grama, mantém o mesmo `hm.data`, e a remontagem pula o mar e o remendo.
      // Os cortes de rocha só entram na água dentro do recorte em volta da água pintada (pinceladas + margem; ver
      // layer1Water): cavar longe dela não muda o resultado.
      // Mesma assinatura do servidor (buildLayer1): os dois recalculam nas mesmas edições e a física bate.
      const { terrain, sculpt, surfacePaint } = this.level;
      const reliefSig = layer1ReliefSig(terrain, sculpt, surfacePaint, this.level.dug);
      const restSig = layer1ReliefSig(terrain, sculpt, surfacePaint, []);
      // Só os cortes mudaram: o mar e as praias saem das mesmas alturas e da mesma água pintada.
      const onlyDug = hm === this.reliefHm && restSig === this.reliefRestSig;
      if (this.reliefTimer) clearTimeout(this.reliefTimer);
      this.reliefTimer = undefined;
      // No mundo de um jogador o relevo de base é fixo (buildWorld): não há mar nem lagos para refazer.
      if (!world && reliefSig !== this.reliefSig && onlyDug && !this.reliefNow) {
        // Igual ao servidor (LayerRoom): o corte vale na hora e os lagos (~1 s) são refeitos quando os cortes param.
        this.reliefTimer = setTimeout(() => {
          this.reliefTimer = undefined;
          this.reliefNow = true;
          this.syncLevel();
          this.reliefNow = false;
        }, LAYER1_WATER_DEFER_MS);
      } else if (!world && (reliefSig !== this.reliefSig || hm !== this.reliefHm)) {
        const base = layer1Base().hm;
        this.reliefRestSig = restSig;
        this.reliefSig = reliefSig;
        this.reliefHm = hm;
        const prev = onlyDug ? hm.data : undefined;
        const sculpted = applySculpt(base, base.data, this.level.terrain, this.level.sculpt);
        const next = layer1Water(hm, sculpted, this.level.terrain, this.level.surfacePaint, this.level.dug, base.data);
        // Mesmas alturas de antes (o comum ao cavar perto da água): mantém o mapa antigo, e o mar não é refeito.
        // O mar pode mudar mesmo assim: um canal cavado ligado a ele enche (sea.cut).
        if (prev && next.data.length === prev.length && next.data.every((v, k) => v === prev[k])) {
          hm.water = next.water;
          hm.sea = next.sea;
        } else Object.assign(hm, next);
      }
      this.terrainDirty = true;
    } else {
      refreshReliefGround(this.scene, this.level);
    }
    this.level.props = of('prop').map((i) => ({
      x: i.x,
      z: i.z,
      kind: i.kind ?? this.propKind,
      scale: i.scale ?? 1,
      yaw: i.yaw ?? 0,
    }));
    this.level.ceilingLights = of('light').map((i) => ({ x: i.x, z: i.z, scale: i.scale ?? 1 }));
    refreshCeilingLights(this.scene, this.level);
    this.level.pieces = this.items
      .filter((i) => PIECE_TOOLS[i.tool])
      .map((i) => ({
        x: i.x,
        z: i.z,
        y: i.y ?? 0,
        yaw: i.yaw ?? 0,
        kind: i.kind ?? PIECE_TOOLS[i.tool]!.kind,
        scale: i.scale ?? 1,
      }));
    this.level.steps = of('steps').map((i) => ({ x: i.x, z: i.z, scale: i.scale ?? 1, yaw: i.yaw ?? 0 }));
    this.level.creatures = of('creature').map((i) => ({
      x: i.x,
      z: i.z,
      kind: isCreatureKind(i.kind) ? i.kind : this.creatureKind,
      scale: i.scale ?? 1,
    }));
    this.level.pickups = of('pickup').map((i) => ({
      x: i.x,
      z: i.z,
      kind: i.kind ?? this.pickupKind,
      y: i.y ?? 0,
      size: i.size ?? this.pickupSize,
    }));
    this.level.mushrooms = of('mushroom').map((i) => ({ x: i.x, z: i.z, scale: i.scale ?? 0.8, y: i.y, yaw: i.yaw }));
    this.level.trees = of('tree').map((i) => ({
      x: i.x,
      z: i.z,
      radius: 0.8 * (i.scale ?? 1),
      height: 8 * (i.scale ?? 1),
      y: i.y,
      yaw: i.yaw,
      kind: i.kind,
    }));
    // Cavernas das nascentes (só a Camada 1 tem a lista) e a colisão dos objetos: a mesma conta do servidor.
    const world = isWorldLayer(this.layerId);
    if (world) this.level.solids = propColliders(this.level.props);
    if (!world && this.level.springCaves) {
      const caves = springCaves(this.level.surfacePaint);
      if (JSON.stringify(caves) !== JSON.stringify(this.level.springCaves)) {
        this.level.springCaves = caves;
        void refreshSpringCaves(this.scene, this.level);
      }
      this.level.solids = [
        ...propColliders(this.layerId === 1 ? [...this.level.props, MERCHANT_STALL] : this.level.props),
        ...springCaveColliders(caves),
      ];
    }
  }

  /** Remove do cenário o objeto que o nível desenhou para este item (ao vivo, sem recarregar). */
  /** Quantas criaturas do tipo (guarda ou torre) já estão colocadas neste mapa. */
  placedCount(kind: string): number {
    return this.items.filter((i) => i.tool === 'creature' && i.kind === kind).length;
  }

  private removeSceneItem(tool: EditorTool, x: number, z: number, y?: number, kind?: string) {
    const tagged = [...this.scene.meshes, ...this.scene.transformNodes].filter((n) => {
      const m = n.metadata as { item?: string; x?: number; z?: number; y?: number; kind?: string } | null;
      if (PIECE_TOOLS[tool]) {
        return (
          m?.item === 'piece' &&
          m.kind === kind &&
          m.y === y &&
          Math.abs((m.x ?? 1e9) - x) < 0.01 &&
          Math.abs((m.z ?? 1e9) - z) < 0.01
        );
      }
      return m?.item === tool && Math.abs((m.x ?? 1e9) - x) < 0.01 && Math.abs((m.z ?? 1e9) - z) < 0.01;
    });
    for (const n of tagged) n.dispose();
  }

  /** Fila de envios: a ordem de colocar/remover é mantida mesmo com a rede lenta. */
  private sending: Promise<void> = Promise.resolve();
  /** Hora da última pincelada de Remover (segurar o botão cava de novo a cada intervalo). */
  private lastDigAt = 0;
  /** Chão sob a mira (o da caverna, se a mira está dentro de uma). */
  private aimFloorY = 0;
  /** Centro da última bola cavada na passada atual (evita empilhar bolas no mesmo lugar). */
  private lastDig: { x: number; y: number; z: number } | null = null;
  /** Prévia da bola de cavar. */
  private digBall: Mesh | null = null;

  /** Raio do corte (m): 2 m vezes o tamanho da roda do mouse (no tamanho 1 sobram ~2,6 m de altura livre). */
  private digRadius(): number {
    return 2 * this.size;
  }

  /** Primeiro ponto de rocha na linha da mira (até 20 m), ou null. */
  private digAim(): { x: number; y: number; z: number } | null {
    const { x: ex, y: ey, z: ez } = this.aimEye;
    const { x: dx, y: dy, z: dz } = this.aimDir;
    for (let t = 0.3; t <= 20; t += 0.05) {
      const px = ex + dx * t;
      const py = ey + dy * t;
      const pz = ez + dz * t;
      if (pointSolid(this.level, px, py, pz)) return { x: px, y: py, z: pz };
    }
    return null;
  }

  /** Pincel de volume da ferramenta (só na Camada 1), ou undefined. */
  /** Terreno de voxels com edições de volume: a ilha principal e os mundos dos jogadores. */
  private get voxel(): boolean {
    return this.layerId === 1 || isWorldLayer(this.layerId);
  }

  private volumeTool(tool: EditorTool = this.tool) {
    return this.voxel ? VOLUME_TOOLS[tool] : undefined;
  }

  /** Centro da bola de prévia: o ponto mirado; Criar e Aplainar seguram a altura do primeiro clique da passada. */
  private volumeCenter(hit: { x: number; y: number; z: number }): { x: number; y: number; z: number } {
    const op = this.volumeTool()?.op;
    if (this.lastDig && (op === 'add' || op === 'flat' || op === 'level'))
      return { x: hit.x, y: this.strokeY, z: hit.z };
    return hit;
  }

  /** Mostra a bola de prévia na mira (com Remover bloco e os pincéis de volume da Camada 1). */
  private updateDigBall() {
    const vol = this.volumeTool();
    const hit = vol ? this.digAim() : null;
    if (!vol || !hit) {
      this.digBall?.setEnabled(false);
      return;
    }
    if (!this.digBall) {
      this.digBall = MeshBuilder.CreateSphere('editor-dig-ball', { diameter: 2, segments: 16 }, this.scene);
      this.digBall.material = solidMaterial(this.scene, 'dig-ball', vol.color, vol.color.scale(0.5), 0.35);
      this.digBall.isPickable = false;
    }
    const mat = this.digBall.material as StandardMaterial;
    mat.diffuseColor = vol.color;
    mat.emissiveColor = vol.color.scale(0.5);
    const c = this.volumeCenter(hit);
    const r = this.digRadius();
    const flat = vol.op === 'raise' || vol.op === 'lower' ? VOLUME_STEP : vol.op === 'smooth' ? SMOOTH_BAND : 1;
    this.digBall.setEnabled(true);
    this.digBall.position.set(c.x, c.y, c.z);
    this.digBall.scaling.set(r, r * flat, r);
  }

  /**
   * Uma pincelada de volume (Camada 1), como o Remover bloco: tira, põe ou acerta a rocha em volta do ponto mirado.
   * Segurar o botão repete; a roda do mouse muda o tamanho.
   */
  private placeVolume(vol: NonNullable<(typeof VOLUME_TOOLS)[EditorTool]>) {
    const hit = this.digAim();
    if (!hit) {
      this.onStatus('Nada sólido na mira.');
      return;
    }
    const op = vol.op;
    const radius = this.digRadius();
    const last = this.lastDig;
    this.lastDigAt = performance.now();
    // Elevar e Rebaixar somam no mesmo lugar; os outros só repetem depois de mover a mira.
    const stacks = op === 'raise' || op === 'lower';
    if (!stacks && last && Math.hypot(hit.x - last.x, hit.y - last.y, hit.z - last.z) < radius * 0.35) return;
    if (!last) this.strokeY = Math.round(hit.y * 100) / 100;
    this.lastDig = hit;
    const r2 = (v: number) => Math.round(v * 100) / 100;
    const c = this.volumeCenter(hit);
    const item: Partial<PlacedItem> & { x: number; y: number; z: number; radius: number } = {
      x: c.x,
      y: r2(c.y),
      z: c.z,
      radius: r2(radius),
    };
    if (op) item.kind = op;
    if (stacks) item.height = r2(radius * VOLUME_STEP);
    if (op === 'smooth') {
      const plane = this.fitPlane(hit, radius);
      item.y = r2(plane.y);
      item.yaw = Math.round(plane.yaw * 1000) / 1000;
      item.delta = Math.round(plane.slope * 1000) / 1000;
    }
    const mesh = new TransformNode('dig-marker', this.scene);
    mesh.position.set(item.x, item.y, item.z);
    this.items.push({ tool: 'dig', ...item, mesh });
    this.syncLevel();
    this.lastDigAt = performance.now(); // a repetição conta depois do cálculo (ver update)
    this.send('add', 'dig', item);
    this.regrow([item]);
    this.onStatus(`${vol.label}: área de ${(radius * 2).toFixed(1)} m ${vol.done}. Segure o botão para continuar.`);
  }

  /** Refaz as manchas de grama em cima das edições: os tufos sobre o chão que mudou acompanham. */
  private regrow(edits: { x: number; z: number; radius?: number }[]) {
    for (const g of this.items) {
      if (g.tool !== 'grass') continue;
      const near = (e: { x: number; z: number; radius?: number }) =>
        Math.hypot(g.x - e.x, g.z - e.z) <= (e.radius ?? 1) * 1.3 + 1.5 * (g.scale ?? 1);
      if (!edits.some(near)) continue;
      this.removeSceneItem('grass', g.x, g.z);
      g.mesh?.dispose();
      g.mesh = this.makeVisual('grass', g.x, g.z, false, { scale: g.scale });
    }
  }

  /** O servidor recusou o item que já estava na tela: tira, para ninguém ver o que não existe. */
  private dropRefused(tool: EditorTool, item: Partial<PlacedItem>) {
    let k = this.items.length - 1;
    while (
      k >= 0 &&
      !(
        this.items[k].tool === tool &&
        this.items[k].x === item.x &&
        this.items[k].z === item.z &&
        this.items[k].y === item.y
      )
    )
      k--;
    if (k < 0) return;
    const [it] = this.items.splice(k, 1);
    it.mesh?.dispose();
    if (this.selected === it) this.selected = null;
    this.syncLevel();
    if (tool === 'dig') this.regrow([it]);
  }

  /** Espera o modelo do item ficar pronto (até 8 s; sem ele, o item aparece como marcador). */
  private async modelReady(tool: EditorTool, it: Partial<PlacedItem> & { x: number; z: number }) {
    const key = tool === 'prop' ? it.kind : MODEL_TOOLS.includes(tool) ? tool : undefined;
    if (!key) return;
    this.ensureModel(key);
    for (let n = 0; n < 80 && !this.models.has(key); n++) await new Promise((r) => setTimeout(r, 100));
    const kind = treeKindOf(it.kind);
    if (tool === 'tree' && isNatureKind(kind))
      await loadNatureVariant(this.scene, kind, natureVariant(kind, it.x, it.z)).catch(() => undefined);
  }

  /** Mostra o que outra pessoa construiu ou tirou neste mundo (já está salvo: nada é enviado). */
  async applyEdits(edits: WorldEdit[]): Promise<void> {
    if (!edits.length) return;
    for (const e of edits) {
      if (e.op !== 'add') continue;
      for (const i of e.items) await this.modelReady(e.tool as EditorTool, i);
    }
    const shown: PlacedItem[] = [];
    const ground: { x: number; z: number; radius?: number }[] = [];
    for (const e of edits) {
      const tool = e.tool as EditorTool;
      for (const i of e.items) {
        if (tool === 'dig') ground.push(i);
        if (e.op === 'add') {
          const it: PlacedItem = { ...i, tool };
          this.items.push(it);
          shown.push(it);
          continue;
        }
        // A mesma busca do servidor: o mais recente igual.
        const same = (o: PlacedItem) =>
          o.tool === tool &&
          Math.abs(o.x - i.x) < 0.01 &&
          Math.abs(o.z - i.z) < 0.01 &&
          (PIECE_TOOLS[tool]
            ? (o.y ?? 0) === (i.y ?? 0) && (o.yaw ?? 0) === (i.yaw ?? 0) && o.kind === i.kind
            : !i.group || (o.group === i.group && o.y === i.y && o.kind === i.kind));
        let k = this.items.length - 1;
        while (k >= 0 && !same(this.items[k])) k--;
        if (k < 0) continue;
        const [it] = this.items.splice(k, 1);
        it.mesh?.dispose();
        this.removeSceneItem(it.tool, it.x, it.z, it.y, it.kind);
        if (this.selected === it) this.selected = null;
      }
    }
    // Primeiro o chão, depois os objetos: eles assentam no relevo já mudado.
    this.syncLevel();
    for (const it of shown)
      if (it.tool !== 'dig' && this.items.includes(it)) it.mesh = this.makeVisual(it.tool, it.x, it.z, false, it);
    if (ground.length) this.regrow(ground);
  }

  /** Plano que melhor passa pelo chão em volta do ponto (Alisar acerta o relevo nele). */
  private fitPlane(hit: { x: number; y: number; z: number }, radius: number) {
    const pts: { dx: number; dz: number; h: number }[] = [];
    const step = Math.max(0.25, radius / 4);
    for (let dx = -radius; dx <= radius + 1e-6; dx += step) {
      for (let dz = -radius; dz <= radius + 1e-6; dz += step) {
        if (dx * dx + dz * dz > radius * radius) continue;
        // Só chão de verdade: topo de rocha com ar em cima. Na caverna, parede e teto davam "chão" acima da mira e o
        // plano saía torto, deixando lajes inclinadas e buracos para fora da caverna.
        const h = openFloor(this.level, hit.x + dx, hit.z + dz, hit.y + radius);
        if (h !== null && Math.abs(h - hit.y) <= radius * 1.5) pts.push({ dx, dz, h });
      }
    }
    if (pts.length < 3) return { y: hit.y, yaw: 0, slope: 0 };
    const n = pts.length;
    const mx = pts.reduce((a, p) => a + p.dx, 0) / n;
    const mz = pts.reduce((a, p) => a + p.dz, 0) / n;
    const mh = pts.reduce((a, p) => a + p.h, 0) / n;
    let sxx = 0;
    let szz = 0;
    let sxz = 0;
    let sxh = 0;
    let szh = 0;
    for (const p of pts) {
      const x = p.dx - mx;
      const z = p.dz - mz;
      const h = p.h - mh;
      sxx += x * x;
      szz += z * z;
      sxz += x * z;
      sxh += x * h;
      szh += z * h;
    }
    const det = sxx * szz - sxz * sxz;
    const b = det > 1e-9 ? (sxh * szz - szh * sxz) / det : 0;
    const c = det > 1e-9 ? (szh * sxx - sxh * sxz) / det : 0;
    const slope = Math.min(1.5, Math.hypot(b, c));
    return { y: mh - b * mx - c * mz, yaw: Math.atan2(b, c), slope };
  }

  /** Manda uma operação (colocar/remover) ao servidor, que a aplica sobre o que já está salvo. */
  private send(op: 'add' | 'remove', tool: EditorTool, item: Partial<PlacedItem>, batch?: Partial<PlacedItem>[]) {
    const pick = ({ x, z, radius, height, scale, y, yaw, delta, length, kind, group }: Partial<PlacedItem>) => ({
      group,
      length,
      x,
      z,
      radius,
      height,
      scale,
      y,
      yaw,
      delta,
      kind,
    });
    if (op === 'add' && !batch) this.recordUndo(tool);
    const body = JSON.stringify({ op, tool, item: pick(item), items: batch?.map(pick) });
    this.sending = this.sending.then(async () => {
      // Servidor reiniciando (modo watch, ~5 s) ou banco fora: tenta de novo por até ~1 min, na mesma ordem. Antes o
      // item ficava só na tela e sumia ao recarregar.
      for (let attempt = 1; ; attempt++) {
        try {
          const res = await fetch(`${serverUrl()}/dev/layer-item/${this.layerId}`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', ...authHeaders() },
            body,
          });
          if (res.ok) {
            if (attempt > 1) this.onStatus('Salvo.');
            return;
          }
          // Só 503 (banco fora) vale tentar de novo; recusa (sem permissão, pedido inválido) não muda tentando.
          if (res.status !== 503) {
            const why = (await res.json().catch(() => null)) as { error?: string } | null;
            if (op === 'add' && !batch) this.dropRefused(tool, item);
            this.onStatus(why?.error ?? 'Erro ao salvar no banco.');
            return;
          }
        } catch (err) {
          console.error(err); // servidor inacessível (reiniciando): tenta de novo
        }
        if (attempt >= SAVE_RETRIES) {
          this.onStatus('Erro ao salvar (servidor inacessível): este item não foi salvo.');
          return;
        }
        this.onStatus('Servidor fora do ar: tentando salvar de novo...');
        await new Promise((r) => setTimeout(r, SAVE_RETRY_MS));
      }
    });
  }

  private terrainDirty = false;
  private fixedPortals: LevelLayout['portals'] = [];
  /** Entradas do último relevo/água calculados na Camada 1 (ver syncLevel) e o mapa onde foram gravados. */
  private reliefSig = '';
  private reliefRestSig = '';
  private reliefTimer?: ReturnType<typeof setTimeout>;
  private reliefNow = false;
  private reliefHm: object | undefined;
  /** Tipo de chão que Criar terreno usa: o último escolhido em Pintar. */
  private groundKind = 'd';
  /** Altura da camada nova na passada atual do pincel. */
  private createY = 0;
  /** Camadas a mais (T sobe, G desce) no terreno novo, sobre o apoio. */
  private groundLift = 0;
  /** De que o terreno criado por último ficou preso (para a mensagem). */
  private anchorNote = '';
  /** Altura em que Aplainar deixa o chão. */
  private flattenY = 0;
  /** Altura do primeiro clique da passada de volume (Criar e Aplainar ficam nela enquanto se segura o botão). */
  private strokeY = 0;
  /** Próximo módulo de túnel, recalculado a cada quadro. */
  private tunnelSnap = { x: 0, z: 0, y: 0, yaw: 0 };

  /** Olho e direção da mira no último quadro (a Remover usa para achar o primeiro bloco sólido na linha de visão). */
  private aimEye = { x: 0, y: 0, z: 0 };
  private aimDir = { x: 0, y: -1, z: 0 };
  /** Curva do próximo módulo, em passos de 15° (R e Shift+R). */
  private tunnelTurn = 0;
  /** Contorno do pincel atual (faz parte da prévia). */
  private brushRing: LinesMesh | null = null;
  /** Altura dos pés do jogador: é onde o túnel novo põe o piso. */
  private feetY = 0;
  private feetX = 0;
  private feetZ = 0;
  /** Andares a mais no encaixe das próximas peças (T sobe, G desce). */
  private pieceLift = 0;
  /** Giro das próximas peças, em quartos de volta. */
  private pieceYaw = 0;
  /** Kit de casa: giro do piso, escada e telhado (quartos de volta) e paredes viradas para o outro lado (R). */
  private houseTurn = 0;
  private houseFlip = false;
  /** Peça que a mira acerta neste quadro (ou null) e a altura do ponto mirado. */
  private aimPiece: PlacedPiece | null = null;
  private aimHitY = 0;
  private lastRebuild = 0;

  /** Item que o menu de clique direito está editando. */
  private selected: PlacedItem | null = null;

  /** Clique direito: escolhe o item mais próximo da mira e devolve o menu dele (ou null se não há item perto). */
  selectNearest(): ItemMenu | null {
    if (!this.active || !this.cursorVisible) return null;
    const x = this.cursor.position.x;
    const z = this.cursor.position.z;
    const best = this.nearestItem(x, z);
    this.selected = best;
    if (best && MODEL_TOOLS.includes(best.tool)) this.ensureModel(best.tool);
    if (best?.tool === 'prop' && best.kind) this.ensureModel(best.kind);
    return this.itemMenu();
  }

  private itemMenu(): ItemMenu | null {
    const it = this.selected;
    if (!it) return null;
    const actions: ItemMenu['actions'] = [];
    if (it.group) {
      const n = this.items.filter((i) => i.group === it.group).length;
      const what = it.group.startsWith('ponte') ? 'Ponte de pedra' : 'Escada de pedra';
      return {
        title: `${what} (${n} pinceladas)`,
        actions: [{ id: 'remove', label: `Remover a ${what.toLowerCase()}` }],
      };
    }
    const brush =
      it.tool === 'raise' ||
      it.tool === 'lower' ||
      it.tool === 'pickup' ||
      it.tool === 'creature' ||
      it.tool === 'portal' ||
      it.tool === 'tunnel' ||
      it.tool === 'trail' ||
      !!PAINT_TOOLS[it.tool] ||
      !!SCULPT_TOOLS[it.tool] ||
      !!PIECE_TOOLS[it.tool];
    if (it.tool === 'portal') {
      actions.push(
        { id: 'move', label: 'Mover (escolher onde pôr)' },
        { id: 'rotate', label: 'Girar 15°' },
        { id: 'target', label: `Destino: Camada ${it.kind ?? '?'} (trocar)` },
      );
    }
    const house = houseKind(it.tool);
    if (house) {
      const snap = PIECE_SHAPES[house].snap;
      if (snap === 'cell') actions.push({ id: 'rotate', label: 'Girar 90°' });
      if (snap === 'edge') actions.push({ id: 'rotate', label: 'Virar para o outro lado' });
    } else if (PIECE_TOOLS[it.tool]) actions.push({ id: 'rotate', label: 'Girar 15°' });
    if (it.tool === 'tunnel') actions.push({ id: 'rotate', label: 'Girar 15°' });
    if (!brush && it.tool !== 'grass' && it.tool !== 'pillar' && it.tool !== 'light')
      actions.push({ id: 'rotate', label: 'Girar 15°' });
    // Monstros entram como pincel (colocados em sequência), mas também podem ser aumentados ou diminuídos.
    if (!brush || it.tool === 'creature') {
      actions.push({ id: 'grow', label: 'Aumentar' }, { id: 'shrink', label: 'Diminuir' });
    }
    if (['rock', 'mushroom', 'tree', 'steps'].includes(it.tool))
      actions.push({ id: 'sink', label: this.isSunk(it) ? 'Tirar do chão' : 'Enfiar no chão' });
    actions.push({ id: 'remove', label: 'Remover' });
    const title =
      it.tool === 'portal'
        ? `Portal → Camada ${it.kind ?? '?'}`
        : it.tool === 'pickup'
          ? (PICKUPS[it.kind ?? '']?.label ?? 'Coletável')
          : it.tool === 'creature'
            ? isCreatureKind(it.kind)
              ? CREATURE_LABELS[it.kind]
              : 'Monstro'
            : it.tool === 'prop'
              ? (PROPS[it.kind ?? '']?.label ?? 'Cenário')
              : toolLabel(it.tool);
    return { title, actions };
  }

  private isSunk(it: PlacedItem) {
    return (it.y ?? 0) < 0;
  }

  /** Altura aproximada do item (m), para saber o quanto enterrar. */
  private itemHeight(it: PlacedItem): number {
    switch (it.tool) {
      case 'rock':
        return it.height ?? 1.2;
      case 'mushroom':
        return 1.2 * (it.scale ?? 0.8);
      case 'tree':
        return 6 * (it.scale ?? 1);
      default:
        return it.scale ?? 1;
    }
  }

  /** Aplica a mudança ao item: refaz o visual, a colisão e manda remover + colocar de novo ao servidor. */
  private modify(it: PlacedItem, patch: Partial<PlacedItem>): boolean {
    const modelKey = it.tool === 'prop' ? (it.kind ?? '') : it.tool;
    if ((MODEL_TOOLS.includes(it.tool) || it.tool === 'prop') && !this.models.has(modelKey)) {
      this.onStatus('Carregando o modelo, tente de novo em instantes...');
      return false;
    }
    this.removeSceneItem(it.tool, it.x, it.z, it.y, it.kind);
    it.mesh?.dispose();
    this.send('remove', it.tool, it);
    Object.assign(it, patch);
    it.mesh = this.makeVisual(it.tool, it.x, it.z, false, it);
    this.syncLevel();
    this.send('add', it.tool, it);
    return true;
  }

  /** Guarda o item que acabou de entrar na lista no passo de desfazer atual. */
  private recordUndo(tool: EditorTool) {
    const last = this.items[this.items.length - 1];
    if (!last || last.tool !== tool) return;
    if (this.undoNewStep || !this.undoStack.length) {
      this.undoStack.push([]);
      if (this.undoStack.length > UNDO_LIMIT) this.undoStack.shift();
      this.undoNewStep = false;
    }
    this.undoStack[this.undoStack.length - 1].push(last);
  }

  /** Ctrl+Z: tira o que o último clique (ou a última passada) colocou, na tela e no banco. */
  undo(): void {
    let step = this.undoStack.pop();
    // Itens já removidos pelo menu do botão direito não contam.
    while (step && !(step = step.filter((i) => this.items.includes(i))).length) step = this.undoStack.pop();
    if (!step?.length) {
      this.onStatus('Nada para desfazer.');
      return;
    }
    const gone = new Set(step);
    for (const it of [...step].reverse()) {
      it.mesh?.dispose();
      this.removeSceneItem(it.tool, it.x, it.z, it.y, it.kind);
    }
    this.items = this.items.filter((i) => !gone.has(i));
    this.selected = null;
    this.ghostTool = null;
    this.syncLevel();
    // Um pedido por ferramenta (normalmente uma só), com a lista inteira: o servidor faz um backup só.
    const byTool = new Map<EditorTool, PlacedItem[]>();
    for (const it of step) byTool.set(it.tool, [...(byTool.get(it.tool) ?? []), it]);
    for (const [tool, list] of byTool) this.send('remove', tool, list[0], list);
    this.onStatus(`Desfeito (${step.length} ${step.length === 1 ? 'item' : 'itens'}). Total: ${this.items.length}`);
  }

  /** Executa uma ação do menu no item escolhido. Devolve o menu atualizado, ou null se o item foi removido. */
  act(action: ItemAction): ItemMenu | null {
    const it = this.selected;
    if (!it) return null;
    if (action === 'remove' && it.group) {
      // Obra de pedra: sai inteira, num pedido só (um backup).
      const all = this.items.filter((i) => i.group === it.group);
      for (const i of all) i.mesh?.dispose();
      this.items = this.items.filter((i) => i.group !== it.group);
      this.selected = null;
      this.syncLevel();
      this.send('remove', 'dig', all[0], all);
      this.onStatus(`Obra de pedra removida (${all.length} pinceladas).`);
      return null;
    }
    if (action === 'remove') {
      it.mesh?.dispose();
      this.removeSceneItem(it.tool, it.x, it.z, it.y, it.kind);
      this.items = this.items.filter((i) => i !== it);
      this.selected = null;
      this.syncLevel();
      this.send('remove', it.tool, it);
      this.onStatus(`Removido. Total: ${this.items.length}`);
      return null;
    }
    if (action === 'move' && it.tool === 'portal') {
      // Pega o portal: ele some daqui e a ferramenta Portal fica pronta, com o mesmo destino e giro, para o próximo clique.
      it.mesh?.dispose();
      this.removeSceneItem(it.tool, it.x, it.z, it.y, it.kind);
      this.items = this.items.filter((i) => i !== it);
      this.selected = null;
      this.syncLevel();
      this.send('remove', it.tool, it);
      this.portalTarget = Number(it.kind) || this.portalTarget;
      this.rotation = it.yaw ?? 0;
      this.setTool('portal');
      this.onStatus(
        `Portal → Camada ${this.portalTarget} solto: mire onde quer colocá-lo e clique (R gira, B muda o destino).`,
      );
      return null;
    }
    const patch: Partial<PlacedItem> = {};
    if (action === 'target' && it.tool === 'portal') {
      patch.kind = String(this.nextPortalTarget(Number(it.kind) || this.portalTarget));
    }
    const house = houseKind(it.tool);
    if (action === 'rotate' && house) {
      // Em quartos de volta exatos: a remoção no servidor compara o giro.
      const quarters = Math.round((it.yaw ?? 0) / (Math.PI / 2)) + (PIECE_SHAPES[house].snap === 'edge' ? 2 : 1);
      patch.yaw = ((quarters % 4) * Math.PI) / 2;
    } else if (action === 'rotate') {
      patch.yaw = ((it.yaw ?? 0) + ROTATE_STEP) % (Math.PI * 2);
    }
    if (action === 'grow' || action === 'shrink') {
      const k = action === 'grow' ? RESIZE_FACTOR : 1 / RESIZE_FACTOR;
      if (it.tool === 'rock') {
        patch.radius = (it.radius ?? 1) * k;
        patch.height = (it.height ?? 1.2) * k;
      } else if (it.tool === 'pillar') {
        patch.radius = (it.radius ?? 1.4) * k;
      } else {
        patch.scale = Math.min(8, Math.max(0.1, (it.scale ?? 1) * k));
      }
    }
    if (action === 'sink') {
      patch.y = this.isSunk(it) ? 0 : -0.35 * this.itemHeight(it);
    } else if (action !== 'rotate' && this.isSunk(it)) {
      // Mantém a mesma profundidade proporcional ao novo tamanho.
      const before = this.itemHeight(it);
      const after = this.itemHeight({ ...it, ...patch });
      patch.y = (it.y ?? 0) * (after / before);
    }
    this.modify(it, patch);
    return this.itemMenu();
  }

  /** Opções da ponte ou da escada de pedra (painel): refaz a prévia. */
  setStoneOptions(patch: Parameters<StoneTools['setOptions']>[0]) {
    this.stone.setOptions(patch);
    this.ghostTool = null; // o disco da mira muda de largura
  }

  /** Cancela a obra de pedra em andamento (a ferramenta continua escolhida). */
  cancelStone() {
    if (!this.stone.busy) return;
    const kind = this.tool === 'bridge' ? 'bridge' : 'stairs';
    this.stone.cancel();
    if (this.tool === 'bridge' || this.tool === 'stoneStairs') this.stone.open(kind);
    this.onStatus('Obra de pedra cancelada.');
  }

  /**
   * Grava a ponte ou a escada da prévia: as pinceladas entram no fim de `dug` com o mesmo `group`, num passo só de
   * desfazer e num pedido só ao servidor (um backup).
   */
  confirmStone() {
    const taken = this.stone.take();
    if (!taken) {
      this.onStatus('Nada para gravar: marque as pontas (ponte) ou arraste o caminho (escada) primeiro.');
      return;
    }
    const { kind, plan } = taken;
    const group = `${plan.prefix ?? (kind === 'bridge' ? 'ponte' : 'escada')}-${Date.now().toString(36)}`;
    const step: PlacedItem[] = [];
    for (const d of plan.dug) {
      const mesh = new TransformNode('dig-marker', this.scene);
      mesh.position.set(d.x, d.y ?? 0, d.z);
      const it: PlacedItem = { tool: 'dig', ...d, group, mesh };
      this.items.push(it);
      step.push(it);
    }
    this.undoStack.push(step);
    if (this.undoStack.length > UNDO_LIMIT) this.undoStack.shift();
    this.undoNewStep = true;
    this.syncLevel();
    this.send('add', 'dig', step[0], step);
    const name =
      kind === 'stairs'
        ? 'Escada de pedra gravada'
        : plan.prefix === 'ponte-corda'
          ? 'Ponte suspensa gravada'
          : plan.prefix === 'ponte-madeira'
            ? 'Ponte de madeira gravada'
            : 'Ponte de pedra gravada';
    this.onStatus(`${name} (${step.length} pinceladas). Ctrl+Z desfaz; clique direito nela remove.`);
  }

  /** Tudo é salvo na hora (cada colocação/remoção); "S" só lembra disso. */
  save(): void {
    this.onStatus('Tudo é salvo automaticamente.');
  }
}

function toolLabel(tool: EditorTool): string {
  switch (tool) {
    case 'rock':
      return 'Pedra';
    case 'pillar':
      return 'Coluna';
    case 'mushroom':
      return 'Cogumelo';
    case 'tree':
      return 'Árvore';
    case 'grass':
      return 'Grama';
    case 'path':
      return 'Caminho';
    case 'trail':
      return 'Trilha';
    case 'bridge':
      return 'Ponte';
    case 'stoneStairs':
      return 'Escada de pedra';
    case 'island':
      return 'Ilha flutuante';
    case 'steps':
      return 'Escada';
    case 'pickup':
      return 'Coletável';
    case 'creature':
      return 'Monstro';
    case 'portal':
      return 'Portal';
    case 'prop':
      return 'Cenário';
    case 'light':
      return 'Luz no teto';
    case 'raise':
      return 'Elevar terreno';
    case 'lower':
      return 'Rebaixar terreno';
    default:
      if (tool === 'tunnel') return 'Túnel';
      return PAINT_TOOLS[tool]?.label ?? SCULPT_TOOLS[tool]?.label ?? PIECE_TOOLS[tool]?.label ?? tool;
  }
}

/** Material liso (cor, brilho opcional e transparência) para as formas simples do editor. */
function solidMaterial(scene: Scene, name: string, diffuse: Color3, emissive: Color3, alpha: number): StandardMaterial {
  const m = new StandardMaterial(`editor-${name}-mat`, scene);
  m.diffuseColor = diffuse;
  m.emissiveColor = emissive;
  m.alpha = alpha;
  return m;
}

/** Marcador simples do item, centrado em (0,0) e com a base em y=0 (quem chama posiciona). */
function createGizmo(scene: Scene, tool: EditorTool): Mesh {
  let mesh: Mesh;
  let color: Color3;
  const key = `${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
  if (tool === 'rock') {
    mesh = MeshBuilder.CreateSphere(`editor-rock-${key}`, { diameter: 1.4 }, scene);
    mesh.position.set(0, 0.5, 0);
    color = new Color3(0.7, 0.7, 0.75);
  } else if (tool === 'pillar') {
    mesh = MeshBuilder.CreateCylinder(`editor-pillar-${key}`, { diameter: 2, height: 16 }, scene);
    mesh.position.set(0, 8, 0);
    color = new Color3(0.7, 0.6, 0.4);
  } else if (tool === 'tree') {
    mesh = MeshBuilder.CreateCylinder(
      `editor-tree-${key}`,
      { diameterTop: 1.6, diameterBottom: 1.6, height: 6 },
      scene,
    );
    mesh.position.set(0, 3, 0);
    color = new Color3(0.3, 0.7, 0.3);
  } else {
    mesh = MeshBuilder.CreateCylinder(`editor-mushroom-${key}`, { diameter: 1, height: 1.2 }, scene);
    mesh.position.set(0, 0.6, 0);
    color = new Color3(0.3, 0.9, 1);
  }
  const mat = new StandardMaterial(`editor-gizmo-mat-${key}`, scene);
  mat.diffuseColor = color;
  mat.alpha = 0.65;
  mesh.material = mat;
  return mesh;
}

/**
 * Chão aberto em (x,z) até a altura `maxY`: topo da faixa de rocha mais alta que fica abaixo de `maxY` e tem ar em
 * cima (pelo menos 0,5 m). Null se ali só há rocha (parede ou teto de caverna).
 */
function openFloor(level: LevelLayout, x: number, z: number, maxY: number): number | null {
  const spans = solidSpans(level, x, z);
  for (let i = spans.length - 1; i >= 0; i--) {
    const sp = spans[i];
    if (sp.hi > maxY) continue;
    const above = spans[i + 1];
    if (!above || above.lo - sp.hi >= 0.5) return sp.hi;
  }
  return null;
}
