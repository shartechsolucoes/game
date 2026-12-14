import {
  CLASS_DEFS,
  INVENTORY_SLOTS,
  ITEM_CATEGORIES,
  QUESTS,
  QUEST_ORDER,
  type InventoryState,
  type ItemCategory,
  type PlayerClass,
  type QuestState,
  type XpState,
  inventorySlots,
  itemDef,
  SKILL_DAMAGE_PER_LEVEL,
  SKILL_MAX_LEVEL,
  SPELLS,
  type SkillsState,
  type SpellId,
} from '@ambar/shared';
import { CharacterViewer } from './CharacterViewer.ts';
import { lineIcon } from './lineIcons.ts';
import './inventory.css';

/** O que a ficha do personagem precisa do próprio jogador. */
export interface InventoryPlayer {
  name: string;
  playerClass: string;
  hp: number;
  maxHp: number;
  energy: number;
  maxEnergy: number;
}

export type InventoryTab = 'inventory' | 'map' | 'quests' | 'skills';
type Tab = InventoryTab;
type Filter = ItemCategory | 'all';

const TABS: { id: Tab; name: string }[] = [
  { id: 'inventory', name: 'Inventário' },
  { id: 'map', name: 'Mapa' },
  { id: 'quests', name: 'Missões' },
  { id: 'skills', name: 'Habilidades' },
];

/** Colunas da grade (o CSS usa o mesmo número). */
const COLUMNS = 5;

/** Espaços de equipamento em volta do retrato (x, y em % do quadro). Ainda não há equipamento no jogo. */
const GEAR_SLOTS: { name: string; icon: string; x: number; y: number }[] = [
  { name: 'Arma principal', icon: 'weapon', x: 11, y: 14 },
  { name: 'Arma secundária', icon: 'offhand', x: 11, y: 38 },
  { name: 'Luvas', icon: 'gloves', x: 11, y: 62 },
  { name: 'Bolso de consumíveis', icon: 'pocket', x: 11, y: 86 },
  { name: 'Cabeça', icon: 'head', x: 89, y: 14 },
  { name: 'Armadura', icon: 'armor', x: 89, y: 38 },
  { name: 'Botas', icon: 'boots', x: 89, y: 62 },
  { name: 'Bolso de consumíveis', icon: 'pocket', x: 89, y: 86 },
];

function el<K extends keyof HTMLElementTagNameMap>(tag: K, className = '', text = ''): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (className) e.className = className;
  if (text) e.textContent = text;
  return e;
}

/**
 * Janela do inventário (tecla Tab), no estilo violeta do HUD: abas e fechar no topo, coluna de
 * categorias, filtro e grade de espaços no meio, painel do personagem (3D, equipamento e atributos)
 * à direita. Só mostra: o servidor é o dono do inventário e manda o estado a cada pedido e mudança.
 */
export class InventoryPanel {
  private root = document.getElementById('inventory') as HTMLElement;
  private tabButtons = new Map<Tab, HTMLButtonElement>();
  private body = el('div', 'inv-body');
  /** Aba Missões: a sequência inteira, com a ativa aberta (objetivos e recompensa). */
  private questPane = el('div', 'inv-quests');
  private skillPane = el('div', 'inv-skills');
  /** Pedido de subir uma habilidade (o servidor confere os pontos). */
  onSkillUpgrade: ((spell: SpellId) => void) | null = null;
  private mapPane = el('div', 'inv-map');
  private mapFrame = el('div', 'inv-map-frame');
  /** Lugar de origem do mapa do mundo (#worldmap), para devolvê-lo ao sair da aba. */
  private mapHome: { parent: Node; next: Node | null } | null = null;
  private viewer = new CharacterViewer();
  private grid = el('div', 'inv-grid');
  private detail = el('div', 'inv-detail');
  private count = el('span', 'inv-count');
  private select = el('select', 'inv-select');
  private filterButtons = new Map<Filter, HTMLButtonElement>();
  private levelText = el('span');
  private whoName = el('div', 'inv-who-name');
  private whoClass = el('div', 'inv-who-class');
  private xpFill = el('div', 'inv-xp-fill');
  private xpText = el('div', 'inv-xp-text');
  private stats = el('ul', 'inv-stats');
  private state: InventoryState = { items: [], pepitas: 0 };
  private player: InventoryPlayer | null = null;
  private filter: Filter = 'all';
  private selected: string | null = null;
  private tab: Tab = 'inventory';

  constructor(
    private onClose: () => void,
    /** Aba Mapa aberta ou fechada: quem chamou liga o desenho do mapa do mundo (o canvas vem para cá). */
    private onMapView: (open: boolean) => void,
  ) {
    this.build();
    this.render(this.state);
    this.setXp(null);
  }

  get isOpen() {
    return !this.root.hidden;
  }

  get currentTab(): InventoryTab {
    return this.tab;
  }

  open(tab: InventoryTab = 'inventory') {
    this.showTab(tab);
    this.root.hidden = false;
  }

  close() {
    this.showTab('inventory');
    this.viewer.hide();
    this.root.hidden = true;
  }

  /** Dados do próprio jogador para a ficha (nome, classe, vida e energia). */
  setPlayer(p: InventoryPlayer | null) {
    this.player = p;
    this.renderSheet();
    if (p && this.isOpen && this.tab === 'inventory') this.viewer.show(p.playerClass);
  }

  setXp(x: XpState | null) {
    this.levelText.textContent = String(x?.level ?? 1);
    const pct = x && x.span > 0 ? Math.min(100, (x.into / x.span) * 100) : x ? 100 : 0;
    this.xpFill.style.width = `${pct}%`;
    this.xpText.textContent = !x ? 'XP –' : x.span > 0 ? `XP ${x.into} / ${x.span}` : 'Nível máximo';
  }

  /**
   * Diário de missões: as da sequência antes da ativa estão concluídas, a ativa mostra os objetivos e as seguintes
   * ficam trancadas (só o nome). Quem decide o progresso é o servidor; aqui só se mostra o último estado.
   */
  setQuest(q: QuestState) {
    const active = QUEST_ORDER.indexOf(q.id);
    const list = el('ol', 'inv-quest-list');
    QUEST_ORDER.forEach((id, i) => {
      const def = QUESTS[id];
      const done = i < active || (i === active && q.done);
      const current = i === active && !q.done;
      const li = el('li', `inv-quest${done ? ' done' : current ? ' current' : ' locked'}`);
      const head = el('div', 'inv-quest-head');
      head.append(
        el('span', 'inv-quest-title', i > active ? '???' : def.title),
        el('span', 'inv-quest-state', done ? 'Concluída' : current ? 'Em andamento' : 'Trancada'),
      );
      li.append(head);
      if (current) {
        li.append(el('p', 'inv-quest-desc', def.description));
        const objs = el('ul', 'inv-quest-objs');
        for (const o of q.objectives) {
          objs.append(el('li', o.current >= o.target ? 'ok' : '', `${o.label}: ${o.current}/${o.target}`));
        }
        li.append(objs, el('div', 'inv-quest-reward', `Recompensa: ${def.reward} Pepitas · ${def.xp} XP`));
      }
      list.append(li);
    });
    this.questPane.replaceChildren(list);
  }

  /** Aba Habilidades: pontos livres e o botão de subir cada magia. */
  setSkills(s: SkillsState) {
    const head = el('div', 'inv-skills-head', `Pontos disponíveis: ${s.points}`);
    const list = el('ul', 'inv-skill-list');
    for (const spell of SPELLS) {
      const lvl = s.levels[spell.id];
      const full = lvl >= SKILL_MAX_LEVEL;
      const row = el('li', 'inv-skill');
      const info = el('div', 'inv-skill-info');
      info.append(
        el('span', 'inv-skill-name', spell.name),
        el('span', 'inv-skill-level', `Nível ${lvl}/${SKILL_MAX_LEVEL} · +${Math.round(lvl * SKILL_DAMAGE_PER_LEVEL * 100)}% de dano`),
      );
      const btn = el('button', 'inv-skill-up', full ? 'Máximo' : 'Upar') as HTMLButtonElement;
      btn.type = 'button';
      btn.disabled = full || s.points <= 0;
      btn.addEventListener('click', () => this.onSkillUpgrade?.(spell.id));
      row.append(info, btn);
      list.append(row);
    }
    this.skillPane.replaceChildren(head, list);
  }

  render(state: InventoryState) {
    this.state = state;
    this.renderGrid();
    this.renderSheet();
  }

  /** Troca de aba. A do mapa pega emprestado o mapa do mundo do HUD (#worldmap: zoom, arraste e clique vêm junto). */
  showTab(tab: Tab) {
    const wasMap = this.tab === 'map';
    this.tab = tab;
    for (const [id, b] of this.tabButtons) b.classList.toggle('active', id === tab);
    this.body.hidden = tab !== 'inventory';
    this.mapPane.hidden = tab !== 'map';
    this.questPane.hidden = tab !== 'quests';
    this.skillPane.hidden = tab !== 'skills';
    if (tab === 'inventory' && this.player) this.viewer.show(this.player.playerClass);
    else this.viewer.hide();
    if (tab === 'map' && !wasMap) {
      const map = document.getElementById('worldmap');
      if (map?.parentNode && map.parentNode !== this.mapFrame) {
        this.mapHome = { parent: map.parentNode, next: map.nextSibling };
        this.mapFrame.append(map);
      }
      this.onMapView(true);
    } else if (tab !== 'map' && wasMap) {
      const map = document.getElementById('worldmap');
      if (map && this.mapHome) this.mapHome.parent.insertBefore(map, this.mapHome.next);
      this.mapHome = null;
      this.onMapView(false);
    }
  }

  private build() {
    const win = el('div', 'inv-window');

    // Topo: abas à esquerda, fechar à direita
    const header = el('header', 'inv-header');
    const tabs = el('nav', 'inv-tabs');
    for (const t of TABS) {
      const b = el('button', 'inv-tab', t.name);
      b.type = 'button';
      b.addEventListener('click', () => this.showTab(t.id));
      this.tabButtons.set(t.id, b);
      tabs.append(b);
    }
    const close = el('button', 'inv-close');
    close.type = 'button';
    close.title = 'Fechar (Tab ou Esc)';
    close.append(lineIcon('close'));
    close.addEventListener('click', () => this.onClose());
    header.append(tabs, close);

    // Coluna de categorias
    const filters = el('div', 'inv-filters');
    const options: { id: Filter; name: string }[] = [{ id: 'all', name: 'Todos os itens' }, ...ITEM_CATEGORIES];
    for (const o of options) {
      const b = el('button', 'inv-filter');
      b.type = 'button';
      b.title = o.name;
      b.append(lineIcon(o.id));
      b.addEventListener('click', () => this.setFilter(o.id));
      this.filterButtons.set(o.id, b);
      filters.append(b);
      const opt = el('option', '', o.name.toUpperCase());
      opt.value = o.id;
      this.select.append(opt);
    }
    this.select.addEventListener('change', () => this.setFilter(this.select.value as Filter));

    // Meio: filtro, grade e descrição
    const main = el('section', 'inv-main');
    const bar = el('div', 'inv-bar');
    bar.append(this.select, this.count);
    main.append(bar, this.grid, this.detail);

    // Direita: personagem
    const side = el('aside', 'inv-side');
    const portrait = el('div', 'inv-portrait');
    portrait.append(this.viewer.canvas);
    for (const g of GEAR_SLOTS) {
      const slot = el('div', 'inv-gear-slot');
      slot.style.left = `${g.x}%`;
      slot.style.top = `${g.y}%`;
      slot.title = `${g.name} (vazio)`;
      slot.append(lineIcon(g.icon, 'inv-svg inv-gear-icon'));
      portrait.append(slot);
    }
    const who = el('div', 'inv-who');
    const level = el('div', 'inv-level');
    level.title = 'Nível';
    level.append(this.levelText);
    const whoText = el('div', 'inv-who-text');
    whoText.append(this.whoName, this.whoClass);
    who.append(level, whoText);
    const xpBar = el('div', 'inv-xp-bar');
    xpBar.append(this.xpFill);
    const equip = el('button', 'inv-action', 'Equipar');
    equip.type = 'button';
    equip.disabled = true;
    equip.title = 'Equipamentos ainda não existem';
    side.append(portrait, who, xpBar, this.xpText, this.stats, equip);

    this.body.append(filters, main, side);

    this.mapPane.append(this.mapFrame);
    this.mapPane.hidden = true;
    this.questPane.hidden = true;
    this.questPane.append(el('div', 'inv-quests-empty', 'Entrando no jogo…'));
    this.skillPane.hidden = true;
    this.skillPane.append(el('div', 'inv-skills-empty', 'Entrando no jogo…'));

    const footer = el('footer', 'inv-footer');
    const hint = (key: string, label: string) => {
      const h = el('span', 'inv-hint');
      h.append(el('kbd', 'inv-key', key), ` ${label}`);
      footer.append(h);
    };
    hint('Tab', 'Fechar');
    hint('M', 'Mapa');
    hint('Arrastar', 'Girar personagem');

    win.append(header, this.body, this.mapPane, this.questPane, this.skillPane, footer);
    this.root.replaceChildren(win);
    // Clique fora da janela fecha.
    this.root.addEventListener('click', (e) => {
      if (e.target === this.root) this.onClose();
    });
  }

  private setFilter(f: Filter) {
    this.filter = f;
    this.renderGrid();
  }

  private renderGrid() {
    for (const [id, b] of this.filterButtons) b.classList.toggle('active', id === this.filter);
    this.select.value = this.filter;
    const all = inventorySlots(this.state.items);
    const slots = inventorySlots(
      this.state.items.filter((i) => this.filter === 'all' || itemDef(i.key)?.category === this.filter),
    );
    this.count.textContent = `${all.length} / ${INVENTORY_SLOTS}`;
    if (this.selected && !slots.some((s) => s.key === this.selected)) this.selected = null;
    const total = Math.max(INVENTORY_SLOTS, Math.ceil(slots.length / COLUMNS) * COLUMNS);
    const cells: HTMLElement[] = [];
    for (let i = 0; i < total; i++) {
      const cell = el('div', 'inv-slot');
      const slot = slots[i];
      if (slot) {
        const def = itemDef(slot.key);
        const name = def?.name ?? slot.key;
        cell.classList.add('filled');
        if (def?.category === 'treasure') cell.classList.add('gold');
        cell.classList.toggle('selected', slot.key === this.selected);
        cell.append(lineIcon(slot.key, 'inv-svg inv-item-icon', def?.icon ?? '?'));
        if (slot.quantity > 1) cell.append(el('span', 'inv-qty', String(slot.quantity)));
        cell.title = `${name} ×${slot.quantity}`;
        cell.addEventListener('mouseenter', () => this.showDetail(slot.key));
        cell.addEventListener('click', () => {
          this.selected = slot.key;
          this.renderGrid();
        });
      }
      cells.push(cell);
    }
    this.grid.replaceChildren(...cells);
    if (this.selected) this.showDetail(this.selected);
    else if (slots.length === 0)
      this.detail.textContent =
        this.state.items.length === 0
          ? 'Vazio. Derrube árvores para conseguir madeira.'
          : 'Nenhum item desta categoria.';
    else this.detail.textContent = 'Passe o mouse sobre um item para ver o que é.';
  }

  private showDetail(key: string) {
    const def = itemDef(key);
    const total = this.state.items.find((i) => i.key === key)?.quantity ?? 0;
    const title = el('strong', '', `${def?.name ?? key} ×${total}`);
    this.detail.replaceChildren(title, def?.description ?? '');
  }

  private renderSheet() {
    const p = this.player;
    const cls = p ? CLASS_DEFS[p.playerClass as PlayerClass] : undefined;
    this.whoName.textContent = p?.name ?? '–';
    this.whoClass.textContent = cls?.name ?? '–';
    const rows: [string, string, string][] = [
      ['Vida', p ? `${Math.round(p.hp)} / ${p.maxHp}` : '–', 'hp'],
      ['Energia', p ? `${Math.round(p.energy)} / ${p.maxEnergy}` : '–', 'energy'],
      ['Ataque', cls ? String(cls.weapon.damage) : '–', ''],
      ['Alcance', cls ? `${cls.weapon.range} m` : '–', ''],
      ['Arma', cls ? (cls.weapon.kind === 'melee' ? 'Corpo a corpo' : 'À distância') : '–', ''],
      ['Pepitas', String(this.state.pepitas), 'gold'],
    ];
    this.stats.replaceChildren(
      ...rows.map(([k, v, cls]) => {
        const li = el('li', cls);
        li.append(el('span', '', k), el('span', '', v));
        return li;
      }),
    );
  }
}
