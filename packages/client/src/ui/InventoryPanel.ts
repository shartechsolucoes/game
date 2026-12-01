import type { InventoryState } from '@ambar/shared';

/** Janela do inventário (tecla I): lista os itens do jogador com a quantidade. */
export class InventoryPanel {
  private root = document.getElementById('inventory') as HTMLElement;
  private grid = document.getElementById('inventory-grid') as HTMLElement;

  constructor(private onClose: () => void) {
    this.root.addEventListener('click', () => this.onClose());
    this.root.querySelector('.inventory-box')?.addEventListener('click', (e) => e.stopPropagation());
  }

  get isOpen() {
    return !this.root.hidden;
  }

  open() {
    this.root.hidden = false;
  }

  close() {
    this.root.hidden = true;
  }

  render(state: InventoryState) {
    if (state.items.length === 0) {
      const empty = document.createElement('p');
      empty.className = 'inventory-empty';
      empty.textContent = 'Vazio. Derrube árvores para conseguir madeira.';
      this.grid.replaceChildren(empty);
      return;
    }
    this.grid.replaceChildren(
      ...state.items.map((i) => {
        const cell = document.createElement('div');
        cell.className = 'inventory-item frame panel';
        cell.innerHTML = '<span class="inv-name"></span><span class="inv-qty"></span>';
        (cell.querySelector('.inv-name') as HTMLElement).textContent = i.name;
        (cell.querySelector('.inv-qty') as HTMLElement).textContent = `x${i.quantity}`;
        return cell;
      }),
    );
  }
}
