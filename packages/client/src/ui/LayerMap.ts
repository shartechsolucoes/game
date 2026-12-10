import {
  GRID_CELL,
  MAX_WALK_SLOPE,
  MESHY_CATALOG,
  PIECE_SHAPES,
  TUNNEL_HALF_WIDTH,
  TUNNEL_LENGTH,
  cellCenter,
  cellKey,
  WATER_FELT,
  editShapes,
  getLiveWater,
  groundHeight,
  isBlockedGround,
  portalLabel,
  waterFlow,
  waterGrid,
  shapeBounds,
  type Heightmap,
  type LevelLayout,
  WORLD_VAULT,
  isWorldLayer,
} from '@ambar/shared';
import { ROAD_PREFIX, WHEAT_PREFIX } from '../game/Trails.ts';
import illustrated from './layer1-mapa.json' with { type: 'json' };

/** Pixels por metro da imagem pré-desenhada: um pouco mais que o radar usa, para continuar nítida ao girar. */
const PX_PER_METER = 4;
/** Lado máximo da imagem; mapas maiores perdem resolução em vez de pesar na memória. */
const MAX_SIDE = 2048;
/** Lado máximo (pixels) da imagem do relevo antes de ampliar: mapas maiores pulam células. */
const RASTER_MAX = 1100;
/** A água do mapa é a lâmina vista de cima, mais clara que o leito pintado no terreno. */
const MAP_WATER: Rgb = [0.2, 0.52, 0.76];

type Rgb = readonly [number, number, number];
/** Cores do chão por tipo de superfície do mapa de alturas (g grama, r rocha, b madeira, d terra, p trilha). */
const SURFACE_COLORS: Record<string, Rgb> = {
  g: [0.34, 0.58, 0.12],
  r: [0.6, 0.53, 0.42],
  b: [0.5, 0.32, 0.17],
  d: [0.56, 0.37, 0.2],
  p: [0.56, 0.54, 0.5],
};

/** Fundo do radar e do mapa: o que existe além do chão em cada camada (rocha, céu, poeira). */
const BACKGROUNDS: Record<number, { inner: string; outer: string }> = {
  1: { inner: 'rgba(46, 150, 175, 0.95)', outer: 'rgba(24, 100, 130, 0.95)' },
  // Subterra: rocha escura em volta dos salões (o minimapa próprio da caverna ainda falta).
  2: { inner: 'rgba(34, 30, 40, 0.95)', outer: 'rgba(18, 16, 22, 0.95)' },
};

export interface Landmark {
  x: number;
  z: number;
  label: string;
  color: string;
  /** Portal é desenhado como anel; o resto, como ponto cheio. */
  ring: boolean;
}

/** Desenho estático de uma camada, de cima, com o norte (+Z) para cima. */
export interface LayerMap {
  canvas: HTMLCanvasElement;
  minX: number;
  maxZ: number;
  widthM: number;
  heightM: number;
  /** Quanto (m no mapa, para o norte) o ponto (x, z) sobe no desenho inclinado; 0 no mapa visto de cima. */
  lift(x: number, z: number): number;
  background: { inner: string; outer: string };
}

/** Pontos para onde o jogador pode querer ir; o radar os mantém presos na borda quando estão longe. */
export function layerLandmarks(level: LevelLayout, layerId: number): Landmark[] {
  const marks: Landmark[] = level.portals.map((p) => ({
    x: p.x,
    z: p.z,
    label: portalLabel(p.targetLayer),
    color: 'rgba(190, 120, 255, 0.95)',
    ring: true,
  }));
  if (isWorldLayer(layerId))
    marks.push({ ...WORLD_VAULT, label: 'Cofre', color: 'rgba(255, 199, 90, 0.95)', ring: false });
  for (const room of level.rooms) {
    if (room.feature !== 'merchant') continue;
    marks.push({ x: room.x, z: room.z, label: 'Mercador', color: 'rgba(255, 199, 90, 0.95)', ring: false });
  }
  for (const g of digGroups(level)) {
    const label = g.count > 1 ? `Escavação (${g.count})` : 'Escavação';
    marks.push({ x: g.x, z: g.z, label, color: 'rgba(235, 140, 60, 0.95)', ring: true });
  }
  return marks;
}

/** Tudo de que o desenho depende. O editor troca estas referências ao mudar o mapa; comparar basta para refazer. */
export function layerMapInputs(level: LevelLayout): unknown[] {
  const hm = level.heightmap;
  return [
    illustration.ready,
    level.openCells.size,
    hm?.surface,
    hm?.data,
    level.terrain,
    level.rocks,
    level.pillars,
    level.trees,
    level.mushrooms,
    level.paths,
    level.pieces,
    level.tunnels,
    level.dug,
    level.dug?.length,
    level.trails,
    level.trails?.length,
    level.props,
    level.props?.length,
    liveWaterKey(level),
  ];
}

/** De quanto em quanto tempo (ms) o mapa redesenha a água simulada, que muda sozinha. */
const LIVE_WATER_REDRAW_MS = 2000;

/** Muda a cada LIVE_WATER_REDRAW_MS enquanto há água simulada deste nível (Camada 1); 0 sem ela. */
function liveWaterKey(level: LevelLayout): number {
  const live = getLiveWater();
  if (!live || live.grid.box !== level.heightmap?.water) return 0;
  return Math.floor(performance.now() / LIVE_WATER_REDRAW_MS);
}

/**
 * Mapa ilustrado da Camada 1 (scripts/pintar-mapa-camada1.ts): a ilha desenhada inclinada, com as montanhas em pé. É
 * pintado uma vez, fora do jogo; o que o editor muda depois aparece por cima (cortes, peças, pedras...).
 */
const illustration: { image: HTMLImageElement | null; ready: boolean } = { image: null, ready: false };

function illustratedGround(level: LevelLayout): Ground {
  if (!illustration.image) {
    illustration.image = new Image();
    illustration.image.onload = () => (illustration.ready = true);
    illustration.image.src = illustrated.src;
  }
  const { minX, maxZ, widthM, heightM, tilt, seaLevel } = illustrated;
  return {
    minX,
    maxZ,
    widthM,
    heightM,
    lift: (x, z) => Math.max(0, groundHeight(level, x, z) - seaLevel) * tilt,
    paint(ctx, density) {
      ctx.fillStyle = '#14579a'; // mar, enquanto a imagem carrega
      ctx.fillRect(0, 0, widthM * density, heightM * density);
      if (!illustration.ready || !illustration.image) return;
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(illustration.image, 0, 0, widthM * density, heightM * density);
    },
  };
}

/** Chão do mapa já pintado, com as referências de que ele depende. */
let groundCache: { key: unknown[]; canvas: HTMLCanvasElement; ground: Ground; density: number } | null = null;

export function renderLayerMap(level: LevelLayout, layerId: number): LayerMap {
  const background = BACKGROUNDS[layerId] ?? BACKGROUNDS[1];
  // O chão (relevo, água, sombra) é a parte cara: fica guardado e só é refeito quando o relevo muda. Pôr árvore,
  // pedra ou monstro só redesenha os itens por cima (antes refazia o mapa de alturas inteiro a cada item).
  const groundKey = [
    layerId,
    layerId === 1 ? illustration.ready : level.openCells.size,
    level.heightmap?.surface,
    level.heightmap?.data,
    JSON.stringify(level.terrain ?? []),
  ];
  if (!groundCache || groundKey.some((v, i) => v !== groundCache!.key[i])) {
    const g =
      layerId === 1
        ? illustratedGround(level)
        : level.heightmap
          ? terrainGround(level, level.heightmap)
          : caveGround(level);
    const d = Math.min(PX_PER_METER, MAX_SIDE / Math.max(g.widthM, g.heightM));
    const c = document.createElement('canvas');
    c.width = Math.ceil(g.widthM * d);
    c.height = Math.ceil(g.heightM * d);
    g.paint(c.getContext('2d') as CanvasRenderingContext2D, d);
    groundCache = { key: groundKey, canvas: c, ground: g, density: d };
  }
  const { ground, density } = groundCache;
  const { minX, maxZ, widthM, heightM, lift } = ground;
  const canvas = document.createElement('canvas');
  canvas.width = groundCache.canvas.width;
  canvas.height = groundCache.canvas.height;
  const ctx = canvas.getContext('2d') as CanvasRenderingContext2D;
  ctx.drawImage(groundCache.canvas, 0, 0);
  // Daqui em diante desenha em coordenadas de mundo: x para a direita, -z para baixo, em metros.
  ctx.scale(density, density);
  ctx.translate(-minX, maxZ);
  drawFeatures(ctx, level, lift);
  return { canvas, minX, maxZ, widthM, heightM, lift, background };
}

interface Ground {
  minX: number;
  maxZ: number;
  widthM: number;
  heightM: number;
  lift(x: number, z: number): number;
  paint(ctx: CanvasRenderingContext2D, density: number): void;
}

/** Camada sem ilustração (mapa de alturas): um pixel por célula, com a mesma cor do terreno, sombra do relevo e paredes escuras. */
function terrainGround(level: LevelLayout, hm: Heightmap): Ground {
  const { cols, rows, cell, minX, minZ, surface } = hm;
  const flow = waterGrid(level) === hm ? waterFlow(level) : undefined;
  const h = (i: number, j: number) => groundHeight(level, minX + i * cell, minZ + j * cell);
  const drawn = (i: number, j: number) => {
    if (!surface) return level.seaLevel === undefined || (hm.data[j * cols + i] ?? -1e9) / 100 > level.seaLevel;
    if (i < 0 || j < 0 || i >= cols - 1 || j >= rows - 1) return false;
    const k = j * cols + i;
    return surface[k] !== '.' && surface[k + 1] !== '.' && surface[k + cols] !== '.' && surface[k + cols + 1] !== '.';
  };

  // Recorta o vazio em volta das ilhas, para o mapa inteiro aproveitar a tela.
  let i0 = cols;
  let i1 = -1;
  let j0 = rows;
  let j1 = -1;
  for (let j = 0; j < rows - 1; j++) {
    for (let i = 0; i < cols - 1; i++) {
      if (!drawn(i, j)) continue;
      i0 = Math.min(i0, i);
      i1 = Math.max(i1, i);
      j0 = Math.min(j0, j);
      j1 = Math.max(j1, j);
    }
  }
  // Mapa grande (a Camada 1 tem ~7 milhões de pontos): um pixel a cada `S` células. A imagem final já sai com no
  // máximo MAX_SIDE px, e desenhar tudo travava a entrada no jogo por segundos.
  const S = Math.max(1, Math.ceil(Math.max(i1 - i0 + 1, j1 - j0 + 1) / RASTER_MAX));
  const w = Math.max(1, Math.floor((i1 - i0) / S) + 1);
  const hgt = Math.max(1, Math.floor((j1 - j0) / S) + 1);

  const raster = document.createElement('canvas');
  raster.width = w;
  raster.height = hgt;
  const rctx = raster.getContext('2d') as CanvasRenderingContext2D;
  const img = rctx.createImageData(w, hgt);
  for (let pj = 0; pj < hgt; pj++) {
    const j = j0 + pj * S;
    for (let pi = 0; pi < w; pi++) {
      const i = i0 + pi * S;
      if (!drawn(i, j)) continue;
      const here = h(i, j);
      // Inclinação pelos dois vizinhos: o relevo vem em degraus, e medir só um lado deixaria as encostas listradas.
      // Ponto vazio não tem altura de verdade, então conta como plano.
      const at = (a: number, b: number) => (surface?.[b * cols + a] === '.' ? here : h(a, b));
      const dx = (at(i + S, j) - at(i - S, j)) / (2 * S * cell);
      const dz = (at(i, j + S) - at(i, j - S)) / (2 * S * cell);
      const k = j * cols + i;
      let color: Rgb;
      const wet = flow && flow.kind[k] !== 0;
      if (wet) {
        color = MAP_WATER;
      } else {
        // Água pintada sem água (não formou lago) é terra no mapa também.
        const kindChar = surface?.[k]?.toLowerCase() ?? (level.seaLevel === undefined ? 'r' : 'g');
        color = SURFACE_COLORS[kindChar === 'w' ? 'd' : kindChar] ?? SURFACE_COLORS.r;
      }

      // Luz vinda do noroeste; quem não dá para escalar (ou é chão bloqueado) fica mais escuro.
      let light = 1 + Math.max(-0.4, Math.min(0.4, (dx - dz) * 0.35));
      const wall = Math.hypot(dx, dz) > MAX_WALK_SLOPE;
      if (wall) light *= 0.38;
      else if (isBlockedGround(level, minX + (i + 0.5) * cell, minZ + (j + 0.5) * cell)) light *= 0.5;
      if (surface && !(drawn(i - S, j) && drawn(i + S, j) && drawn(i, j - S) && drawn(i, j + S))) light *= 0.55;

      const p = ((hgt - 1 - pj) * w + pi) * 4; // a linha de cima da imagem é o maior z
      img.data[p] = Math.min(255, color[0] * light * 300);
      img.data[p + 1] = Math.min(255, color[1] * light * 300);
      img.data[p + 2] = Math.min(255, color[2] * light * 300);
      img.data[p + 3] = 255;
    }
  }
  rctx.putImageData(img, 0, 0);

  return {
    minX: minX + i0 * cell,
    maxZ: minZ + (j0 + hgt * S) * cell,
    widthM: w * S * cell,
    heightM: hgt * S * cell,
    lift: () => 0,
    paint(ctx, density) {
      ctx.imageSmoothingEnabled = false; // mantém as células retas, no estilo low poly do terreno
      ctx.drawImage(raster, 0, 0, w * S * cell * density, hgt * S * cell * density);
      ctx.imageSmoothingEnabled = true;
    },
  };
}

/** Grutas: blocos abertos da malha, com o contorno das paredes em destaque. */
function caveGround(level: LevelLayout): Ground {
  const cells: [number, number][] = [];
  let minCx = Infinity;
  let maxCx = -Infinity;
  let minCz = Infinity;
  let maxCz = -Infinity;
  for (const key of level.openCells) {
    const [cx, cz] = key.split(',').map(Number);
    cells.push([cx, cz]);
    minCx = Math.min(minCx, cx);
    maxCx = Math.max(maxCx, cx);
    minCz = Math.min(minCz, cz);
    maxCz = Math.max(maxCz, cz);
  }
  if (!cells.length) [minCx, maxCx, minCz, maxCz] = [-1, 1, -1, 1];
  // Um bloco de folga para o contorno não ficar colado na beira da imagem.
  const minX = (minCx - 1) * GRID_CELL;
  const maxZ = (maxCz + 2) * GRID_CELL;
  return {
    minX,
    maxZ,
    widthM: (maxCx - minCx + 3) * GRID_CELL,
    heightM: (maxCz - minCz + 3) * GRID_CELL,
    lift: () => 0,
    paint(ctx, density) {
      const size = GRID_CELL * density;
      const px = (cx: number) => (cx * GRID_CELL - minX) * density;
      const py = (cz: number) => (maxZ - (cz + 1) * GRID_CELL) * density;
      for (const [cx, cz] of cells) {
        const c = cellCenter(cx, cz);
        // Colinas um pouco mais claras, para o chão não virar um bloco só.
        const lift = Math.max(0, Math.min(1, groundHeight(level, c.x, c.z) / 1.4));
        ctx.fillStyle = `rgb(${44 + lift * 26}, ${60 + lift * 26}, ${70 + lift * 22})`;
        ctx.fillRect(px(cx), py(cz), size + 0.5, size + 0.5);
      }
      ctx.fillStyle = 'rgb(138, 170, 178)';
      const edge = Math.max(1, density * 0.4);
      for (const [cx, cz] of cells) {
        if (!level.openCells.has(cellKey(cx - 1, cz))) ctx.fillRect(px(cx), py(cz), edge, size);
        if (!level.openCells.has(cellKey(cx + 1, cz))) ctx.fillRect(px(cx) + size - edge, py(cz), edge, size);
        if (!level.openCells.has(cellKey(cx, cz + 1))) ctx.fillRect(px(cx), py(cz), size, edge);
        if (!level.openCells.has(cellKey(cx, cz - 1))) ctx.fillRect(px(cx), py(cz) + size - edge, size, edge);
      }
    },
  };
}

/** Objetos do cenário por cima do chão. O contexto já está em metros (ver renderLayerMap). */
function drawFeatures(ctx: CanvasRenderingContext2D, level: LevelLayout, lift: Ground['lift']) {
  const dot = (x: number, z: number, r: number) => {
    ctx.beginPath();
    ctx.arc(x, -z - lift(x, z), r, 0, Math.PI * 2);
    ctx.fill();
  };
  /** Retângulo em metros girado com a peça; o eixo y do canvas aponta para o -z local. */
  const box = (x: number, z: number, yaw: number, halfW: number, halfD: number, offsetZ = 0) => {
    ctx.save();
    ctx.translate(x, -z - lift(x, z));
    ctx.rotate(yaw);
    ctx.fillRect(-halfW, -offsetZ - halfD, halfW * 2, halfD * 2);
    ctx.restore();
  };

  drawDigs(ctx, level, dot);
  drawLiveWater(ctx, level);
  drawTrails(ctx, level);
  drawProps(ctx, level, dot);

  ctx.fillStyle = 'rgba(205, 180, 130, 0.75)';
  for (const p of level.paths ?? []) box(p.x, p.z, p.yaw, p.scale, p.scale);

  ctx.fillStyle = 'rgba(40, 28, 20, 0.85)';
  for (const t of level.tunnels ?? []) box(t.x, t.z, t.yaw, TUNNEL_HALF_WIDTH, TUNNEL_LENGTH / 2);

  ctx.fillStyle = 'rgba(190, 185, 175, 0.95)';
  for (const p of level.pieces ?? []) {
    const shape = PIECE_SHAPES[p.kind];
    if (shape) box(p.x, p.z, p.yaw, shape.halfW, shape.halfD, shape.offsetZ);
  }

  ctx.fillStyle = 'rgba(165, 165, 178, 0.8)';
  for (const r of level.rocks) dot(r.x, r.z, Math.max(0.6, r.radius));

  ctx.fillStyle = 'rgba(175, 145, 100, 0.95)';
  for (const p of level.pillars) dot(p.x, p.z, Math.max(0.8, p.radius));

  ctx.fillStyle = 'rgba(52, 110, 52, 0.95)';
  for (const t of level.trees ?? []) dot(t.x, t.z, Math.max(1.3, t.radius * 1.6));

  ctx.fillStyle = 'rgba(90, 235, 245, 0.95)';
  for (const m of level.mushrooms) dot(m.x, m.z, Math.max(0.6, m.scale));

  ctx.strokeStyle = 'rgba(255, 199, 90, 0.8)';
  ctx.lineWidth = 0.4;
  for (const room of level.rooms) {
    if (room.feature !== 'merchant') continue;
    ctx.beginPath();
    ctx.arc(room.x, -room.z - lift(room.x, room.z), room.radius, 0, Math.PI * 2);
    ctx.stroke();
  }
}

/**
 * Cortes e rocha criada no editor (Camada 1), na ordem das pinceladas: buraco aberto escuro, corte por baixo da
 * terra (caverna) mais claro e transparente, rocha criada cinza. Por cima do chão, então cavar não refaz o relevo.
 */
function drawDigs(
  ctx: CanvasRenderingContext2D,
  level: LevelLayout,
  dot: (x: number, z: number, r: number) => void,
): void {
  // Formato antigo: blocos de 1 m sem raio.
  ctx.fillStyle = 'rgba(38, 26, 18, 0.9)';
  for (const d of level.dug ?? []) if (!d.radius) ctx.fillRect(d.x, -(d.z + 1), 1, 1);
  for (const s of editShapes(level)) {
    // Elevar e Rebaixar (sem chão reto) e Aplainar/Alisar só mudam a altura do chão: ficam no relevo.
    if (s.op === 'flat' || s.cap === Infinity) continue;
    // Ponte de madeira (tábuas em caixa): cor de madeira, na largura do piso.
    if (s.box) {
      ctx.fillStyle = 'rgba(150, 98, 52, 0.95)';
      dot(s.x, s.z, Math.max(0.5, s.box.hw));
      continue;
    }
    // Rocha criada: no jogo o topo dela ganha o chão do bioma, então fica num tom de terra com grama.
    if (s.op === 'add') ctx.fillStyle = 'rgba(146, 156, 104, 0.95)';
    else {
      const open = shapeBounds(s).maxY >= groundHeight(level, s.x, s.z) - 0.2;
      ctx.fillStyle = open ? 'rgba(38, 26, 18, 0.9)' : 'rgba(70, 50, 36, 0.45)';
    }
    dot(s.x, s.z, Math.max(0.5, s.radius));
  }
}

/** Aba do visualizador e altura (m) de cada modelo de cenário, pela chave em PROPS (`g-<slug>`). */
const PROP_INFO = new Map(MESHY_CATALOG.map((m) => [`g-${m.slug}`, { aba: m.aba, altura: m.altura }]));
/** Cor e raio (fração da altura) de cada aba no mapa; a ordem é a de desenho (as copas por cima). */
const PROP_STYLE: [aba: string, color: string, radius: number][] = [
  ['build', 'rgba(150, 140, 128, 0.95)', 0.3],
  ['homes', 'rgba(176, 112, 78, 0.95)', 0.3],
  ['shops', 'rgba(142, 104, 178, 0.95)', 0.3],
  ['blocks', 'rgba(150, 140, 128, 0.95)', 0.3],
  ['terrain', 'rgba(140, 136, 128, 0.9)', 0.3],
  ['rocks', 'rgba(138, 136, 130, 0.9)', 0.3],
  ['plants', 'rgba(104, 166, 58, 0.9)', 0.32],
  ['trees', 'rgba(86, 150, 44, 0.92)', 0.32],
];

/** Modelos de cenário do editor (árvores, arbustos, pedras, construções) vistos de cima: um círculo cada. */
function drawProps(
  ctx: CanvasRenderingContext2D,
  level: LevelLayout,
  dot: (x: number, z: number, r: number) => void,
): void {
  const props = level.props ?? [];
  for (const [aba, color, radius] of PROP_STYLE) {
    for (const p of props) {
      const info = PROP_INFO.get(p.kind);
      if (info?.aba !== aba) continue;
      ctx.fillStyle = PROP_TINTS.find(([re]) => re.test(p.kind))?.[1] ?? color;
      dot(p.x, p.z, Math.max(0.5, info.altura * (p.scale || 1) * radius));
    }
  }
}

/** Modelos de copa colorida, pelo nome: no jogo eles se destacam do verde. */
const PROP_TINTS: [RegExp, string][] = [
  [/sakura|cerejeira/, 'rgba(226, 150, 190, 0.92)'],
  [/amethyst|ametista/, 'rgba(170, 110, 210, 0.92)'],
  [/autumn/, 'rgba(214, 120, 50, 0.92)'],
];

/** Pontos seguidos de uma trilha mais longe que isto (m) não se ligam (MAX_LINK em Trails.ts). */
const TRAIL_MAX_LINK = 8;

/** Trilhas de terra e estradas de pedra do editor, como faixas da largura delas. */
function drawTrails(ctx: CanvasRenderingContext2D, level: LevelLayout): void {
  const byKind = new Map<string, { x: number; z: number; radius: number }[]>();
  for (const p of level.trails ?? []) {
    const list = byKind.get(p.kind);
    if (list) list.push(p);
    else byKind.set(p.kind, [p]);
  }
  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  for (const [kind, pts] of byKind) {
    ctx.strokeStyle = kind.startsWith(ROAD_PREFIX)
      ? 'rgba(178, 172, 160, 0.95)'
      : kind.startsWith(WHEAT_PREFIX)
        ? 'rgba(222, 184, 74, 0.8)'
        : 'rgba(226, 196, 138, 0.95)';
    let start = 0;
    for (let i = 1; i <= pts.length; i++) {
      const end = i === pts.length || Math.hypot(pts[i].x - pts[i - 1].x, pts[i].z - pts[i - 1].z) > TRAIL_MAX_LINK;
      if (!end) continue;
      const line = pts.slice(start, i);
      start = i;
      if (line.length < 2) continue; // ponto solto não vira trilha no jogo (Trails.ts)
      ctx.lineWidth = Math.max(1.2, 2 * Math.max(...line.map((p) => p.radius)));
      ctx.beginPath();
      ctx.moveTo(line[0].x, -line[0].z);
      for (const p of line.slice(1)) ctx.lineTo(p.x, -p.z);
      ctx.stroke();
    }
  }
  ctx.restore();
}

/** Imagem da água simulada (um pixel por ponto da grade), refeita só quando a água muda. */
const liveWaterImage: { canvas: HTMLCanvasElement | null } = { canvas: null };

/**
 * Água simulada (rios e lagos das nascentes, Camada 1), a mesma que a física lê: mais clara no raso. O mar e os
 * vales cheios já estão na imagem do mapa.
 */
function drawLiveWater(ctx: CanvasRenderingContext2D, level: LevelLayout): void {
  const live = getLiveWater();
  if (!live || live.grid.box !== level.heightmap?.water) return;
  const { cols, rows, cell, minX, minZ, fixed } = live.grid;
  let c = liveWaterImage.canvas;
  if (!c || c.width !== cols || c.height !== rows) {
    c = document.createElement('canvas');
    c.width = cols;
    c.height = rows;
    liveWaterImage.canvas = c;
  }
  const wctx = c.getContext('2d') as CanvasRenderingContext2D;
  const img = wctx.createImageData(cols, rows);
  let any = false;
  for (let j = 0; j < rows; j++)
    for (let i = 0; i < cols; i++) {
      const k = j * cols + i;
      const d = live.depth[k];
      if (!(d >= WATER_FELT) || !Number.isNaN(fixed[k])) continue;
      const t = Math.min(1, d / 1.5);
      const p = ((rows - 1 - j) * cols + i) * 4; // a linha de cima da imagem é o maior z
      img.data[p] = 92 - 50 * t;
      img.data[p + 1] = 196 - 60 * t;
      img.data[p + 2] = 207 - 10 * t;
      img.data[p + 3] = 235;
      any = true;
    }
  if (!any) return;
  wctx.putImageData(img, 0, 0);
  ctx.save();
  ctx.imageSmoothingEnabled = true;
  ctx.drawImage(c, minX - cell / 2, -(minZ + (rows - 0.5) * cell), cols * cell, rows * cell);
  ctx.restore();
}

/** Cortes a até esta distância (m) um do outro viram um marco só no mapa. */
const DIG_GROUP_DISTANCE = 20;
/** Máximo de marcos de escavação (os grupos com mais cortes): muitos encheriam a borda do radar. */
const MAX_DIG_MARKS = 12;

/** Grupos de cortes (centro e quantidade), para marcar onde se cavou. Rocha criada e relevo não são escavação. */
function digGroups(level: LevelLayout): { x: number; z: number; count: number }[] {
  const groups: { sx: number; sz: number; count: number }[] = [];
  const points: { x: number; z: number }[] = [];
  for (const d of level.dug ?? []) {
    if (d.kind) continue; // só o corte (sem kind): Criar, Elevar, Rebaixar, Aplainar e Alisar não são escavação
    points.push(d.radius ? { x: d.x, z: d.z } : { x: d.x + 0.5, z: d.z + 0.5 });
  }
  for (const p of points) {
    const near = groups.find((g) => Math.hypot(g.sx / g.count - p.x, g.sz / g.count - p.z) < DIG_GROUP_DISTANCE);
    if (near) {
      near.sx += p.x;
      near.sz += p.z;
      near.count++;
    } else groups.push({ sx: p.x, sz: p.z, count: 1 });
  }
  return groups
    .sort((a, b) => b.count - a.count)
    .slice(0, MAX_DIG_MARKS)
    .map((g) => ({ x: g.sx / g.count, z: g.sz / g.count, count: g.count }));
}
