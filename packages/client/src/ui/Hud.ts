import {
  QUESTS,
  questMarkLabel,
  questMarkObjective,
  questMarker,
  questProgressOf,
  type ClassDef,
  type LevelLayout,
  type QuestState,
  type SpellDef,
  type XpState,
  isWorldLayer,
} from '@ambar/shared';
import { Compass } from './Compass.ts';
import { DayClock } from './DayClock.ts';
import { Minimap, type MinimapPlayer } from './Minimap.ts';

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

interface AbilitySlot {
  root: HTMLElement;
  name: HTMLElement;
  cd: HTMLElement;
}

/** Atualiza o HUD (HTML sobre o canvas). */
export class Hud {
  private root = $('hud');
  private hpFill = $('hp-fill');
  private hpText = $('hp-text');
  private energyFill = $('energy-fill');
  private energyText = $('energy-text');
  private players = $('players');
  private ping = $('ping');
  private fps = $('fps');
  private lockHint = $('lock-hint');
  private classBadge = $('class-badge');
  private className = $('class-name');
  private layerLabel = $('layer-label');
  private pepitas = $('pepitas');
  private killfeed = $('killfeed');
  private questDone = false;
  private quest: QuestState | null = null;
  private questProgress: Record<string, number> = {};
  private questToast = $('quest-toast');
  private questToastTimer: ReturnType<typeof setTimeout> | undefined;
  private layout: LevelLayout;
  private layerId: number;
  private partyPanel = $('party-panel');
  private partyInvite = $('party-invite');
  private partyKey = '';
  private inviteTimer: ReturnType<typeof setTimeout> | undefined;
  private deathOverlay = $('death-overlay');
  private respawnCountdown = $('respawn-countdown');
  private worldMap = $('worldmap');
  private minimap: Minimap;
  private compass: Compass;

  /** Barra de magias (teclas Q, R, Z, X): nome e recarga de cada uma. */
  private spellSlots: AbilitySlot[] = [1, 2, 3, 4].map((n) => {
    const root = $(`spell-${n}`);
    return {
      root,
      name: root.querySelector('.name') as HTMLElement,
      cd: root.querySelector('.cd') as HTMLElement,
    };
  });

  /** Clique no mapa inteiro (tecla M): recebe o ponto do mundo (x, z). Só o administrador liga isto. */
  onMapPick: ((x: number, z: number) => void) | null = null;

  constructor(level: LevelLayout, layerId: number) {
    this.layout = level;
    this.layerId = layerId;
    this.minimap = new Minimap($('minimap'), level, layerId);
    new DayClock($('day-clock'));
    this.compass = new Compass($('compass'), level, isWorldLayer(layerId));
    const canvas = $('worldmap-canvas') as HTMLCanvasElement;
    /** Ponto do mouse no canvas do mapa (o canvas tem resolução própria). */
    const toCanvas = (e: MouseEvent) => {
      const r = canvas.getBoundingClientRect();
      return {
        x: ((e.clientX - r.left) * canvas.width) / r.width,
        y: ((e.clientY - r.top) * canvas.height) / r.height,
      };
    };
    // Roda: zoom centrado no cursor.
    canvas.addEventListener(
      'wheel',
      (e) => {
        e.preventDefault();
        const p = toCanvas(e);
        this.minimap.zoomAt(p.x, p.y, e.deltaY < 0 ? 1.2 : 1 / 1.2, canvas);
      },
      { passive: false },
    );
    // Arrastar move a vista quando há zoom; um arraste curto ainda conta como clique (escolher ponto).
    let drag: { x: number; y: number; moved: boolean } | null = null;
    canvas.addEventListener('mousedown', (e) => {
      const p = toCanvas(e);
      drag = { x: p.x, y: p.y, moved: false };
    });
    window.addEventListener('mousemove', (e) => {
      if (!drag) return;
      const p = toCanvas(e);
      const dx = p.x - drag.x;
      const dy = p.y - drag.y;
      if (!drag.moved && Math.hypot(dx, dy) < 4) return;
      drag.moved = true;
      this.minimap.panBy(dx, dy, canvas);
      drag.x = p.x;
      drag.y = p.y;
    });
    window.addEventListener('mouseup', () => {
      // Desliga o arraste só depois do click, que vem logo em seguida e precisa saber se houve movimento.
      setTimeout(() => (drag = null), 0);
    });
    canvas.addEventListener('click', (e) => {
      if (drag?.moved || !this.onMapPick) return;
      const p = toCanvas(e);
      const w = this.minimap.worldAtFull(p.x, p.y);
      if (w) this.onMapPick(w.x, w.z);
    });
  }

  updateMinimap(players: MinimapPlayer[]) {
    const self = players.find((p) => p.isSelf);
    // Destino da missão: o mesmo na bússola, no radar e no mapa inteiro (tecla M).
    const target = self ? this.questTarget(self.x, self.z, self.y ?? 0) : null;
    this.minimap.setQuestTarget(target);
    this.minimap.draw(players);
    if (self) {
      this.compass.setQuestTarget(target);
      this.compass.update(self.yaw, self.x, self.z);
    }
    if (!this.worldMap.hidden) this.minimap.drawFull($('worldmap-canvas') as HTMLCanvasElement, players);
  }

  /** Abre/fecha o mapa inteiro (tecla M). Ao abrir, começa sem zoom. */
  toggleWorldMap() {
    this.worldMap.hidden = !this.worldMap.hidden;
    if (!this.worldMap.hidden) this.minimap.resetView();
  }

  /** Mapa inteiro aberto agora. */
  get worldMapOpen(): boolean {
    return !this.worldMap.hidden;
  }

  show() {
    this.root.hidden = false;
  }

  setVitals(hp: number, maxHp: number, energy: number, maxEnergy: number) {
    this.hpFill.style.width = `${(hp / maxHp) * 100}%`;
    this.hpText.textContent = `${Math.round(hp)} / ${maxHp}`;
    this.energyFill.style.width = `${(energy / maxEnergy) * 100}%`;
    this.energyText.textContent = `${Math.round(energy)} / ${maxEnergy}`;
  }

  setLayerLabel(text: string) {
    this.layerLabel.textContent = text;
    $('worldmap-hint').textContent = `${text} · M para fechar`;
  }

  setClass(def: ClassDef) {
    this.classBadge.textContent = def.name.slice(0, 3).toUpperCase();
    this.className.textContent = def.name;
  }

  setSpells(spells: SpellDef[]) {
    spells.forEach((spell, i) => {
      this.spellSlots[i].name.textContent = spell.name;
    });
  }

  setSpellCooldowns(readyAts: number[]) {
    const now = Date.now();
    readyAts.forEach((readyAt, i) => {
      const remaining = Math.max(0, (readyAt - now) / 1000);
      const slot = this.spellSlots[i];
      slot.cd.textContent = remaining > 0.05 ? remaining.toFixed(1) : '';
      slot.root.classList.toggle('on-cooldown', remaining > 0.05);
    });
  }

  /** Painel dos aliados da equipe (vida de cada um). Só refaz o HTML quando algo muda. */
  setParty(members: { name: string; hp: number; maxHp: number; alive: boolean }[]) {
    const key = members.map((m) => `${m.name}:${Math.round((m.hp / m.maxHp) * 50)}:${m.alive}`).join('|');
    if (key === this.partyKey) return;
    this.partyKey = key;
    this.partyPanel.hidden = members.length === 0;
    this.partyPanel.replaceChildren(
      ...members.map((m) => {
        const row = document.createElement('div');
        row.className = `party-member${m.alive ? '' : ' dead'}`;
        const name = document.createElement('div');
        name.textContent = m.name;
        const bar = document.createElement('div');
        bar.className = 'party-bar';
        const fill = document.createElement('i');
        fill.style.width = `${Math.max(0, Math.min(1, m.hp / m.maxHp)) * 100}%`;
        bar.append(fill);
        row.append(name, bar);
        return row;
      }),
    );
  }

  /** Mostra (ou esconde, com null) o aviso de convite de equipe. */
  setPartyInvite(from: string | null) {
    clearTimeout(this.inviteTimer);
    this.partyInvite.hidden = from === null;
    if (from === null) return;
    $('party-invite-from').textContent = from;
    this.inviteTimer = setTimeout(() => (this.partyInvite.hidden = true), 30_000);
  }

  addKill(text: string) {
    const el = document.createElement('div');
    el.className = 'kill-entry';
    const label = document.createElement('span');
    label.textContent = text;
    el.append(document.createElement('i'), label);
    this.killfeed.prepend(el);
    setTimeout(() => el.remove(), 6000);
    while (this.killfeed.children.length > 5) this.killfeed.lastChild?.remove();
  }

  setDead(dead: boolean, respawnAt: number) {
    if (this.deathOverlay.hidden === !dead) return; // já está no estado certo, evita reiniciar o laço
    this.deathOverlay.hidden = !dead;
    if (!dead) return;
    const tick = () => {
      if (this.deathOverlay.hidden) return;
      const remaining = Math.max(0, (respawnAt - Date.now()) / 1000);
      this.respawnCountdown.textContent = `Renascendo em ${remaining.toFixed(1)} s`;
      if (remaining > 0) requestAnimationFrame(tick);
    };
    tick();
  }

  /** Próximo lugar da missão ativa nesta camada (ou o portal que leva até ele), para a bússola. */
  private questTarget(x: number, z: number, y: number) {
    const def = this.quest && !this.quest.done ? QUESTS[this.quest.id] : undefined;
    if (!def) return null;
    return questMarker(
      def,
      this.questProgress,
      this.layerId,
      x,
      z,
      (target) => this.layout.portals.find((p) => p.targetLayer === target),
      y,
    );
  }

  /** Faixa no meio do alto da tela: missão nova ou concluída. */
  private showQuestToast(tag: string, title: string, detail: string, done: boolean) {
    this.questToast.replaceChildren();
    const t = document.createElement('div');
    t.className = 'quest-toast-tag';
    t.textContent = tag;
    const h = document.createElement('div');
    h.className = 'quest-toast-title';
    h.textContent = title;
    const d = document.createElement('div');
    d.className = 'quest-toast-detail';
    d.textContent = detail;
    this.questToast.append(t, h, d);
    this.questToast.classList.toggle('done', done);
    this.questToast.hidden = false;
    clearTimeout(this.questToastTimer);
    this.questToastTimer = setTimeout(() => (this.questToast.hidden = true), 4500);
  }

  /** Painel da missão: objetivos com progresso; ao concluir mostra a recompensa e avisa no mural. */
  setQuest(q: QuestState) {
    const prev = this.quest;
    this.quest = q;
    const def = QUESTS[q.id];
    this.questProgress = def ? questProgressOf(def, q) : {};
    // Missão nova ao concluir a anterior; ao entrar (ou ao passar por um portal, que recarrega a página), a atual.
    if (!q.done && (!prev || prev.id !== q.id)) {
      this.showQuestToast(prev ? 'Nova missão' : 'Missão atual', q.title, q.description, false);
    }
    if (def && q.justMarked && !q.done) {
      const o = q.objectives[questMarkObjective(def, q.justMarked)];
      if (o) this.addKill(`${questMarkLabel(def, q.justMarked)} · ${o.label} ${o.current}/${o.target}`);
    }
    if (q.done && !this.questDone && prev) {
      this.showQuestToast('Missão concluída', q.title, `+${q.reward} Pepitas · +${q.xp} XP`, true);
    }
    const box = $('quest');
    box.hidden = false;
    box.classList.toggle('done', q.done);
    $('quest-title').textContent = q.done ? `✔ ${q.title}` : q.title;
    $('quest-desc').textContent = q.done ? '' : q.description;
    $('quest-list').replaceChildren(
      ...q.objectives.map((o) => {
        const li = document.createElement('li');
        li.className = o.current >= o.target ? 'ok' : '';
        li.textContent = `${o.label}: ${o.current}/${o.target}`;
        return li;
      }),
    );
    $('quest-reward').textContent = q.done ? 'Concluída!' : `Recompensa: ${q.reward} Pepitas · ${q.xp} XP`;
    if (q.done && !this.questDone) this.addKill(`Missão "${q.title}" concluída! +${q.reward} Pepitas · +${q.xp} XP`);
    this.questDone = q.done;
  }

  private level = 0;

  /** Barra de XP, nível no emblema, "+N XP" subindo ao lado da barra e aviso no mural ao subir de nível. */
  setXp(x: XpState) {
    const badge = $('level-badge');
    badge.textContent = String(x.level);
    $('level-text').textContent = String(x.level);
    $('xp-fill').style.width = x.span > 0 ? `${(x.into / x.span) * 100}%` : '100%';
    $('xp-text').textContent = x.span > 0 ? `${x.into} / ${x.span} XP` : 'Nível máximo';
    if (x.gained) {
      const pop = document.createElement('i');
      pop.textContent = `+${x.gained} XP`;
      $('xp-gain').append(pop);
      setTimeout(() => pop.remove(), 1400);
    }
    if (this.level && x.level > this.level) {
      badge.classList.remove('up');
      void badge.offsetWidth; // reinicia a animação
      badge.classList.add('up');
      this.addKill(`Você subiu para o nível ${x.level}!`);
    }
    this.level = x.level;
  }

  setPepitas(n: number) {
    this.pepitas.textContent = String(n);
  }

  setPlayers(n: number) {
    this.players.textContent = String(n);
  }

  setPing(ms: number) {
    this.ping.textContent = `${Math.round(ms)} ms`;
  }

  setFps(fps: number) {
    this.fps.textContent = String(Math.round(fps));
  }

  setLocked(locked: boolean) {
    this.lockHint.hidden = locked;
  }
}
