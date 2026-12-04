// Ícones de traço único (24×24, cor do texto) da tela de inventário: itens, categorias e equipamento.
// Mesmo estilo do HUD violeta: linha clara, sem preenchimento.

const PATHS: Record<string, string> = {
  // Itens (chave = ITEMS do shared)
  wood: 'M4 15l11-8a3 3 0 0 1 4 4L8 19a3 3 0 0 1-4-4z M16.5 9.5a1.2 1.2 0 1 0 0.01 0 M7 13l2 2',
  stone: 'M5 16l2-7 5-3 6 3 2 6-4 4H8z M9 10l3 2 4-1 M12 12v6',
  amber_shard: 'M12 3l6 6-6 12-6-12z M6 9h12 M9 9l3 12 3-12',
  energy_tonic: 'M10 3h4 M10.5 3v5L6 17a3 3 0 0 0 2.7 4h6.6A3 3 0 0 0 18 17l-4.5-9V3 M8 14h8',
  fungal_spore: 'M4 12a8 7 0 0 1 16 0z M10 12v6a2 2 0 0 0 4 0v-6 M9 8.5h.01 M14 7.5h.01',
  bone_fragment: 'M8 8l8 8 M8 8a2 2 0 1 1-2-3 2 2 0 1 1 3 2 M16 16a2 2 0 1 1 2 3 2 2 0 1 1-3-2',
  cave_pearl: 'M5 13a7 7 0 1 0 14 0a7 7 0 1 0-14 0 M9 11a3 3 0 0 1 3-3',
  coracao_azure: 'M12 20l-7-7a4.5 4.5 0 0 1 7-5.5A4.5 4.5 0 0 1 19 13z M12 10l-1.5 3h3L12 16',
  // Categorias
  all: 'M4 4h6v6H4z M14 4h6v6h-6z M4 14h6v6H4z M14 14h6v6h-6z',
  material: 'M14 4l6 6-3 3-6-6z M11 7L4 19l1 1 12-7',
  consumable: 'M10 3h4 M10.5 3v5L6 17a3 3 0 0 0 2.7 4h6.6A3 3 0 0 0 18 17l-4.5-9V3',
  treasure: 'M6 4h12l3 5-9 11L3 9z M3 9h18 M9 4l3 16 3-16',
  // Equipamento
  weapon: 'M14 4h6v6L9 21l-3-3z M5 15l4 4 M4 20l2-2',
  offhand: 'M5 4c9 2 13 6 15 15 M5 4l14 15 M3 20l4-4',
  head: 'M5 15a7 7 0 0 1 14 0v2H5z M12 8V5 M9 17v-3h6v3',
  armor: 'M7 4l5 2 5-2 3 4-3 3v9H7v-9L4 8z M12 6v14',
  gloves: 'M8 21v-6L5 11l2-1 2 2V5a1.5 1.5 0 0 1 3 0v5V4a1.5 1.5 0 0 1 3 0v6-4a1.5 1.5 0 0 1 3 0v9l-2 6z',
  boots: 'M8 3h5v10l6 3v4H5v-4l3-2z M8 17h11',
  pocket: 'M5 7h14l-1 13H6z M9 7V5a3 3 0 0 1 6 0v2 M9 12h6',
  close: 'M6 6l12 12 M18 6L6 18',
};

/** SVG de um ícone de traço; `fallback` (ex.: emoji) quando não há desenho para a chave. */
export function lineIcon(key: string, className = 'inv-svg', fallback = '?'): HTMLElement | SVGSVGElement {
  const d = PATHS[key];
  if (!d) {
    const span = document.createElement('span');
    span.className = `${className} inv-emoji`;
    span.textContent = fallback;
    return span;
  }
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('class', className);
  svg.setAttribute('aria-hidden', 'true');
  const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  path.setAttribute('d', d);
  svg.append(path);
  return svg;
}
