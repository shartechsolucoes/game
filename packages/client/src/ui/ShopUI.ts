import {
  WORLD_MAX_GUESTS,
  WORLD_PRICE,
  type ShopCatalogItem,
  type ShopInventoryItem,
  type ShopState,
  type WorldGuest,
  type WorldGuestInput,
  type WorldInfo,
  type WorldDefenseOp,
  DEFENSES,
  DEFENSE_KINDS,
  RAID_SHARE,
  VAULT_MAX,
  VAULT_PER_HOUR,
} from '@ambar/shared';

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

/** Painel de negociação com o mercador: catálogo à venda e inventário do jogador. */
export class ShopUI {
  private overlay = $('shop-overlay');
  private pepitasEl = $('shop-pepitas');
  private errorEl = $('shop-error');
  private catalogEl = $('shop-catalog');
  private inventoryEl = $('shop-inventory');
  private closeBtn = $('shop-close');
  private worldTitle = $('shop-world-title');
  private worldText = $('shop-world-text');
  private worldBtn = $<HTMLButtonElement>('shop-world-btn');
  private ownsWorld = false;
  private worldOpen = false;
  /** Convite enviado: o campo só esvazia quando o servidor aceita. */
  private inviting = '';
  /** Segundo clique confirma a compra do mundo (é o item mais caro da loja). */
  private confirming = false;

  constructor(
    private onBuy: (itemKey: string) => void,
    private onSell: (itemKey: string) => void,
    private onClose: () => void,
    private onWorld: (action: 'buy' | 'enter', layerId?: number) => void,
    private onGuest: (input: WorldGuestInput) => void,
    private onDefense: (op: WorldDefenseOp) => void,
    private onInvade: (layerId: number) => void,
  ) {
    $('shop-collect').addEventListener('click', () => this.onDefense('collect'));
    $('shop-open-world').addEventListener('click', () => this.onDefense(this.worldOpen ? 'close' : 'open'));
    const invite = $<HTMLInputElement>('shop-invite-name');
    // As letras digitadas aqui não são teclas do jogo (M abriria o mapa).
    invite.addEventListener('keydown', (e) => {
      if (e.code !== 'Escape') e.stopPropagation();
    });
    $('shop-invite').addEventListener('submit', (e) => {
      e.preventDefault();
      const name = invite.value.trim();
      if (!name) return;
      this.inviting = name;
      this.onGuest({ op: 'invite', name, build: false });
    });
    this.worldBtn.addEventListener('click', () => {
      if (this.ownsWorld) return this.onWorld('enter');
      if (!this.confirming) {
        this.confirming = true;
        this.worldBtn.textContent = `Confirmar · ${WORLD_PRICE}`;
        return;
      }
      this.worldBtn.disabled = true;
      this.onWorld('buy');
    });
    this.closeBtn.addEventListener('click', () => this.close());
  }

  get isOpen(): boolean {
    return !this.overlay.hidden;
  }

  render(state: ShopState) {
    this.overlay.hidden = false;
    this.pepitasEl.textContent = String(state.pepitas);
    this.errorEl.textContent = state.error ?? '';

    this.renderWorld(state);
    this.renderFriends(state);
    this.renderDefense(state);

    const ownedByKey = new Map(state.inventory.map((i) => [i.key, i.quantity]));
    this.catalogEl.replaceChildren(
      ...state.catalog.map((item) => this.catalogRow(item, ownedByKey.get(item.key) ?? 0)),
    );

    if (state.inventory.length === 0) {
      const empty = document.createElement('li');
      empty.className = 'shop-empty';
      empty.textContent = 'Você ainda não tem itens.';
      this.inventoryEl.replaceChildren(empty);
    } else {
      this.inventoryEl.replaceChildren(...state.inventory.map((i) => this.inventoryRow(i, state.catalog)));
    }
  }

  private renderWorld({ world, pepitas }: ShopState) {
    this.ownsWorld = world !== null;
    this.confirming = false;
    this.worldTitle.textContent = world?.name ?? 'Seu próprio mundo';
    if (world) {
      this.worldText.textContent = 'O portal ao lado também leva para lá. Dentro dele, F2 abre o modo construtor.';
      this.worldBtn.textContent = 'Entrar';
      this.worldBtn.disabled = false;
      return;
    }
    const missing = WORLD_PRICE - pepitas;
    this.worldText.textContent =
      'Uma ilha só sua, com um portal, para construir como quiser.' +
      (missing > 0 ? ` Faltam ${missing} pepitas: conclua missões para juntar.` : '');
    this.worldBtn.textContent = `Comprar · ${WORLD_PRICE}`;
    this.worldBtn.disabled = missing > 0;
  }

  private renderDefense({ defense: d, targets, pepitas }: ShopState) {
    $('shop-defense').hidden = !d;
    if (d) {
      this.worldOpen = d.open;
      const shield = Math.ceil(d.shieldMs / 60_000);
      $('shop-defense-note').textContent = d.invader
        ? `${d.invader} está invadindo agora!`
        : shield > 0
          ? `Escudo por ${shield >= 60 ? `${Math.floor(shield / 60)} h ${shield % 60}` : shield} min`
          : d.open
            ? 'Aberto a invasões'
            : 'Fechado';
      $('shop-vault').textContent = `Cofre: ${d.vault} de ${VAULT_MAX} pepitas`;
      $('shop-vault-text').textContent =
        (d.open
          ? `Rende ${VAULT_PER_HOUR} por hora. Quem invadir pode levar ${RAID_SHARE * 100}%: recolha e defenda.`
          : `Abra o mundo para o cofre render ${VAULT_PER_HOUR} pepitas por hora. Outros poderão invadir.`) +
        (d.lastRaid ? ` Última invasão: ${d.lastRaid}` : '');
      $<HTMLButtonElement>('shop-collect').disabled = d.vault <= 0;
      $('shop-open-world').textContent = d.open ? 'Fechar mundo' : 'Abrir mundo';
      $('shop-defenses').replaceChildren(
        ...DEFENSE_KINDS.map((kind) => {
          const def = DEFENSES[kind];
          const note = kind === 'torre' ? 'Atira de longe no invasor.' : 'Persegue e golpeia o invasor.';
          const full = d[kind] >= def.max;
          return this.row(
            `${def.plural}: ${d[kind]} de ${def.max}`,
            `${note} Posicione com F2, aba Defesas.`,
            full ? 'Máximo' : `Comprar · ${def.price}`,
            () => this.onDefense(kind),
            full || pepitas < def.price,
          );
        }),
      );
    }
    $('shop-targets').hidden = targets.length === 0;
    $('shop-target-list').replaceChildren(
      ...targets.map((t) =>
        this.row(t.name, `Cofre com ${t.vault} pepitas`, 'Invadir', () => this.onInvade(t.layerId)),
      ),
    );
  }

  private row(title: string, text: string, action: string, onClick: () => void, disabled = false): HTMLLIElement {
    const li = document.createElement('li');
    li.className = 'shop-item';
    const info = document.createElement('div');
    info.className = 'shop-item-info';
    const strong = document.createElement('strong');
    strong.textContent = title;
    const small = document.createElement('small');
    small.textContent = text;
    info.append(strong, small);
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'shop-buy';
    button.textContent = action;
    button.disabled = disabled;
    button.addEventListener('click', onClick);
    li.append(info, button);
    return li;
  }

  private renderFriends({ world, guests, visits, error }: ShopState) {
    if (this.inviting && !error) $<HTMLInputElement>('shop-invite-name').value = '';
    this.inviting = '';
    $('shop-friends').hidden = !world;
    $('shop-guest-count').textContent = `${guests.length} de ${WORLD_MAX_GUESTS}`;
    $('shop-guests').replaceChildren(...guests.map((g) => this.guestRow(g)));
    $('shop-visits').hidden = visits.length === 0;
    $('shop-visit-list').replaceChildren(...visits.map((w) => this.visitRow(w)));
  }

  private guestRow({ name, build }: WorldGuest): HTMLLIElement {
    const li = document.createElement('li');
    li.className = 'shop-item';
    const info = document.createElement('div');
    info.className = 'shop-item-info';
    info.textContent = name;
    const label = document.createElement('label');
    label.className = 'shop-build';
    const box = document.createElement('input');
    box.type = 'checkbox';
    box.checked = build;
    box.addEventListener('change', () => this.onGuest({ op: 'build', name, build: box.checked }));
    label.append(box, 'Pode construir');
    const remove = document.createElement('button');
    remove.type = 'button';
    remove.className = 'shop-sell';
    remove.textContent = 'Tirar';
    remove.addEventListener('click', () => this.onGuest({ op: 'remove', name, build: false }));
    li.append(info, label, remove);
    return li;
  }

  private visitRow({ name, layerId }: WorldInfo): HTMLLIElement {
    const li = document.createElement('li');
    li.className = 'shop-item';
    const info = document.createElement('div');
    info.className = 'shop-item-info';
    info.textContent = name;
    const enter = document.createElement('button');
    enter.type = 'button';
    enter.className = 'shop-buy';
    enter.textContent = 'Entrar';
    enter.addEventListener('click', () => this.onWorld('enter', layerId));
    li.append(info, enter);
    return li;
  }

  close() {
    if (this.overlay.hidden) return;
    this.overlay.hidden = true;
    this.onClose();
  }

  private catalogRow(item: ShopCatalogItem, owned: number): HTMLLIElement {
    const li = document.createElement('li');
    li.className = 'shop-item';

    const info = document.createElement('div');
    info.className = 'shop-item-info';
    const title = document.createElement('strong');
    title.textContent = item.name;
    const desc = document.createElement('small');
    desc.textContent = item.description;
    info.append(title, desc);
    if (owned > 0) {
      const ownedEl = document.createElement('span');
      ownedEl.className = 'shop-owned';
      ownedEl.textContent = `Você tem: ${owned}`;
      info.append(ownedEl);
    }

    const buy = document.createElement('button');
    buy.type = 'button';
    buy.className = 'shop-buy';
    buy.textContent = `Comprar · ${item.buyPrice}`;
    buy.addEventListener('click', () => this.onBuy(item.key));

    li.append(info, buy);
    return li;
  }

  private inventoryRow(inv: ShopInventoryItem, catalog: ShopCatalogItem[]): HTMLLIElement {
    const def = catalog.find((c) => c.key === inv.key);
    const li = document.createElement('li');
    li.className = 'shop-item';

    const info = document.createElement('div');
    info.className = 'shop-item-info';
    const title = document.createElement('strong');
    title.textContent = def?.name ?? inv.key;
    const qty = document.createElement('span');
    qty.className = 'shop-owned';
    qty.textContent = `Quantidade: ${inv.quantity}`;
    info.append(title, qty);

    const sell = document.createElement('button');
    sell.type = 'button';
    sell.className = 'shop-sell';
    sell.textContent = `Vender · ${def?.sellPrice ?? '?'}`;
    sell.addEventListener('click', () => this.onSell(inv.key));

    li.append(info, sell);
    return li;
  }
}
