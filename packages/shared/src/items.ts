// Tipos de item do inventário, num lugar só: o servidor usa para validar e dar nome,
// o cliente para desenhar a grade (ícone, nome e pilhas). Pepitas são moeda (carteira), não item.

/** Grupo do item, para o filtro da tela de inventário. */
export type ItemCategory = 'material' | 'consumable' | 'treasure';

export const ITEM_CATEGORIES: { id: ItemCategory; name: string; icon: string }[] = [
  { id: 'material', name: 'Materiais', icon: '🪓' },
  { id: 'consumable', name: 'Consumíveis', icon: '🧪' },
  { id: 'treasure', name: 'Tesouros', icon: '💎' },
];

export interface ItemDef {
  key: string;
  category: ItemCategory;
  /** Nome em português para a interface. */
  name: string;
  description: string;
  /** Ícone do espaço do inventário (emoji). */
  icon: string;
  /** Cor de fundo do espaço, em CSS. */
  tint: string;
  /** Vários do mesmo tipo ocupam um espaço só, até `maxStack`. */
  stackable: boolean;
  /** Máximo por espaço (1 se não empilha). */
  maxStack: number;
}

export const ITEMS = {
  arco_pedra: {
    key: 'arco_pedra',
    category: 'treasure',
    name: 'Arco de Pedra',
    description: 'Arco de pedra do Rastreador. Dispara mais forte que o arco padrão.',
    icon: '🏹',
    tint: '#5b6b6e',
    stackable: false,
    maxStack: 1,
  },
  wood: {
    key: 'wood',
    category: 'material',
    name: 'Madeira',
    description: 'Tronco cortado com machado. Serve para construir.',
    icon: '🪵',
    tint: '#6b4a2b',
    stackable: true,
    maxStack: 99,
  },
  stone: {
    key: 'stone',
    category: 'material',
    name: 'Pedra',
    description: 'Bloco de rocha bruta. Serve para construir.',
    icon: '🪨',
    tint: '#5d5f63',
    stackable: true,
    maxStack: 99,
  },
  amber_shard: {
    key: 'amber_shard',
    category: 'treasure',
    name: 'Fragmento de Âmbar',
    description: 'Pedaço bruto de âmbar, ainda quente ao toque.',
    icon: '🔶',
    tint: '#8a5a14',
    stackable: true,
    maxStack: 50,
  },
  energy_tonic: {
    key: 'energy_tonic',
    category: 'consumable',
    name: 'Tônico de Energia',
    description: 'Um gole restaura energia em combate.',
    icon: '🧪',
    tint: '#2c4a85',
    stackable: true,
    maxStack: 10,
  },
  fungal_spore: {
    key: 'fungal_spore',
    category: 'material',
    name: 'Esporo Fúngico',
    description: 'Colhido nas Grutas de Fungos. Os xamãs pagam bem por eles.',
    icon: '🍄',
    tint: '#2a6a62',
    stackable: true,
    maxStack: 50,
  },
  bone_fragment: {
    key: 'bone_fragment',
    category: 'material',
    name: 'Fragmento de Osso',
    description: 'Resto de uma criatura do arquipélago. Serve de isca ou material.',
    icon: '🦴',
    tint: '#77705a',
    stackable: true,
    maxStack: 50,
  },
  cave_pearl: {
    key: 'cave_pearl',
    category: 'treasure',
    name: 'Pérola da Caverna',
    description: 'Rara e muito cobiçada pelos mercadores de todas as camadas.',
    icon: '🫧',
    tint: '#5b4a85',
    stackable: true,
    maxStack: 20,
  },
  coracao_azure: {
    key: 'coracao_azure',
    category: 'treasure',
    name: 'Coração Azure',
    description: 'Pulsa com uma luz azul fria. Ninguém sabe de onde vem.',
    icon: '💠',
    tint: '#2a5f8f',
    stackable: true,
    maxStack: 10,
  },
} satisfies Record<string, ItemDef>;

export type ItemKey = keyof typeof ITEMS;

/** Espaços na grade do inventário. */
export const INVENTORY_SLOTS = 30;

/** Definição do item, ou undefined se a chave não existe. */
export function itemDef(key: string): ItemDef | undefined {
  return (ITEMS as Record<string, ItemDef>)[key];
}

/** Nome para exibir (a própria chave se o item não existir no catálogo). */
export function itemName(key: string): string {
  return itemDef(key)?.name ?? key;
}

/** Um espaço ocupado da grade. */
export interface InventorySlot {
  key: string;
  quantity: number;
}

/** Divide as quantidades em espaços: cada pilha até `maxStack` (itens sem pilha, um por espaço). */
export function inventorySlots(items: { key: string; quantity: number }[]): InventorySlot[] {
  const slots: InventorySlot[] = [];
  for (const { key, quantity } of items) {
    const def = itemDef(key);
    const max = def ? (def.stackable ? Math.max(1, def.maxStack) : 1) : Number.MAX_SAFE_INTEGER;
    for (let left = quantity; left > 0; left -= max) slots.push({ key, quantity: Math.min(left, max) });
  }
  return slots;
}
