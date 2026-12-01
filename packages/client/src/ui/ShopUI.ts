import type { ShopCatalogItem, ShopInventoryItem, ShopState } from '@ambar/shared';

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

/** Painel de negociação com o mercador: catálogo à venda e inventário do jogador. */
export class ShopUI {
  private overlay = $('shop-overlay');
  private pepitasEl = $('shop-pepitas');
  private errorEl = $('shop-error');
  private catalogEl = $('shop-catalog');
  private inventoryEl = $('shop-inventory');
  private closeBtn = $('shop-close');

  constructor(
    private onBuy: (itemKey: string) => void,
    private onSell: (itemKey: string) => void,
    private onClose: () => void,
  ) {
    this.closeBtn.addEventListener('click', () => this.close());
  }

  get isOpen(): boolean {
    return !this.overlay.hidden;
  }

  render(state: ShopState) {
    this.overlay.hidden = false;
    this.pepitasEl.textContent = String(state.pepitas);
    this.errorEl.textContent = state.error ?? '';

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
