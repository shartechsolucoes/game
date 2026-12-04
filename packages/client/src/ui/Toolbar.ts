export type ToolId = 'rock' | 'axe' | 'pick' | 'hammer' | 'select';

const TOOLS: { id: ToolId; label: string; key: string; hint: string }[] = [
  { id: 'rock', label: 'Pedra', key: '4', hint: 'Arma: arremessa uma pedra' },
  { id: 'axe', label: 'Machado', key: '5', hint: 'Corta árvores e golpeia de perto' },
  { id: 'pick', label: 'Picareta', key: '6', hint: 'Minera' },
  { id: 'hammer', label: 'Martelo', key: '7', hint: 'Constrói e conserta' },
  { id: 'select', label: 'Selecionar', key: '8', hint: 'Mãos livres: o clique não faz nada' },
];

/** Barra de ferramentas (pedra, machado, picareta, martelo, mãos livres): a selecionada define o que o clique esquerdo faz. */
export class Toolbar {
  current: ToolId = 'rock';
  private buttons = new Map<ToolId, HTMLButtonElement>();

  constructor(private onChange: (tool: ToolId) => void) {
    const bar = document.getElementById('toolbar') as HTMLElement;
    for (const t of TOOLS) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'tool-slot frame panel';
      b.title = t.hint;
      b.innerHTML = `<span class="key">${t.key}</span><span class="name">${t.label}</span>`;
      // Não rouba o foco do jogo nem dispara o clique no canvas.
      b.addEventListener('mousedown', (e) => e.stopPropagation());
      b.addEventListener('click', () => this.select(t.id));
      bar.append(b);
      this.buttons.set(t.id, b);
    }
    this.refresh();
  }

  select(tool: ToolId) {
    this.current = tool;
    this.refresh();
    this.onChange(tool);
  }

  /** Passa para a ferramenta seguinte (1) ou anterior (-1), dando a volta. */
  cycle(step: number) {
    const i = TOOLS.findIndex((t) => t.id === this.current);
    this.select(TOOLS[(i + step + TOOLS.length) % TOOLS.length].id);
  }

  /** Seleciona pela tecla (4 a 8). Devolve true se a tecla era de uma ferramenta. */
  selectByKey(key: string): boolean {
    const t = TOOLS.find((o) => o.key === key);
    if (t) this.select(t.id);
    return !!t;
  }

  private refresh() {
    for (const [id, b] of this.buttons) b.classList.toggle('active', id === this.current);
  }
}
