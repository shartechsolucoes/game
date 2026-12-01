import { PROP_KINDS, PROPS } from '@ambar/shared';
import { isNatureKind } from '../game/NatureModels.ts';
import { TREE_KINDS, TREE_LABELS, type TreeKind } from '../game/Trees.ts';
import { ROCK_KINDS, ROCK_LABELS, type RockKind } from '../game/Rocks.ts';

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

/** Miniaturas (SVG 96x112) de cada árvore: o seletor é só visual, sem letras na tela. */
const TREE_ICONS: Record<TreeKind, string> = {
  sempre_verde: `<path d="M46 106 L50 80 L56 80 L58 106 Z" fill="#6a4a2a"/><path d="M52 22 L30 80 L74 80 Z" fill="#2f6b3a"/>`,
  figo_da_india: `<ellipse cx="48" cy="76" rx="30" ry="22" fill="#5f9a3a"/><ellipse cx="68" cy="62" rx="16" ry="14" fill="#7bbf4a"/>`,
  arbusto_denso: `<ellipse cx="48" cy="78" rx="38" ry="26" fill="#3f7d3c"/><ellipse cx="70" cy="70" rx="22" ry="18" fill="#59a84a"/>`,
  sentinela: `<path d="M46 106 L50 70 L56 70 L58 106 Z" fill="#8d7a6a"/><circle cx="52" cy="56" r="22" fill="#5e7a52"/>`,
  palm: `<path d="M46 106 Q50 70 56 44 L62 44 Q56 72 56 106 Z" fill="#9a6f46"/>
    <path d="M58 42 Q30 20 8 44 Q34 34 58 46 Z" fill="#3aa04a"/><path d="M58 42 Q86 18 108 44 Q82 32 58 46 Z" fill="#2f8a3c"/>
    <path d="M58 42 Q44 14 30 12 Q48 24 58 46 Z" fill="#59c05a"/><path d="M58 42 Q74 12 92 14 Q70 24 58 46 Z" fill="#46a84a"/>`,
  broadleaf: `<path d="M42 62 L54 62 L58 106 L38 106 Z" fill="#8d7a6a"/><path d="M48 76 L30 58 M48 72 L68 54" stroke="#7a6657" stroke-width="4" fill="none"/>
    <path d="M10 44 L22 22 L40 16 L50 30 L40 52 L20 58 Z" fill="#8fcf5a"/>
    <path d="M36 28 L52 10 L74 14 L84 34 L70 50 L48 48 Z" fill="#a9de6e"/>
    <path d="M60 42 L80 36 L92 54 L80 70 L60 66 Z" fill="#7fc24f"/>
    <path d="M18 54 L38 48 L52 62 L40 76 L20 72 Z" fill="#94d25f"/>
    <path d="M44 44 L64 48 L66 66 L50 74 L36 62 Z" fill="#b6e47a"/>`,
  bush_leafy: `<ellipse cx="48" cy="80" rx="38" ry="28" fill="#3f8a24"/>
    <path d="M22 76 l8 -8 l2 10 Z M40 62 l8 -8 l2 10 Z M58 64 l8 -8 l2 10 Z M70 80 l8 -8 l2 10 Z M32 90 l8 -8 l2 10 Z M52 84 l8 -8 l2 10 Z" fill="#9fdc5a"/>`,
  blossom: `<path d="M42 64 L54 64 L58 106 L38 106 Z" fill="#6fc040"/><path d="M48 80 L26 58 M48 72 L72 52 M48 70 L50 44" stroke="#7d2e28" stroke-width="4" fill="none"/>
    <path d="M8 46 L20 24 L40 22 L46 42 L30 58 Z" fill="#f4d3e0"/>
    <path d="M38 24 L56 8 L80 16 L82 38 L60 48 Z" fill="#f7e4ec"/>
    <path d="M58 44 L80 36 L92 56 L78 72 L58 66 Z" fill="#eeb6cc"/>
    <path d="M24 56 L44 48 L54 62 L40 74 Z" fill="#f4d3e0"/>
    <path d="M14 30 L22 18 L26 32 Z M70 8 L80 0 L82 14 Z M84 56 L94 52 L90 66 Z" fill="#d9387f"/>`,
  cactus: `<path d="M40 104 L40 40 Q40 30 48 30 Q56 30 56 40 L56 104 Z" fill="#3f9a48"/><path d="M48 30 L48 104 L56 104 L56 40 Q56 30 48 30 Z" fill="#2f7f3a"/>
    <path d="M16 104 L16 66 Q16 58 24 58 Q32 58 32 66 L32 104 Z" fill="#4aa854"/><path d="M62 104 L62 74 Q62 66 70 66 Q78 66 78 74 L78 104 Z" fill="#3b9444"/>
    <path d="M48 28 L42 14 M48 28 L48 10 M48 28 L54 14 M48 28 L38 22 M48 28 L58 22" stroke="#d9389a" stroke-width="4" stroke-linecap="round" fill="none"/>
    <path d="M24 56 L19 46 M24 56 L29 46 M70 64 L66 54 M70 64 L75 54" stroke="#d9389a" stroke-width="3" stroke-linecap="round" fill="none"/>`,
  saguaro: `<path d="M42 108 L42 22 Q42 10 48 10 Q54 10 54 22 L54 108 Z" fill="#3a8a40"/><path d="M48 10 Q54 10 54 22 L54 108 L48 108 Z" fill="#2c7034"/>
    <path d="M54 76 L72 76 L72 40 Q72 32 78 32 Q84 32 84 40 L84 84 L54 84 Z" fill="#46994c"/>
    <path d="M42 62 L24 62 L24 34 Q24 26 18 26 Q12 26 12 34 L12 70 L42 70 Z" fill="#46994c"/>
    <path d="M48 10 L44 2 M48 10 L52 2 M78 32 L75 25 M78 32 L82 25 M18 26 L15 19 M18 26 L22 19" stroke="#e8a830" stroke-width="3" stroke-linecap="round" fill="none"/>`,
  agave: `<path d="M48 100 L8 62 L40 90 Z" fill="#2a8c88"/><path d="M48 100 L88 62 L56 90 Z" fill="#2a8c88"/>
    <path d="M48 100 L18 38 L44 88 Z" fill="#35a59c"/><path d="M48 100 L78 38 L52 88 Z" fill="#35a59c"/>
    <path d="M48 100 L36 16 L50 88 Z" fill="#41b8ac"/><path d="M48 100 L60 22 L46 88 Z" fill="#2f9a94"/>
    <path d="M48 100 L2 90 L40 96 Z" fill="#256f70"/><path d="M48 100 L94 88 L56 96 Z" fill="#256f70"/>`,
  prickly: `<path d="M34 108 L30 62 Q30 50 48 48 Q66 50 64 62 L62 108 Z" fill="#7fc24f"/><path d="M48 48 Q66 50 64 62 L62 108 L48 108 Z" fill="#69a840"/>
    <path d="M36 52 Q36 30 48 28 Q60 30 60 52 Z" fill="#8fd05a"/><circle cx="48" cy="18" r="9" fill="#a6e070"/>
    <path d="M14 108 L12 76 Q12 66 22 66 Q32 66 32 76 L32 108 Z" fill="#74b848"/><circle cx="22" cy="60" r="6" fill="#8fd05a"/>
    <path d="M64 108 L64 84 Q64 76 72 76 Q82 76 82 84 L82 108 Z" fill="#74b848"/><circle cx="73" cy="70" r="6" fill="#8fd05a"/>`,
};

/** Miniaturas das pedras (SVG 96x112), no mesmo estilo de arenito. */
const ROCK_ICONS: Record<RockKind, string> = {
  crystal: `<path d="M20 104 L26 92 L72 92 L84 104 Z" fill="#7a5a58"/><path d="M44 96 L38 40 L50 14 L62 40 L56 96 Z" fill="#59b4ff"/><path d="M50 14 L62 40 L56 96 L50 96 Z" fill="#8ad8ff"/>
    <path d="M62 96 L66 62 L78 50 L80 96 Z" fill="#7cc8ff"/><path d="M22 96 L28 68 L38 60 L42 96 Z" fill="#4aa0ec"/>`,
  ruin: `<path d="M8 104 L8 96 L92 96 L92 104 Z" fill="#7d7a70"/><path d="M14 96 L14 52 L34 52 L34 96 Z" fill="#a39b88"/><path d="M14 52 L34 52 L34 46 L14 46 Z" fill="#5d8a42"/>
    <path d="M60 96 L60 26 L82 26 L82 96 Z" fill="#b3ab98"/><path d="M56 26 L86 26 L86 18 L56 18 Z" fill="#7d7a70"/>`,
  tower: `<path d="M24 106 L34 52 M72 106 L62 52" stroke="#6b4a2e" stroke-width="5"/><path d="M30 50 L66 50 L66 56 L30 56 Z" fill="#8a6038"/>
    <path d="M28 50 L28 34 L68 34 L68 50 Z" fill="#a67844"/><path d="M20 36 L48 8 L76 36 Z" fill="#b54a30"/>`,
  hut: `<path d="M16 104 L16 62 L80 62 L80 104 Z" fill="#8a6038"/><path d="M40 104 L40 78 L56 78 L56 104 Z" fill="#3a2a1c"/><path d="M6 66 L48 22 L90 66 Z" fill="#d6a848"/><path d="M6 66 L48 22 L48 66 Z" fill="#bc8f35"/>`,
  pile: `<path d="M10 100 L18 64 L40 48 L62 56 L86 80 L84 100 Z" fill="#8a8d98"/><path d="M18 64 L40 48 L44 100 L10 100 Z" fill="#6f7280"/>
    <path d="M36 62 L56 38 L78 52 L74 80 L50 84 Z" fill="#a4a7b2"/>`,
  arch: `<path d="M8 104 L12 80 Q8 40 30 22 Q50 10 70 24 Q84 40 82 80 L88 104 Z" fill="#9a5f58"/>
    <path d="M30 104 L30 70 Q30 50 46 50 Q62 50 62 70 L62 104 Z" fill="#2a3340"/>
    <path d="M22 28 Q40 6 66 22 Q56 20 44 24 Q30 28 22 28 Z" fill="#e39a5a"/>`,
  balance: `<path d="M24 104 L26 84 Q48 76 70 84 L72 104 Z" fill="#8a5a58"/>
    <path d="M34 84 L38 56 Q48 50 58 56 L62 84 Z" fill="#b87668"/>
    <path d="M14 56 Q10 40 30 34 L82 24 Q92 34 80 48 L50 58 Z" fill="#e39a5a"/>`,
  wedge: `<path d="M8 104 L22 60 L84 80 L90 104 Z" fill="#9a5f58"/>
    <path d="M40 100 Q40 72 58 72 Q74 72 74 100 Z" fill="#2a3340"/>
    <path d="M22 60 L52 44 L84 80 L40 70 Z" fill="#d98a5a"/>`,
  pebbles: `<path d="M8 100 L12 82 L30 76 L40 90 L34 102 Z" fill="#b87668"/>
    <path d="M38 102 L40 70 L62 62 L76 84 L70 102 Z" fill="#9a5f58"/>
    <path d="M64 102 L68 90 L82 88 L90 98 L86 104 Z" fill="#e39a5a"/>`,
};

/** Um item que o seletor oferece: desenho SVG ou, quando existe, o ícone renderizado do modelo (PNG). */
interface PickerEntry {
  id: string;
  label: string;
  icon?: string;
  image?: string;
}

/** Ícone do HUD de um objeto (public/assets/icons, renderizado do próprio modelo 3D). */
export function iconUrl(group: 'tree' | 'prop', id: string): string {
  return `/assets/icons/${group}-${id.replace(/[A-Z]/g, (c) => '-' + c.toLowerCase()).replace(/_/g, '-')}.png`;
}

export const TREE_ENTRIES: PickerEntry[] = TREE_KINDS.map((id) => ({
  id,
  label: TREE_LABELS[id],
  // Árvores e arbustos do pacote de natureza têm ícone renderizado; palmeira e cactos seguem com o desenho.
  ...(isNatureKind(id) ? { image: iconUrl('tree', id) } : { icon: TREE_ICONS[id] }),
}));
export const PROP_ENTRIES: PickerEntry[] = PROP_KINDS.map((id) => ({
  id,
  label: PROPS[id].label,
  image: iconUrl('prop', id),
}));
export const ROCK_ENTRIES: PickerEntry[] = ROCK_KINDS.map((id) => ({
  id,
  label: ROCK_LABELS[id],
  icon: ROCK_ICONS[id],
}));

/** Seletor visual de tipo (árvore ou pedra): abre ao escolher a ferramenta no menu do editor; um clique na miniatura escolhe. */
export class TreePicker {
  private root = $('tree-picker');
  private onPick: (id: string | null) => void;

  /** `onPick(null)` = fechou sem escolher. */
  constructor(onPick: (id: string | null) => void) {
    this.onPick = onPick;
    this.root.addEventListener('click', () => this.onPick(null));
  }

  get isOpen() {
    return !this.root.hidden;
  }

  open(entries: PickerEntry[], active: string) {
    this.root.replaceChildren();
    for (const entry of entries) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'tree-card';
      btn.classList.toggle('active', entry.id === active);
      btn.title = entry.label; // só aparece ao pousar o mouse
      btn.setAttribute('aria-label', entry.label);
      btn.innerHTML = entry.image
        ? `<img src="${entry.image}" alt="" draggable="false" />`
        : `<svg viewBox="0 0 96 112" aria-hidden="true">${entry.icon}</svg>`;
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        this.onPick(entry.id);
      });
      this.root.append(btn);
    }
    this.root.hidden = false;
  }

  close() {
    this.root.hidden = true;
  }
}
