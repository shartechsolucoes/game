import { installThumbFallback } from './Thumbs.ts';
import type { EditorTool, ItemAction, ItemMenu } from '../game/Editor.ts';
import {
  CREATURE_LABELS,
  HOUSE_PIECES,
  HOUSE_PIECE_LABELS,
  MESHY_CATALOG,
  MESHY_CREATURE_MENU,
  DEFENSE_KINDS,
  DEFENSES,
  type DefenseKind,
  PROPS,
  TRAIL_ROAD_SLOPE,
  TRAIL_ROAD_SLOPE_MAX,
  TRAIL_ROAD_SLOPE_MIN,
  isCreatureKind,
  type HousePiece,
} from '@ambar/shared';
import { iconUrl } from './TreePicker.ts';

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

type Category =
  | 'paint'
  | 'terrain'
  | 'trees'
  | 'plants'
  | 'rocks'
  | 'crystals'
  | 'homes'
  | 'shops'
  | 'build'
  | 'house'
  | 'blocks'
  | 'creatures'
  | 'defenses'
  | 'objects'
  | 'collectibles'
  | 'portals';

/** Ícones (SVG 64x64) das abas e das teclas: o painel do editor é só visual; o nome aparece ao passar o mouse. */
const CATEGORY_ICONS: Record<Category, string> = {
  defenses: `<path d="M32 6 L54 14 V32 Q54 50 32 58 Q10 50 10 32 V14 Z" fill="#5b8bd0" stroke="#1c1a16" stroke-width="2" stroke-linejoin="round"/><path d="M32 6 V58 M10 30 H54" stroke="#e0a43a" stroke-width="4"/>`,
  terrain: `<path d="M4 52 L22 22 L32 36 L42 18 L60 52 Z" fill="#8f8c88" stroke="#1c1a16" stroke-width="2" stroke-linejoin="round"/><path d="M22 22 L27 30 L18 30 Z M42 18 L48 28 L37 28 Z" fill="#f2f0ec"/>`,
  paint: `<path d="M40 8 L56 24 L30 50 L14 34 Z" fill="#c9a36a" stroke="#1c1a16" stroke-width="2" stroke-linejoin="round"/><path d="M14 34 L30 50 Q22 60 8 58 Q6 44 14 34 Z" fill="#4fa83a" stroke="#1c1a16" stroke-width="2" stroke-linejoin="round"/>`,
  portals: `<path d="M18 8 H46 Q52 8 52 16 V56 H12 V16 Q12 8 18 8 Z" fill="#5b8bd0" stroke="#1c1a16" stroke-width="2" stroke-linejoin="round"/><ellipse cx="32" cy="34" rx="12" ry="16" fill="#9fd8ff"/>`,
  collectibles: `<path d="M32 6 L48 28 L32 50 L16 28 Z" fill="#e0a43a" stroke="#6a3a10" stroke-width="2" stroke-linejoin="round"/><path d="M16 28 H48" stroke="#6a3a10" stroke-width="1.5" opacity=".6"/>`,
  trees: `<path d="M28 58 V34 H36 V58 Z" fill="#6a4a2a" stroke="#1c1a16" stroke-width="2"/><circle cx="32" cy="26" r="20" fill="#3f9a48" stroke="#1c1a16" stroke-width="2"/>`,
  plants: `<path d="M32 58 V30" stroke="#6a4a2a" stroke-width="4"/><path d="M32 34 Q8 30 12 8 Q34 8 32 34 Z" fill="#5cbf3a" stroke="#1c1a16" stroke-width="2" stroke-linejoin="round"/><path d="M32 40 Q56 38 54 16 Q34 18 32 40 Z" fill="#7ad04a" stroke="#1c1a16" stroke-width="2" stroke-linejoin="round"/>`,
  crystals: `<path d="M32 6 L44 26 L32 58 L20 26 Z" fill="#7fd6c4" stroke="#1c1a16" stroke-width="2" stroke-linejoin="round"/><path d="M32 6 L32 58 M20 26 H44" stroke="#2f8f7c" stroke-width="2"/><path d="M12 40 L18 24 L24 40 Z" fill="#e0a43a" stroke="#1c1a16" stroke-width="2" stroke-linejoin="round"/>`,
  rocks: `<path d="M6 54 L14 30 L30 20 L46 28 L58 54 Z" fill="#a89a84" stroke="#1c1a16" stroke-width="2" stroke-linejoin="round"/><path d="M30 20 L34 40 L58 54 M14 30 L34 40 L22 54" stroke="#1c1a16" stroke-width="2" fill="none"/>`,
  blocks: `<path d="M6 30 H58 V54 H6 Z" fill="#b5523a" stroke="#1c1a16" stroke-width="2" stroke-linejoin="round"/><path d="M6 42 H58 M22 30 V42 M42 30 V42 M14 42 V54 M32 42 V54 M50 42 V54" stroke="#1c1a16" stroke-width="2"/><path d="M14 14 H50 V30 H14 Z" fill="#c8643f" stroke="#1c1a16" stroke-width="2" stroke-linejoin="round"/><path d="M32 14 V30" stroke="#1c1a16" stroke-width="2"/>`,
  build: `<path d="M8 56 V30 L32 10 L56 30 V56 Z" fill="#c9a26a" stroke="#1c1a16" stroke-width="2" stroke-linejoin="round"/><path d="M4 32 L32 8 L60 32" stroke="#b5523a" stroke-width="6" fill="none" stroke-linecap="round" stroke-linejoin="round"/><path d="M26 56 V40 H38 V56 Z" fill="#5a3a20" stroke="#1c1a16" stroke-width="2"/>`,
  house: `<path d="M10 58 V30 H54 V58 Z" fill="#c08a52" stroke="#1c1a16" stroke-width="2" stroke-linejoin="round"/><path d="M10 37 H54 M10 44 H54 M10 51 H54" stroke="#6a4428" stroke-width="2"/><path d="M4 32 L32 8 L60 32 Z" fill="#c4553a" stroke="#1c1a16" stroke-width="2" stroke-linejoin="round"/><path d="M26 58 V42 H38 V58 Z" fill="#3a2414" stroke="#1c1a16" stroke-width="2"/>`,
  homes: `<path d="M42 10 H50 V24 H42 Z" fill="#8f8c88" stroke="#1c1a16" stroke-width="2" stroke-linejoin="round"/><path d="M10 58 V30 H54 V58 Z" fill="#efe3c8" stroke="#1c1a16" stroke-width="2" stroke-linejoin="round"/><path d="M4 32 L32 8 L60 32 Z" fill="#c4553a" stroke="#1c1a16" stroke-width="2" stroke-linejoin="round"/><path d="M16 58 V42 H28 V58 Z" fill="#6a4428" stroke="#1c1a16" stroke-width="2" stroke-linejoin="round"/><path d="M35 40 H48 V50 H35 Z" fill="#8cc4d4" stroke="#1c1a16" stroke-width="2" stroke-linejoin="round"/>`,
  shops: `<path d="M10 28 H54 V58 H10 Z" fill="#c9a26a" stroke="#1c1a16" stroke-width="2" stroke-linejoin="round"/><path d="M16 36 H48 V46 H16 Z" fill="#4a3220" stroke="#1c1a16" stroke-width="2" stroke-linejoin="round"/><path d="M6 12 H58 V26 H6 Z" fill="#efe3c8" stroke="#1c1a16" stroke-width="2" stroke-linejoin="round"/><path d="M6 12 H17 V26 H6 Z M27 12 H37 V26 H27 Z M47 12 H58 V26 H47 Z" fill="#7a4fb0"/><circle cx="24" cy="42" r="4" fill="#e0a43a"/><circle cx="33" cy="42" r="4" fill="#5cbf3a"/><circle cx="42" cy="42" r="4" fill="#c4553a"/>`,
  objects: `<path d="M32 6 L56 18 V44 L32 58 L8 44 V18 Z" fill="#e0a43a" stroke="#1c1a16" stroke-width="2" stroke-linejoin="round"/><path d="M8 18 L32 30 L56 18 M32 30 V58" stroke="#1c1a16" stroke-width="2" fill="none"/>`,
  creatures: `<path d="M10 50 Q8 26 32 18 Q56 26 54 50 Z" fill="#6a5a4a" stroke="#1c1a16" stroke-width="2" stroke-linejoin="round"/><path d="M22 18 L18 6 L28 15 M42 18 L46 6 L36 15" fill="#e0a43a" stroke="#1c1a16" stroke-width="2" stroke-linejoin="round"/><circle cx="25" cy="34" r="4" fill="#ffd36a"/><circle cx="39" cy="34" r="4" fill="#ffd36a"/>`,
};

const KEY_ICONS = {
  place: `<path d="M22 8 H42 Q50 8 50 18 V40 Q50 56 32 56 Q14 56 14 40 V18 Q14 8 22 8 Z" fill="#e8e4dc" stroke="#1c1a16" stroke-width="2" stroke-linejoin="round"/><path d="M14 26 H50 M32 8 V26" stroke="#1c1a16" stroke-width="2"/><path d="M15 25 V18 Q15 9 22 9 H31 V25 Z" fill="#e0a43a"/>`,
  edit: `<path d="M22 8 H42 Q50 8 50 18 V40 Q50 56 32 56 Q14 56 14 40 V18 Q14 8 22 8 Z" fill="#e8e4dc" stroke="#1c1a16" stroke-width="2" stroke-linejoin="round"/><path d="M14 26 H50 M32 8 V26" stroke="#1c1a16" stroke-width="2"/><path d="M49 25 V18 Q49 9 42 9 H33 V25 Z" fill="#e0a43a"/>`,
  menu: `<path d="M10 10 H28 V28 H10 Z M36 10 H54 V28 H36 Z M10 36 H28 V54 H10 Z M36 36 H54 V54 H36 Z" fill="#c9b27a" stroke="#1c1a16" stroke-width="2" stroke-linejoin="round"/>`,
  save: `<path d="M10 8 H46 L56 18 V56 H10 Z" fill="#5b8bd0" stroke="#1c1a16" stroke-width="2" stroke-linejoin="round"/><path d="M18 8 H42 V22 H18 Z" fill="#e8e4dc" stroke="#1c1a16" stroke-width="2" stroke-linejoin="round"/><path d="M18 36 H46 V56 H18 Z" fill="#e8e4dc" stroke="#1c1a16" stroke-width="2" stroke-linejoin="round"/>`,
  exit: `<path d="M10 6 H38 V58 H10 Z" fill="#8a5a32" stroke="#1c1a16" stroke-width="2" stroke-linejoin="round"/><path d="M38 32 H58 M50 24 L58 32 L50 40" stroke="#e0a43a" stroke-width="5" fill="none" stroke-linecap="round" stroke-linejoin="round"/><circle cx="30" cy="34" r="3" fill="#e0a43a"/>`,
  size: `<path d="M8 32 H56 M14 24 L6 32 L14 40 M50 24 L58 32 L50 40" stroke="#e8e4dc" stroke-width="5" fill="none" stroke-linecap="round" stroke-linejoin="round"/>`,
  stack: `<path d="M32 8 L56 20 L32 32 L8 20 Z" fill="#c9b27a" stroke="#1c1a16" stroke-width="2" stroke-linejoin="round"/><path d="M8 32 L32 44 L56 32 M8 44 L32 56 L56 44" stroke="#c9b27a" stroke-width="4" fill="none" stroke-linejoin="round"/>`,
  highlight: `<circle cx="32" cy="32" r="11" fill="#f2c94c" stroke="#1c1a16" stroke-width="2" stroke-linejoin="round"/><path d="M32 4 V14 M32 50 V60 M4 32 H14 M50 32 H60 M12 12 L19 19 M45 45 L52 52 M52 12 L45 19 M19 45 L12 52" stroke="#f2c94c" stroke-width="4" stroke-linecap="round"/>`,
  rotate: `<path d="M50 32 A18 18 0 1 1 40 16" stroke="#e8e4dc" stroke-width="5" fill="none" stroke-linecap="round"/><path d="M34 6 L46 16 L32 24 Z" fill="#e8e4dc"/>`,
  gem: `<path d="M20 10 H44 L56 24 L32 56 L8 24 Z" fill="#e0a43a" stroke="#1c1a16" stroke-width="2" stroke-linejoin="round"/><path d="M8 24 H56 M20 10 L26 24 L32 56 L38 24 L44 10" stroke="#1c1a16" stroke-width="2" fill="none"/>`,
  build: `<path d="M30 30 L52 52" stroke="#8a5a32" stroke-width="7" stroke-linecap="round"/><path d="M14 12 L36 12 L40 20 L28 32 L20 24 L10 22 Z" fill="#8f8c88" stroke="#1c1a16" stroke-width="2" stroke-linejoin="round"/>`,
};

/** Atalho mostrado como tecla + desenho do que ela faz. */
function keyHint(keys: string[], icon: keyof typeof KEY_ICONS, title: string): HTMLElement {
  const el = document.createElement('span');
  el.className = 'key-hint';
  el.title = title;
  el.innerHTML = `${keys.map((k) => `<kbd>${k}</kbd>`).join('')}<svg viewBox="0 0 64 64" aria-hidden="true">${KEY_ICONS[icon]}</svg>`;
  return el;
}

/** Teclas que valem para cada tipo de item (menu lateral). */
function sideKeysFor(category: Category): HTMLElement[] {
  const size = () => keyHint(['Z', 'X'], 'size', 'Tamanho: roda do mouse ou Z / X');
  const rotate = () => keyHint(['R'], 'rotate', 'Girar (Shift: ao contrário)');
  switch (category) {
    case 'terrain':
    case 'paint':
      return [size()];
    case 'build':
    case 'homes':
    case 'shops':
    case 'house':
      return [rotate(), keyHint(['C'], 'stack', 'Empilhar')];
    default:
      return [size(), rotate(), keyHint(['H'], 'highlight', 'Destaque do item')];
  }
}

const CATEGORIES: { id: Category; label: string }[] = [
  { id: 'terrain', label: 'Terreno' },
  { id: 'paint', label: 'Pintar' },
  { id: 'trees', label: 'Árvores' },
  { id: 'plants', label: 'Plantas' },
  { id: 'rocks', label: 'Rochas' },
  { id: 'creatures', label: 'Monstros' },
  { id: 'defenses', label: 'Defesas (compradas no mercador)' },
  { id: 'homes', label: 'Casas' },
  { id: 'shops', label: 'Comércios' },
  { id: 'build', label: 'Construções' },
  { id: 'house', label: 'Casa (tábuas, paredes, telhado)' },
];

/** Desenhos (SVG 64x64) das peças do kit de casa. */
const WOOD = '#c08a52';
const DARK = '#6a4428';
const LINE = 'stroke="#1c1a16" stroke-width="2" stroke-linejoin="round"';
const HOUSE_ICONS: Record<HousePiece, string> = {
  houseFoundation: `<path d="M32 30 L58 18 V40 L32 54 Z" fill="#8f8a80" ${LINE}/><path d="M32 30 L6 18 V40 L32 54 Z" fill="#a8a296" ${LINE}/><path d="M32 6 L58 18 L32 30 L6 18 Z" fill="#cfc8b6" ${LINE}/><path d="M6 29 L32 42 L58 29 M19 24 V43 M45 24 V43" stroke="#5e5a52" stroke-width="2" fill="none"/>`,
  houseFloor: `<path d="M32 40 L58 28 V34 L32 47 Z" fill="${DARK}" ${LINE}/><path d="M32 40 L6 28 V34 L32 47 Z" fill="#8a5e36" ${LINE}/><path d="M32 16 L58 28 L32 40 L6 28 Z" fill="${WOOD}" ${LINE}/><path d="M12 25 L38 37 M19 22 L45 34 M26 19 L52 31" stroke="${DARK}" stroke-width="2"/>`,
  houseWall: `<path d="M8 10 H56 V56 H8 Z" fill="${WOOD}" ${LINE}/><path d="M8 19 H56 M8 28 H56 M8 37 H56 M8 46 H56" stroke="${DARK}" stroke-width="2"/><path d="M8 10 H14 V56 H8 Z M50 10 H56 V56 H50 Z" fill="${DARK}"/>`,
  houseDoor: `<path d="M8 10 H56 V56 H8 Z" fill="${WOOD}" ${LINE}/><path d="M8 19 H56 M8 28 H56 M8 37 H56 M8 46 H56" stroke="${DARK}" stroke-width="2"/><path d="M22 56 V22 H42 V56 Z" fill="#2a1a10" stroke="${DARK}" stroke-width="4"/>`,
  houseWindow: `<path d="M8 10 H56 V56 H8 Z" fill="${WOOD}" ${LINE}/><path d="M8 19 H56 M8 28 H56 M8 37 H56 M8 46 H56" stroke="${DARK}" stroke-width="2"/><path d="M23 20 H41 V38 H23 Z" fill="#8cc4d4" stroke="${DARK}" stroke-width="3"/><path d="M32 20 V38 M23 29 H41" stroke="${DARK}" stroke-width="2"/><path d="M13 20 H22 V38 H13 Z M42 20 H51 V38 H42 Z" fill="#4c8f7a" stroke="#1c1a16" stroke-width="1.5"/>`,
  houseColumn: `<path d="M24 52 V14 H40 V52 Z" fill="${WOOD}" ${LINE}/><path d="M18 52 H46 V58 H18 Z M18 8 H46 V14 H18 Z" fill="${DARK}" ${LINE}/><path d="M30 18 V48" stroke="${DARK}" stroke-width="2"/>`,
  houseBeam: `<path d="M8 26 H56 V38 H8 Z" fill="${DARK}" ${LINE}/><path d="M12 38 V58 M52 38 V58" stroke="#8a5e36" stroke-width="6"/><path d="M14 31 H50" stroke="#3a2414" stroke-width="2"/>`,
  houseRailing: `<path d="M6 22 H58 V28 H6 Z M6 46 H58 V50 H6 Z" fill="${WOOD}" ${LINE}/><path d="M9 20 V56 M32 20 V56 M55 20 V56" stroke="${DARK}" stroke-width="5"/><path d="M17 28 V46 M24 28 V46 M40 28 V46 M47 28 V46" stroke="${DARK}" stroke-width="3"/>`,
  houseStairs: `<path d="M6 56 H58 V8 H48 V16 H38 V24 H30 V32 H22 V40 H14 V48 H6 Z" fill="${WOOD}" ${LINE}/><path d="M6 56 L58 8" stroke="${DARK}" stroke-width="4"/>`,
  houseRoof: `<path d="M4 50 L40 12 H60 L24 50 Z" fill="#c4553a" ${LINE}/><path d="M13 40 H33 M22 31 H42 M31 22 H51" stroke="#8a2e1e" stroke-width="2"/><path d="M4 50 H24 V56 H4 Z" fill="${DARK}" ${LINE}/>`,
  houseGable: `<path d="M6 54 H58 V14 Z" fill="${WOOD}" ${LINE}/><path d="M18 46 H58 M30 38 H58 M42 30 H58 M50 22 H58" stroke="${DARK}" stroke-width="2"/><path d="M2 58 L60 10" stroke="#c4553a" stroke-width="5" stroke-linecap="round"/>`,
};

/** Botões do kit de casa, na ordem de HOUSE_PIECES. */
function houseItems(): MenuItem[] {
  return HOUSE_PIECES.map((kind) => ({
    tool: kind,
    label: HOUSE_PIECE_LABELS[kind],
    key: '',
    category: 'house' as const,
    icon: HOUSE_ICONS[kind],
  }));
}

/** Ícone da ferramenta: a miniatura do modelo, se houver, ou o desenho SVG. */
installThumbFallback();

function toolArt(item: { icon: string; image?: string }): string {
  return item.image
    ? `<img src="${item.image}" alt="" draggable="false" />`
    : `<svg viewBox="0 0 64 64" aria-hidden="true">${item.icon}</svg>`;
}

interface MenuItem {
  /** Identificador do botão (a ferramenta, ou ferramenta:tipo para cada modelo do Meshy). */
  id?: string;
  tool: EditorTool;
  /** Tipo já escolhido (árvore ou objeto de cenário): o botão coloca esse modelo direto, sem seletor. */
  kind?: string;
  label: string;
  key: string;
  icon: string; // SVG 64x64
  /** Miniatura do modelo do Meshy (public/assets/icons): usada no lugar do desenho quando existe. */
  image?: string;
  category: Category;
  /** Pincel de superfície: só em mapas com tipos de chão. */
  paint?: boolean;
}

function meshyItems(): MenuItem[] {
  // Modelos marcados no visualizador e preparados (scripts/preparar-meshy.mjs).
  return MESHY_CATALOG.filter((m) => PROPS[`g-${m.slug}`]).map((m) => ({
    id: `prop:g-${m.slug}`,
    tool: 'prop' as const,
    kind: `g-${m.slug}`,
    label: m.label,
    key: '',
    icon: '',
    image: iconUrl('prop', `g-${m.slug}`),
    category: m.aba as Category,
  }));
}

/** Monstros da aba Monstros: só os marcados no visualizador (MESHY_CREATURE_MENU, gerado pelo preparar-meshy). */
function creatureItems(): MenuItem[] {
  return MESHY_CREATURE_MENU.filter(isCreatureKind).map((kind) => ({
    id: `creature:${kind}`,
    tool: 'creature' as const,
    kind,
    label: CREATURE_LABELS[kind],
    key: '',
    icon: '',
    image: `/assets/icons/creature-${kind}.png`,
    category: 'creatures' as const,
  }));
}

const DEFENSE_ICONS: Record<DefenseKind, string> = {
  guarda: `<circle cx="32" cy="16" r="9" fill="#8f8a80" ${LINE}/><path d="M14 56 Q14 28 32 28 Q50 28 50 56 Z" fill="#6f6a62" ${LINE}/><path d="M32 34 L42 38 V46 Q42 53 32 56 Q22 53 22 46 V38 Z" fill="#e0a43a" ${LINE}/>`,
  torre: `<path d="M20 58 L23 24 H41 L44 58 Z" fill="#a8a296" ${LINE}/><path d="M16 24 V10 H23 V15 H29 V10 H35 V15 H41 V10 H48 V24 Z" fill="#8f8a80" ${LINE}/><path d="M29 34 H35 V44 H29 Z" fill="#7fe3ff" ${LINE}/>`,
};
/** Guardas e torres: só aparecem nos mundos dos jogadores. */
function defenseItems(): MenuItem[] {
  return DEFENSE_KINDS.map((kind) => ({
    id: `creature:${kind}`,
    tool: 'creature' as const,
    kind,
    label: CREATURE_LABELS[kind],
    key: '',
    icon: DEFENSE_ICONS[kind],
    category: 'defenses' as const,
  }));
}

const ITEMS_REMOVIDOS = new Set<string>(['blocks', 'portals', 'collectibles']);
const ITEMS_TODOS: MenuItem[] = [
  {
    tool: 'pillar',
    category: 'blocks',
    image: '/assets/icons/piece-coluna.png',
    label: 'Coluna',
    key: '2',
    icon: `<defs><linearGradient id="g-pil" x1="0" x2="1"><stop offset="0" stop-color="#6b5a40"/><stop offset=".45" stop-color="#b79d70"/><stop offset="1" stop-color="#4a3c28"/></linearGradient></defs>
      <ellipse cx="32" cy="57" rx="18" ry="4" fill="#000" opacity=".35"/>
      <path d="M18 54 Q22 40 22 12 H42 Q42 40 46 54 Z" fill="url(#g-pil)" stroke="#2d2418" stroke-width="2" stroke-linejoin="round"/>
      <path d="M12 12 Q32 4 52 12 L42 16 H22 Z" fill="#8a7550" stroke="#2d2418" stroke-width="2" stroke-linejoin="round"/>`,
  },
  {
    tool: 'grass',
    category: 'plants',
    label: 'Grama',
    key: '5',
    icon: `<ellipse cx="32" cy="58" rx="18" ry="3.5" fill="#000" opacity=".35"/>
      <path d="M12 58 Q14 36 20 22 Q22 40 26 58 Z" fill="#4c9a3a" stroke="#1d4a1c" stroke-width="2" stroke-linejoin="round"/>
      <path d="M26 58 Q28 28 32 10 Q38 30 38 58 Z" fill="#66b84c" stroke="#1d4a1c" stroke-width="2" stroke-linejoin="round"/>
      <path d="M38 58 Q42 38 50 24 Q50 42 54 58 Z" fill="#4c9a3a" stroke="#1d4a1c" stroke-width="2" stroke-linejoin="round"/>`,
  },
  {
    tool: 'raise',
    category: 'terrain',
    label: 'Elevar',
    key: '8',
    icon: `<ellipse cx="32" cy="54" rx="26" ry="5" fill="#000" opacity=".3"/>
      <path d="M4 52 Q20 50 28 30 Q32 18 36 30 Q44 50 60 52 Z" fill="#6aa856" stroke="#264a1c" stroke-width="2" stroke-linejoin="round"/>
      <path d="M32 6 L24 16 H29 V26 H35 V16 H40 Z" fill="#e9fff0" stroke="#1d4a2c" stroke-width="1.5" stroke-linejoin="round"/>`,
  },
  {
    tool: 'lower',
    category: 'terrain',
    label: 'Rebaixar',
    key: '9',
    icon: `<ellipse cx="32" cy="54" rx="26" ry="5" fill="#000" opacity=".3"/>
      <path d="M4 36 Q20 36 28 46 Q32 52 36 46 Q44 36 60 36 L60 52 H4 Z" fill="#8a6a44" stroke="#3a2a18" stroke-width="2" stroke-linejoin="round"/>
      <path d="M32 6 L24 16 H29 V26 H35 V16 H40 Z" transform="rotate(180 32 16)" fill="#ffeacc" stroke="#6a3a10" stroke-width="1.5" stroke-linejoin="round"/>`,
  },
  {
    tool: 'pieceBlock',
    label: 'Bloco',
    key: '',
    category: 'build',
    image: '/assets/icons/piece-bloco.png',
    icon: `<path d="M32 30 L56 20 V42 L32 54 Z" fill="#5e5c5a" stroke="#1c1a16" stroke-width="2" stroke-linejoin="round"/><path d="M32 30 L8 20 V42 L32 54 Z" fill="#7a7876" stroke="#1c1a16" stroke-width="2" stroke-linejoin="round"/><path d="M32 8 L56 20 L32 30 L8 20 Z" fill="#a09e9b" stroke="#1c1a16" stroke-width="2" stroke-linejoin="round"/>`,
  },
  {
    tool: 'pieceSlab',
    label: 'Piso',
    key: '',
    category: 'build',
    icon: `<path d="M32 38 L58 26 V33 L32 46 Z" fill="#6a5636" stroke="#1c1a16" stroke-width="2" stroke-linejoin="round"/><path d="M32 38 L6 26 V33 L32 46 Z" fill="#84703f" stroke="#1c1a16" stroke-width="2" stroke-linejoin="round"/><path d="M32 14 L58 26 L32 38 L6 26 Z" fill="#bfa069" stroke="#1c1a16" stroke-width="2" stroke-linejoin="round"/>`,
  },
  {
    tool: 'pieceStairs',
    label: 'Escada',
    key: '0',
    category: 'build',
    icon: `<path d="M8 54 H56 V12 H44 V22 H32 V32 H20 V43 H8 Z" fill="#8f8c88" stroke="#1c1a16" stroke-width="2" stroke-linejoin="round"/><path d="M20 43 H56 M32 32 H56 M44 22 H56" stroke="#4a4845" stroke-width="2"/>`,
  },
  {
    tool: 'pieceWall',
    label: 'Muro',
    key: '',
    category: 'build',
    icon: `<path d="M10 16 H54 V52 H10 Z" fill="#716f70" stroke="#1c1a16" stroke-width="2" stroke-linejoin="round"/><path d="M10 28 H54 M10 40 H54 M24 16 V28 M42 16 V28 M18 28 V40 M34 28 V40 M48 28 V40 M26 40 V52 M42 40 V52" stroke="#3c3b3c" stroke-width="2"/>`,
  },
  {
    tool: 'pieceBridge',
    image: '/assets/icons/prop-ponte-madeira.png',
    label: 'Ponte de madeira (peça)',
    key: '',
    category: 'build',
    icon: `<path d="M4 50 L14 36 H50 L60 50 Z" fill="#8f8c88" stroke="#1c1a16" stroke-width="2" stroke-linejoin="round"/><path d="M14 36 V52 H22 Q22 42 32 42 Q42 42 42 52 H50 V36 Z" fill="#a8a29a" stroke="#1c1a16" stroke-width="2" stroke-linejoin="round"/><path d="M14 30 H50 M14 26 V36 M26 26 V36 M38 26 V36 M50 26 V36" stroke="#7a5230" stroke-width="3"/>`,
  },
  {
    tool: 'portal',
    category: 'portals',
    label: 'Portal',
    key: 'P',
    icon: `<defs><radialGradient id="g-portal" cx="50%" cy="50%"><stop offset="0" stop-color="#d8fbff"/><stop offset="1" stop-color="#2f9bd6"/></radialGradient></defs>
      <ellipse cx="32" cy="57" rx="18" ry="3.5" fill="#000" opacity=".3"/>
      <path d="M14 56 V26 Q14 6 32 6 Q50 6 50 26 V56 Z" fill="#4b4f60" stroke="#23262f" stroke-width="2" stroke-linejoin="round"/>
      <path d="M21 56 V27 Q21 13 32 13 Q43 13 43 27 V56 Z" fill="url(#g-portal)" stroke="#9defff" stroke-width="1.5"/>`,
  },
  {
    tool: 'createGround',
    label: 'Criar',
    key: '',
    paint: true,
    category: 'terrain',
    icon: `<path d="M6 44 L32 56 L58 44 L58 50 L32 62 L6 50 Z" fill="#6a5636" stroke="#1c1a16" stroke-width="2" stroke-linejoin="round"/><path d="M6 44 L32 32 L58 44 L32 56 Z" fill="#7fae57" stroke="#1c1a16" stroke-width="2" stroke-linejoin="round"/><path d="M32 6 V24 M23 15 H41" stroke="#8df09a" stroke-width="5" stroke-linecap="round"/>`,
  },
  {
    tool: 'removeGround',
    label: 'Remover',
    key: '',
    paint: true,
    category: 'terrain',
    icon: `<path d="M6 44 L32 56 L58 44 L58 50 L32 62 L6 50 Z" fill="#6a5636" stroke="#1c1a16" stroke-width="2" stroke-linejoin="round"/><path d="M6 44 L32 32 L58 44 L32 56 Z" fill="#7fae57" stroke="#1c1a16" stroke-width="2" stroke-linejoin="round"/><path d="M23 15 H41" stroke="#ff6b5e" stroke-width="5" stroke-linecap="round"/><path d="M24 44 L32 40 L40 44 L32 48 Z" fill="#14121a"/>`,
  },
  {
    tool: 'flatten',
    label: 'Aplainar',
    key: '',
    paint: true,
    category: 'terrain',
    icon: `<path d="M4 48 H60 V56 H4 Z" fill="#6a5636" stroke="#1c1a16" stroke-width="2" stroke-linejoin="round"/><path d="M4 48 H60 L52 40 H12 Z" fill="#7fae57" stroke="#1c1a16" stroke-width="2" stroke-linejoin="round"/><path d="M22 26 H44 V34 H22 Z" fill="#c9c6c0" stroke="#1c1a16" stroke-width="2" stroke-linejoin="round"/><path d="M33 10 V26" stroke="#1c1a16" stroke-width="4"/>`,
  },
  {
    tool: 'smooth',
    label: 'Alisar',
    key: '',
    paint: true,
    category: 'terrain',
    icon: `<path d="M4 54 V40 L14 28 L24 38 L34 22 L44 36 L52 30 L60 40 V54 Z" fill="#6d6b70" opacity=".45"/><path d="M4 54 V42 Q18 28 32 34 T60 42 V54 Z" fill="#7fae57" stroke="#1c1a16" stroke-width="2" stroke-linejoin="round"/>`,
  },
  {
    tool: 'dig',
    label: 'Remover bloco',
    key: '',
    category: 'terrain',
    icon: `<rect x="10" y="14" width="44" height="36" rx="3" fill="#7d7b80" stroke="#1c1a16" stroke-width="2"/><rect x="24" y="26" width="16" height="16" fill="#14121a" stroke="#1c1a16" stroke-width="2"/>`,
  },
  {
    tool: 'tunnel',
    label: 'Túnel',
    key: '',
    category: 'terrain',
    icon: `<path d="M6 54 L14 18 L32 8 L52 16 L58 54 Z" fill="#7d7b80" stroke="#1c1a16" stroke-width="2" stroke-linejoin="round"/><path d="M20 54 V38 Q32 18 44 38 V54 Z" fill="#14121a" stroke="#1c1a16" stroke-width="2" stroke-linejoin="round"/><path d="M14 18 L24 26 M52 16 L44 28" stroke="#4a4950" stroke-width="2"/>`,
  },
  {
    // Ponte de pedra em arco, de madeira ou suspensa: clique na ponta A, na ponta B, ajuste no painel e grave (Camada 1).
    tool: 'bridge',
    label: 'Ponte',
    key: '',
    paint: true,
    category: 'terrain',
    icon: `<path d="M2 58 V34 H12 V58 Z M52 58 V34 H62 V58 Z" fill="#7d7b80" stroke="#1c1a16" stroke-width="2" stroke-linejoin="round"/><path d="M10 34 Q32 14 54 34 V42 Q32 26 10 42 Z" fill="#a8a29a" stroke="#1c1a16" stroke-width="2" stroke-linejoin="round"/><path d="M27 37 V58 H37 V37" fill="#8f8a80" stroke="#1c1a16" stroke-width="2" stroke-linejoin="round"/><path d="M12 30 Q32 10 52 30" stroke="#5e5a52" stroke-width="3" fill="none" stroke-dasharray="4 3"/>`,
  },
  {
    // Escada de lajes que segue o caminho arrastado na encosta (Camada 1).
    tool: 'stoneStairs',
    label: 'Escada de pedra',
    key: '',
    paint: true,
    category: 'terrain',
    icon: `<path d="M4 58 Q30 54 40 30 Q46 14 60 8 V58 Z" fill="#7fae57" opacity=".55"/><path d="M8 56 H20 V48 H28 V40 H36 V32 H44 V24 H52 V16 H58 V56 Z" fill="#a8a29a" stroke="#1c1a16" stroke-width="2" stroke-linejoin="round"/><path d="M20 48 H58 M28 40 H58 M36 32 H58 M44 24 H58" stroke="#5e5a52" stroke-width="1.5"/>`,
  },
  {
    tool: 'paintDirt',
    label: 'Terra',
    key: '',
    paint: true,
    category: 'paint',
    icon: `<path d="M32 42 L60 28 V40 L32 56 Z" fill="#5a3a20" stroke="#1c1a16" stroke-width="2" stroke-linejoin="round"/>
      <path d="M32 42 L4 28 V40 L32 56 Z" fill="#5a3a20" stroke="#1c1a16" stroke-width="2" stroke-linejoin="round" opacity=".8"/>
      <path d="M32 14 L60 28 L32 42 L4 28 Z" fill="#8a5c34" stroke="#1c1a16" stroke-width="2" stroke-linejoin="round"/><circle cx="24" cy="26" r="2" fill="#5a3a20"/><circle cx="38" cy="24" r="1.5" fill="#5a3a20"/><circle cx="34" cy="33" r="2" fill="#b98a58"/><circle cx="20" cy="30" r="1.5" fill="#b98a58"/>`,
  },
  {
    tool: 'paintWater',
    label: 'Água',
    key: '',
    paint: true,
    category: 'paint',
    icon: `<path d="M32 42 L60 28 V40 L32 56 Z" fill="#5a5a60" stroke="#1c1a16" stroke-width="2" stroke-linejoin="round"/>
      <path d="M32 42 L4 28 V40 L32 56 Z" fill="#5a5a60" stroke="#1c1a16" stroke-width="2" stroke-linejoin="round" opacity=".8"/>
      <path d="M32 14 L60 28 L32 42 L4 28 Z" fill="#3f9fe0" stroke="#1c1a16" stroke-width="2" stroke-linejoin="round"/><path d="M18 27 Q23 24 28 27 T38 27 M24 33 Q29 30 34 33 T44 33" fill="none" stroke="#d8f2ff" stroke-width="2" stroke-linecap="round"/>`,
  },
  {
    tool: 'spring',
    label: 'Nascente',
    key: '',
    paint: true,
    category: 'paint',
    icon: `<path d="M8 50 Q20 40 32 46 T58 46 V56 H8 Z" fill="#3f9fe0" stroke="#1c1a16" stroke-width="2" stroke-linejoin="round"/>
      <path d="M14 46 L22 30 L32 26 L42 30 L50 46 Z" fill="#7d7b80" stroke="#1c1a16" stroke-width="2" stroke-linejoin="round"/>
      <path d="M32 8 Q22 22 26 30 Q32 36 38 30 Q42 22 32 8 Z" fill="#6cc4f5" stroke="#1c1a16" stroke-width="2" stroke-linejoin="round"/>
      <path d="M30 32 Q28 40 22 46 M34 32 Q38 40 44 46" fill="none" stroke="#d8f2ff" stroke-width="2" stroke-linecap="round"/>`,
  },
  {
    tool: 'paintGrass',
    label: 'Gramado',
    key: '',
    paint: true,
    category: 'paint',
    icon: `<path d="M32 42 L60 28 V40 L32 56 Z" fill="#5a3a20" stroke="#1c1a16" stroke-width="2" stroke-linejoin="round"/>
      <path d="M32 42 L4 28 V40 L32 56 Z" fill="#5a3a20" stroke="#1c1a16" stroke-width="2" stroke-linejoin="round" opacity=".8"/>
      <path d="M32 14 L60 28 L32 42 L4 28 Z" fill="#62a83e" stroke="#1c1a16" stroke-width="2" stroke-linejoin="round"/><path d="M22 30 l-2 -5 M22 30 l2 -5 M36 24 l-2 -5 M36 24 l2 -5 M38 35 l-2 -5 M38 35 l2 -5" stroke="#2f6a20" stroke-width="2" stroke-linecap="round"/>`,
  },
  {
    tool: 'paintRock',
    label: 'Rocha',
    key: '',
    paint: true,
    category: 'paint',
    icon: `<path d="M32 42 L60 28 V40 L32 56 Z" fill="#4a4950" stroke="#1c1a16" stroke-width="2" stroke-linejoin="round"/>
      <path d="M32 42 L4 28 V40 L32 56 Z" fill="#4a4950" stroke="#1c1a16" stroke-width="2" stroke-linejoin="round" opacity=".8"/>
      <path d="M32 14 L60 28 L32 42 L4 28 Z" fill="#85848c" stroke="#1c1a16" stroke-width="2" stroke-linejoin="round"/><path d="M18 26 L28 30 L24 36 M28 30 L40 25 M40 25 L46 30 M34 20 L40 25" fill="none" stroke="#35343a" stroke-width="2" stroke-linecap="round"/>`,
  },
  {
    // Estrada de pedras: a mesma ferramenta Trilha com lajes de pedra (Trails.ts) e sem grama em cima (GrassField).
    id: 'trail:stone',
    tool: 'trail',
    kind: 'stone',
    label: 'Estrada de pedras',
    key: '',
    paint: true,
    category: 'paint',
    icon: `<path d="M32 42 L60 28 V40 L32 56 Z" fill="#5a3a20" stroke="#1c1a16" stroke-width="2" stroke-linejoin="round"/>
      <path d="M32 42 L4 28 V40 L32 56 Z" fill="#5a3a20" stroke="#1c1a16" stroke-width="2" stroke-linejoin="round" opacity=".8"/>
      <path d="M32 14 L60 28 L32 42 L4 28 Z" fill="#62a83e" stroke="#1c1a16" stroke-width="2" stroke-linejoin="round"/><path d="M14 23 L24 18 L50 33 L40 38 Z" fill="#9a958c" stroke="#3c3a36" stroke-width="1.5" stroke-linejoin="round"/><path d="M20 20 L23 26 L19 28 M27 24 L31 22 L33 28 M34 30 L38 27 M41 31 L44 35" fill="none" stroke="#3c3a36" stroke-width="1.5" stroke-linecap="round"/>`,
  },
  {
    // Campo de trigo: a mesma ferramenta Trilha, mais larga; o gramado (GrassField) vira trigo dourado e alto na faixa.
    id: 'trail:wheat',
    tool: 'trail',
    kind: 'wheat',
    label: 'Campo de trigo',
    key: '',
    paint: true,
    category: 'paint',
    icon: `<path d="M32 42 L60 28 V40 L32 56 Z" fill="#5a3a20" stroke="#1c1a16" stroke-width="2" stroke-linejoin="round"/>
      <path d="M32 42 L4 28 V40 L32 56 Z" fill="#5a3a20" stroke="#1c1a16" stroke-width="2" stroke-linejoin="round" opacity=".8"/>
      <path d="M32 14 L60 28 L32 42 L4 28 Z" fill="#d9b54a" stroke="#1c1a16" stroke-width="2" stroke-linejoin="round"/><path d="M22 30 V16 M32 34 V18 M42 30 V16" stroke="#8a6a1c" stroke-width="2" stroke-linecap="round"/><ellipse cx="22" cy="15" rx="2" ry="4" fill="#f0cf6a"/><ellipse cx="32" cy="17" rx="2" ry="4" fill="#f0cf6a"/><ellipse cx="42" cy="15" rx="2" ry="4" fill="#f0cf6a"/>`,
  },
  {
    // Trilha de terra com pedrinhas na beira (Trails.ts). O pincel antigo "Caminho" (paintPath) saiu do menu: pintava
    // borrado (~1,5 m por pixel) e marrom-avermelhado.
    tool: 'trail',
    label: 'Trilha',
    key: '',
    paint: true,
    category: 'paint',
    icon: `<path d="M32 42 L60 28 V40 L32 56 Z" fill="#5a3a20" stroke="#1c1a16" stroke-width="2" stroke-linejoin="round"/>
      <path d="M32 42 L4 28 V40 L32 56 Z" fill="#5a3a20" stroke="#1c1a16" stroke-width="2" stroke-linejoin="round" opacity=".8"/>
      <path d="M32 14 L60 28 L32 42 L4 28 Z" fill="#62a83e" stroke="#1c1a16" stroke-width="2" stroke-linejoin="round"/><path d="M18 21 L25 17.5 L46 35 L39 38.5 Z" fill="#d2b67c" stroke="#7a6238" stroke-width="1"/><circle cx="28" cy="24" r="1.3" fill="#7a6238"/><circle cx="36" cy="31" r="1.3" fill="#7a6238"/>`,
  },
  ...houseItems(),
  ...meshyItems(),
  ...creatureItems(),
  ...defenseItems(),
];
const ITEMS: MenuItem[] = ITEMS_TODOS.filter((it) => !ITEMS_REMOVIDOS.has(it.category));

const RING_RADIUS = 145;

const itemId = (item: MenuItem) => item.id ?? item.tool;

/** Botão da ferramenta (e do tipo, para os modelos do Meshy). */
function findItem(tool: EditorTool, kind?: string): MenuItem | undefined {
  return ITEMS.find((it) => it.tool === tool && (!it.kind || it.kind === kind)) ?? ITEMS.find((it) => it.tool === tool);
}

/** Painel do modo construtor (visível só com o editor ativo) e menu redondo de ferramentas. */
export class EditorPanel {
  private panel = $('editor-panel');
  private status = $('editor-status');
  private toolIcon = $('editor-tool-icon');
  private sizeMeter = $('editor-size');
  private toastTimer = 0;
  private menu = $('editor-radial');
  private buttons = new Map<string, HTMLButtonElement>();
  private tabs = new Map<Category, HTMLButtonElement>();
  private category: Category = 'terrain';
  private paintAvailable = true;
  private blocked: readonly string[] = [];
  private inWorld = false;

  /** Menu lateral: itens e teclas do tipo da ferramenta escolhida. */
  private side = document.createElement('aside');
  private sideTitle = document.createElement('h3');
  private sideItems = document.createElement('div');
  private sideKeys = document.createElement('div');
  private sideCategory: Category | null = null;
  /** Opções da Trilha (aparecem no menu lateral com a Trilha ou a Estrada de pedras escolhida). */
  private trailBox = document.createElement('div');
  /** Avisa o editor quando muda uma opção da estrada da Trilha. */
  onTrailRoad?: (opts: { carve: boolean; width: number; slope: number }) => void;
  private onSelect: (choice: { tool: EditorTool; kind?: string; stay?: boolean } | null) => void;

  private context = $('editor-context');
  private contextTitle = $('context-title');
  private contextActions = $('context-actions');

  /**
   * `onSelect(null)` = fechou o menu sem escolher; `kind` vem nos botões de modelo do Meshy; `stay` = veio do menu
   * de baixo e o cursor continua solto (volta a mirar ao soltar o Alt).
   */
  constructor(onSelect: (choice: { tool: EditorTool; kind?: string; stay?: boolean } | null) => void) {
    this.onSelect = onSelect;
    this.side.className = 'editor-side frame panel';
    this.side.hidden = true;
    this.sideItems.className = 'editor-side-items';
    this.sideKeys.className = 'editor-side-keys';
    this.side.append(this.sideTitle, this.sideItems, this.trailBox, this.sideKeys);
    this.buildTrailBox();
    this.side.addEventListener('click', (e) => e.stopPropagation());
    this.panel.after(this.side);
    const ring = this.menu.querySelector('.radial-ring') as HTMLElement;
    const center = this.menu.querySelector('.radial-center') as HTMLElement;
    ITEMS.forEach((item) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'radial-item';
      // Só o desenho: o nome fica na dica do mouse, e o centro do anel mostra o ícone em tamanho grande.
      btn.title = item.label;
      btn.setAttribute('aria-label', item.label);
      btn.innerHTML = `${toolArt(item)}${item.key ? `<kbd>${item.key}</kbd>` : ''}`;
      btn.addEventListener('mouseenter', () => {
        center.innerHTML = toolArt(item);
      });
      btn.addEventListener('mouseleave', () => {
        center.innerHTML = `<svg viewBox="0 0 64 64" aria-hidden="true">${KEY_ICONS.build}</svg>`;
      });
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const stock = this.defenseLeft(item);
        if (stock && stock.placed >= stock.owned) {
          this.setStatus(this.depletedMessage(item.kind as DefenseKind, stock));
          return;
        }
        onSelect({ tool: item.tool, kind: item.kind });
      });
      ring.append(btn);
      this.buttons.set(itemId(item), btn);
    });
    // Abas por tipo de elemento, acima do anel.
    const tabs = document.createElement('div');
    tabs.className = 'radial-tabs';
    for (const cat of CATEGORIES) {
      const tab = document.createElement('button');
      tab.type = 'button';
      tab.title = cat.label;
      tab.setAttribute('aria-label', cat.label);
      tab.innerHTML = `<svg viewBox="0 0 64 64" aria-hidden="true">${CATEGORY_ICONS[cat.id]}</svg>`;
      tab.addEventListener('click', (e) => {
        e.stopPropagation();
        this.showCategory(cat.id);
      });
      tabs.append(tab);
      this.tabs.set(cat.id, tab);
    }
    this.menu.prepend(tabs);
    center.innerHTML = `<svg viewBox="0 0 64 64" aria-hidden="true">${KEY_ICONS.build}</svg>`;
    // Teclas do menu e do painel como desenhos (antes eram frases).
    this.menu
      .querySelector('.radial-hint')
      ?.replaceChildren(
        keyHint(['🖱'], 'place', 'Clique: colocar'),
        keyHint(['🖱'], 'edit', 'Botão direito num item: editar'),
        keyHint(['Q'], 'menu', 'Q: menu de ferramentas'),
        keyHint(['S'], 'save', 'S: salvar'),
        keyHint(['F2'], 'exit', 'F2: sair do editor'),
      );
    $('editor-keys').replaceChildren(
      keyHint(['Z', 'X'], 'size', 'Tamanho: roda do mouse ou Z / X'),
      keyHint(['C'], 'stack', 'Empilhar'),
      keyHint(['H'], 'highlight', 'Destaque do item'),
      keyHint(['R'], 'rotate', 'Girar peça (Shift: ao contrário)'),
      keyHint(['-'], 'gem', 'Coletável (B troca o tipo)'),
      keyHint(['Q'], 'menu', 'Ferramentas'),
      keyHint(['Ctrl', 'Z'], 'rotate', 'Desfazer o último clique ou passada'),
      keyHint(['Alt'], 'place', 'Segure Alt para clicar no menu de baixo'),
    );
    this.showCategory('terrain');
    // Clique fora dos itens fecha o menu.
    this.menu.addEventListener('click', () => onSelect(null));
  }

  /** Mostra só os itens da aba, distribuídos em volta do centro. */
  private showCategory(category: Category) {
    this.category = category;
    for (const [id, tab] of this.tabs) tab.classList.toggle('active', id === category);
    const visible = ITEMS.filter((it) => it.category === category && this.available(it));
    for (const item of ITEMS) {
      const btn = this.buttons.get(itemId(item))!;
      const stock = this.defenseLeft(item);
      btn.classList.toggle('depleted', !!stock && stock.placed >= stock.owned);
      const i = visible.indexOf(item);
      btn.hidden = i < 0;
      if (i < 0) continue;
      const angle = -Math.PI / 2 + (i / visible.length) * Math.PI * 2;
      btn.style.left = `calc(50% + ${Math.cos(angle) * RING_RADIUS}px)`;
      btn.style.top = `calc(50% + ${Math.sin(angle) * RING_RADIUS}px)`;
    }
  }

  /** Os pincéis de chão só aparecem em mapas que têm tipos de superfície. */
  setPaintAvailable(available: boolean) {
    this.paintAvailable = available;
    this.showCategory(this.category);
  }

  /** Ferramentas que não existem neste mapa (ver WORLD_BLOCKED_TOOLS); abas que ficam vazias somem. */
  private defenseStock: (kind: DefenseKind) => { owned: number; placed: number } | null = () => null;

  /** Quantas guardas/torres o jogador comprou e quantas já estão colocadas (null = ainda não se sabe). */
  setDefenseStock(fn: (kind: DefenseKind) => { owned: number; placed: number } | null) {
    this.defenseStock = fn;
    this.showCategory(this.category);
  }

  /** Atualiza o menu (cinza nas defesas sem saldo). */
  refreshDefenses() {
    this.showCategory(this.category);
  }

  private defenseLeft(item: MenuItem): { owned: number; placed: number } | null {
    if (item.category !== 'defenses' || !item.kind) return null;
    return this.defenseStock(item.kind as DefenseKind);
  }

  private depletedMessage(kind: DefenseKind, stock: { owned: number; placed: number }): string {
    const plural = DEFENSES[kind].plural;
    return stock.owned === 0
      ? `Compre ${plural.toLowerCase()} no mercador da ilha para colocar aqui.`
      : `${plural}: ${stock.placed} de ${stock.owned} já colocadas. Compre mais no mercador.`;
  }

  setBlocked(tools: readonly string[], inWorld = false) {
    this.blocked = tools;
    this.inWorld = inWorld;
    for (const [cat, tab] of this.tabs) tab.hidden = !ITEMS.some((it) => it.category === cat && this.available(it));
    this.showCategory(this.category);
  }

  private available(it: MenuItem): boolean {
    if (it.category === (this.inWorld ? 'creatures' : 'defenses')) return false;
    return (!it.paint || this.paintAvailable) && !this.blocked.includes(it.tool);
  }

  get contextOpen() {
    return !this.context.hidden;
  }

  /** Menu do item sob a mira: um botão por ação; `onAction` devolve o menu atualizado (ou null se o item sumiu). */
  openContext(menu: ItemMenu, onAction: (id: ItemAction) => ItemMenu | null, onClose: () => void) {
    const render = (m: ItemMenu) => {
      this.contextTitle.textContent = m.title;
      this.contextActions.replaceChildren(
        ...m.actions.map((a) => {
          const b = document.createElement('button');
          b.type = 'button';
          b.textContent = a.label;
          if (a.id === 'remove') b.className = 'danger';
          b.addEventListener('click', (e) => {
            e.stopPropagation();
            const next = onAction(a.id);
            if (next) render(next);
            else this.closeContext(onClose);
          });
          return b;
        }),
      );
    };
    render(menu);
    this.context.onclick = () => this.closeContext(onClose);
    this.context.hidden = false;
  }

  closeContext(onClose?: () => void) {
    if (this.context.hidden) return;
    this.context.hidden = true;
    onClose?.();
  }

  show(visible: boolean) {
    this.panel.hidden = !visible;
    this.side.hidden = !visible || !this.sideCategory;
    // No editor o menu lateral fica embaixo, no lugar da barra de poderes.
    document.body.classList.toggle('editing', visible);
    if (!visible) this.closeMenu();
  }

  /**
   * Avisos do editor. "Ferramenta: X · tamanho N" vira o ícone e o medidor de tamanho do painel; os outros avisos
   * (girou, salvou, erro) aparecem por alguns segundos e somem.
   */
  setStatus(text: string) {
    const size = text.match(/tamanho ([\d.]+)x/);
    if (size) this.showSize(Number(size[1]));
    if (!text || text.startsWith('Ferramenta:')) return;
    this.status.textContent = text;
    this.status.classList.add('visible');
    clearTimeout(this.toastTimer);
    this.toastTimer = window.setTimeout(() => this.status.classList.remove('visible'), 2600);
  }

  /** Medidor de tamanho: um ponto por nível (até 8), em vez do número escrito. */
  private showSize(size: number) {
    const dots = Math.max(1, Math.min(8, Math.round(size)));
    this.sizeMeter.title = `Tamanho ${size}x`;
    this.sizeMeter.replaceChildren(
      ...Array.from({ length: 8 }, (_, i) => {
        const d = document.createElement('i');
        if (i < dots) d.className = 'on';
        return d;
      }),
    );
  }

  get menuOpen() {
    return !this.menu.hidden;
  }

  openMenu(activeTool: EditorTool, kind?: string) {
    this.setActive(activeTool, kind);
    const item = findItem(activeTool, kind);
    if (item) this.showCategory(item.category);
    this.menu.hidden = false;
  }

  closeMenu() {
    this.menu.hidden = true;
  }

  setActive(tool: EditorTool, kind?: string) {
    const item = findItem(tool, kind);
    for (const [id, btn] of this.buttons) btn.classList.toggle('active', !!item && id === itemId(item));
    if (item) {
      this.toolIcon.title = item.label;
      this.toolIcon.innerHTML = toolArt(item);
    }
    this.renderSide(item);
  }

  /** Monta o menu lateral para o tipo do item escolhido (refaz só quando o tipo muda). */
  private renderSide(item: MenuItem | undefined) {
    const category = item?.category ?? null;
    if (category !== this.sideCategory) {
      this.sideCategory = category;
      if (category) {
        this.sideTitle.textContent = CATEGORIES.find((c) => c.id === category)?.label ?? '';
        const items = ITEMS.filter((it) => it.category === category && this.available(it));
        this.sideItems.replaceChildren(
          ...items.map((it) => {
            const b = document.createElement('button');
            b.type = 'button';
            b.className = 'side-item';
            b.dataset.id = itemId(it);
            b.title = it.label;
            b.setAttribute('aria-label', it.label);
            b.innerHTML = toolArt(it);
            b.addEventListener('click', () => this.onSelect({ tool: it.tool, kind: it.kind, stay: true }));
            return b;
          }),
        );
        this.sideKeys.replaceChildren(...sideKeysFor(category));
      }
      if (!this.panel.hidden) this.side.hidden = !category;
    }
    for (const b of this.sideItems.querySelectorAll<HTMLButtonElement>('.side-item')) {
      b.classList.toggle('active', !!item && b.dataset.id === itemId(item));
    }
    this.trailBox.hidden = item?.tool !== 'trail';
  }

  /**
   * Opções da Trilha: "Aplainar terreno" faz a passada virar uma estrada plana de lado a lado, cortada no morro e com
   * a subida limitada (só na Camada 1); largura total da faixa (m, no tamanho 1) e inclinação máxima (%).
   */
  private buildTrailBox() {
    const box = this.trailBox;
    box.className = 'editor-trail-opts';
    box.hidden = true;
    const opts = { carve: true, width: 2.2, slope: TRAIL_ROAD_SLOPE };
    const carve = document.createElement('input');
    carve.type = 'checkbox';
    carve.checked = opts.carve;
    const width = document.createElement('input');
    width.type = 'range';
    width.min = '1';
    width.max = '8';
    width.step = '0.2';
    width.value = String(opts.width);
    const slope = document.createElement('input');
    slope.type = 'range';
    slope.min = String(Math.round(TRAIL_ROAD_SLOPE_MIN * 100));
    slope.max = String(Math.round(TRAIL_ROAD_SLOPE_MAX * 100));
    slope.step = '5';
    slope.value = String(Math.round(opts.slope * 100));
    const widthOut = document.createElement('output');
    const slopeOut = document.createElement('output');
    const label = (...parts: (string | HTMLElement)[]) => {
      const l = document.createElement('label');
      l.append(...parts);
      return l;
    };
    const update = () => {
      opts.carve = carve.checked;
      opts.width = Number(width.value);
      opts.slope = Number(slope.value) / 100;
      widthOut.textContent = `${opts.width.toFixed(1)} m`;
      slopeOut.textContent = `${slope.value}%`;
      slope.disabled = !opts.carve;
      this.onTrailRoad?.({ ...opts });
    };
    for (const el of [carve, width, slope]) {
      el.addEventListener('input', update);
      // Solta o foco: as teclas do jogo (WASD, T/G...) não mexem no controle depois de escolher.
      el.addEventListener('change', () => el.blur());
    }
    box.append(
      label(carve, ' Aplainar terreno'),
      label('Largura ', width, widthOut),
      label('Subida máx. ', slope, slopeOut),
    );
    update();
  }
}
