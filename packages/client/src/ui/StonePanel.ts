// Painel das obras de pedra do editor (Ponte de pedra e Escada de pedra): opções, resumo da prévia, resultado da
// conferência da travessia e os botões Gravar / Cancelar. Com o mouse preso, segure Alt para clicar; Enter grava e
// Backspace cancela.
import type { StoneView } from '../game/StoneTools.ts';
import type { BridgeMaterial, BridgeOptions, StairsOptions } from '@ambar/shared';
import {
  STONE_HALF_WIDTH_MAX,
  STONE_HALF_WIDTH_MIN,
  STONE_RISE_MAX,
  STONE_RISE_MIN,
  WOOD_HUMP_MAX,
} from '@ambar/shared';

const MATERIAL_LABELS: Record<BridgeMaterial, string> = { stone: 'Pedra', wood: 'Madeira', rope: 'Suspensa' };
const BRIDGE_TITLES: Record<BridgeMaterial, string> = {
  stone: 'Ponte de pedra',
  wood: 'Ponte de madeira',
  rope: 'Ponte suspensa',
};

type Patch = Partial<BridgeOptions & StairsOptions>;

const CSS = `
.stone-panel { position: fixed; right: 16px; top: 50%; transform: translateY(-50%); width: 260px; padding: 12px 14px;
  display: flex; flex-direction: column; gap: 8px; z-index: 30; font-size: 13px; pointer-events: auto; }
.stone-panel[hidden] { display: none; }
.stone-panel h3 { margin: 0; font-size: 15px; }
.stone-panel label { display: flex; flex-direction: column; gap: 2px; }
.stone-panel label.check { flex-direction: row; align-items: center; gap: 6px; }
.stone-panel input[type=range] { width: 100%; }
.stone-panel .stone-info { opacity: .85; line-height: 1.35; }
.stone-panel .stone-check { line-height: 1.35; }
.stone-panel .stone-check.ok { color: #8df09a; }
.stone-panel .stone-check.bad { color: #ff8a7a; }
.stone-panel .stone-buttons { display: flex; gap: 8px; }
.stone-panel .stone-buttons button { flex: 1; padding: 6px 8px; cursor: pointer; }
.stone-panel .stone-keys { opacity: .6; font-size: 11px; }
.stone-panel .stone-material { display: flex; gap: 4px; }
.stone-panel .stone-material button { flex: 1; padding: 4px 6px; cursor: pointer; }
.stone-panel .stone-material button.on { outline: 2px solid #f0c36a; }
`;

export class StonePanel {
  private el = document.createElement('aside');

  constructor(
    private onChange: (patch: Patch) => void,
    private onConfirm: () => void,
    private onCancel: () => void,
  ) {
    const style = document.createElement('style');
    style.textContent = CSS;
    document.head.append(style);
    this.el.className = 'stone-panel frame panel';
    this.el.hidden = true;
    // Cliques no painel não chegam ao jogo (nem colocam nada no mapa).
    for (const ev of ['click', 'mousedown', 'mouseup', 'wheel'] as const)
      this.el.addEventListener(ev, (e) => e.stopPropagation());
    document.body.append(this.el);
  }

  get open(): boolean {
    return !this.el.hidden;
  }

  render(view: StoneView | null) {
    this.el.hidden = !view;
    if (!view) return;
    const bridge = view.kind === 'bridge';
    const o = bridge ? view.bridge : view.stairs;
    const parts: HTMLElement[] = [];
    const title = document.createElement('h3');
    const material = view.bridge.material;
    title.textContent = bridge ? BRIDGE_TITLES[material] : 'Escada de pedra';
    parts.push(title);
    if (bridge) {
      const row = document.createElement('div');
      row.className = 'stone-material';
      for (const m of Object.keys(MATERIAL_LABELS) as BridgeMaterial[]) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.textContent = MATERIAL_LABELS[m];
        btn.className = m === material ? 'on' : '';
        btn.addEventListener('click', () => this.onChange({ material: m }));
        row.append(btn);
      }
      parts.push(row);
    }
    parts.push(
      this.range('Largura', o.halfWidth * 2, STONE_HALF_WIDTH_MIN * 2, STONE_HALF_WIDTH_MAX * 2, 0.2, 'm', (v) => ({
        halfWidth: v / 2,
      })),
    );
    if (bridge) {
      if (material !== 'rope')
        parts.push(
          this.range(
            'Altura do arco',
            view.bridge.hump,
            0,
            material === 'stone' ? 8 : WOOD_HUMP_MAX,
            0.25,
            'm',
            (v) => ({
              hump: v,
            }),
          ),
        );
      if (material === 'stone') {
        parts.push(this.check('Pilares até o fundo', view.bridge.pillars, (v) => ({ pillars: v })));
        parts.push(this.check('Mureta nas beiras', view.bridge.parapet, (v) => ({ parapet: v })));
      } else if (material === 'wood') {
        parts.push(this.check('Pernas até o chão', view.bridge.pillars, (v) => ({ pillars: v })));
        parts.push(this.check('Postes e corda nas beiras', view.bridge.parapet, (v) => ({ parapet: v })));
      }
    } else {
      parts.push(
        this.range('Altura do degrau', view.stairs.rise, STONE_RISE_MIN, STONE_RISE_MAX, 0.05, 'm', (v) => ({
          rise: v,
        })),
      );
      parts.push(this.check('Meio-fio nas beiras', view.stairs.borders, (v) => ({ borders: v })));
    }
    const info = document.createElement('div');
    info.className = 'stone-info';
    info.textContent = view.info;
    parts.push(info);
    if (view.check) {
      const c = document.createElement('div');
      c.className = `stone-check${view.ok === true ? ' ok' : view.ok === false ? ' bad' : ''}`;
      c.textContent = view.check;
      parts.push(c);
    }
    const buttons = document.createElement('div');
    buttons.className = 'stone-buttons';
    const ok = document.createElement('button');
    ok.type = 'button';
    ok.textContent = 'Gravar';
    ok.disabled = view.stage !== 'ready';
    ok.addEventListener('click', () => this.onConfirm());
    const cancel = document.createElement('button');
    cancel.type = 'button';
    cancel.className = 'danger';
    cancel.textContent = 'Cancelar';
    cancel.addEventListener('click', () => this.onCancel());
    buttons.append(ok, cancel);
    parts.push(buttons);
    const keys = document.createElement('div');
    keys.className = 'stone-keys';
    keys.textContent = 'Segure Alt para usar o painel · Enter grava · Backspace cancela · Ctrl+Z desfaz a última obra';
    parts.push(keys);
    this.el.replaceChildren(...parts);
  }

  private range(
    label: string,
    value: number,
    min: number,
    max: number,
    step: number,
    unit: string,
    patch: (v: number) => Patch,
  ): HTMLElement {
    const wrap = document.createElement('label');
    const text = document.createElement('span');
    const show = (v: number) => (text.textContent = `${label}: ${v.toFixed(2).replace('.', ',')} ${unit}`);
    show(value);
    const input = document.createElement('input');
    input.type = 'range';
    input.min = String(min);
    input.max = String(max);
    input.step = String(step);
    input.value = String(value);
    input.addEventListener('input', () => show(Number(input.value)));
    // Só ao soltar: cada mudança refaz a prévia e confere a travessia.
    input.addEventListener('change', () => this.onChange(patch(Number(input.value))));
    wrap.append(text, input);
    return wrap;
  }

  private check(label: string, value: boolean, patch: (v: boolean) => Patch): HTMLElement {
    const wrap = document.createElement('label');
    wrap.className = 'check';
    const input = document.createElement('input');
    input.type = 'checkbox';
    input.checked = value;
    input.addEventListener('change', () => this.onChange(patch(input.checked)));
    const text = document.createElement('span');
    text.textContent = label;
    wrap.append(input, text);
    return wrap;
  }
}
