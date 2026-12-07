import { DEFAULT_SETTINGS, type GameSettings } from '../game/Settings.ts';

type Key = keyof GameSettings;

interface SliderDef {
  key: Key;
  label: string;
  min: number;
  max: number;
  step: number;
  format: (v: number) => string;
}

const SLIDERS: SliderDef[] = [
  { key: 'resolution', label: 'Resolução', min: 0.5, max: 1, step: 0.05, format: (v) => `${Math.round(v * 100)}%` },
  {
    key: 'viewDistance',
    label: 'Distância de visão',
    min: 0.5,
    max: 1.5,
    step: 0.1,
    format: (v) => `${Math.round(v * 100)}%`,
  },
  { key: 'volume', label: 'Volume', min: 0, max: 1, step: 0.05, format: (v) => `${Math.round(v * 100)}%` },
  { key: 'fov', label: 'Campo de visão', min: 55, max: 100, step: 1, format: (v) => `${v}°` },
  {
    key: 'sensitivity',
    label: 'Sensibilidade do mouse',
    min: 0.3,
    max: 2.5,
    step: 0.05,
    format: (v) => `${v.toFixed(2)}×`,
  },
];

const TOGGLES: { key: Key; label: string }[] = [
  { key: 'glow', label: 'Brilho dos cristais (bloom)' },
  { key: 'shadows', label: 'Sombras' },
  { key: 'godRays', label: 'Raios de sol' },
  { key: 'showStats', label: 'Mostrar ping e FPS' },
];

/** Menu de configurações (F10). Alterações valem na hora e ficam salvas no navegador. */
export class SettingsMenu {
  private root = document.createElement('div');
  private refreshers: (() => void)[] = [];

  constructor(
    private settings: GameSettings,
    private onChange: (s: GameSettings) => void,
    private onClose: () => void,
    private onOpen: () => void,
  ) {
    this.root.className = 'settings-overlay';
    this.root.hidden = true;
    this.root.addEventListener('click', (e) => {
      if (e.target === this.root) this.onClose();
    });

    const panel = document.createElement('div');
    panel.className = 'settings-panel frame panel';
    panel.innerHTML = '<h2>Configurações</h2>';

    for (const def of SLIDERS) panel.append(this.slider(def));
    for (const t of TOGGLES) panel.append(this.toggle(t.key, t.label));

    const fs = document.createElement('button');
    fs.type = 'button';
    fs.className = 'settings-btn';
    fs.textContent = 'Tela cheia';
    fs.addEventListener('click', () => {
      if (document.fullscreenElement) void document.exitFullscreen();
      else void document.documentElement.requestFullscreen();
    });

    const reset = document.createElement('button');
    reset.type = 'button';
    reset.className = 'settings-btn';
    reset.textContent = 'Restaurar padrão';
    reset.addEventListener('click', () => {
      Object.assign(this.settings, DEFAULT_SETTINGS);
      this.refreshers.forEach((r) => r());
      this.onChange(this.settings);
    });

    const close = document.createElement('button');
    close.type = 'button';
    close.className = 'settings-btn primary';
    close.textContent = 'Fechar';
    close.addEventListener('click', () => this.onClose());

    const row = document.createElement('div');
    row.className = 'settings-actions';
    row.append(fs, reset, close);
    panel.append(row);

    this.root.append(panel);
    document.body.append(this.root);

    // Botão de engrenagem sempre visível (com o mouse travado, solte-o com Esc para clicar).
    const gear = document.createElement('button');
    gear.type = 'button';
    gear.className = 'settings-gear';
    gear.title = 'Configurações (F10)';
    gear.setAttribute('aria-label', 'Configurações');
    gear.textContent = '⚙';
    gear.addEventListener('click', () => (this.isOpen ? this.onClose() : this.onOpen()));
    document.body.append(gear);
  }

  /** Relê os valores do objeto de configurações (depois de carregar as do jogador). */
  refresh() {
    this.refreshers.forEach((r) => r());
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

  private slider(def: SliderDef) {
    const row = document.createElement('label');
    row.className = 'settings-row';
    const name = document.createElement('span');
    name.textContent = def.label;
    const value = document.createElement('output');
    const input = document.createElement('input');
    input.type = 'range';
    input.min = String(def.min);
    input.max = String(def.max);
    input.step = String(def.step);
    const refresh = () => {
      const v = this.settings[def.key] as number;
      input.value = String(v);
      value.textContent = def.format(v);
    };
    input.addEventListener('input', () => {
      (this.settings[def.key] as number) = Number(input.value);
      value.textContent = def.format(Number(input.value));
      this.onChange(this.settings);
    });
    this.refreshers.push(refresh);
    refresh();
    row.append(name, input, value);
    return row;
  }

  private toggle(key: Key, label: string) {
    const row = document.createElement('label');
    row.className = 'settings-row toggle';
    const name = document.createElement('span');
    name.textContent = label;
    const input = document.createElement('input');
    input.type = 'checkbox';
    const refresh = () => (input.checked = this.settings[key] as boolean);
    input.addEventListener('change', () => {
      (this.settings[key] as boolean) = input.checked;
      this.onChange(this.settings);
    });
    this.refreshers.push(refresh);
    refresh();
    row.append(name, input);
    return row;
  }
}
