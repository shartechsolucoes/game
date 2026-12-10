import { skyClock } from '../game/Sky.ts';

const SVG = 'http://www.w3.org/2000/svg';
/** Mostrador: horizonte em (CX, HORIZON) e raio da órbita desenhada. */
const CX = 100;
const HORIZON = 64;
const ORBIT_R = 54;
/** Raio dos astros no mostrador: sol, Lua Prata (grande) e Lua de Âmbar (pequena), como no céu. */
const BODY_R = [8, 7, 4.5] as const;
/** Atualizações por segundo (a hora do jogo anda ~1 min a cada 1,25 s reais). */
const RATE_MS = 250;
const MOON_NAMES = ['Lua Prata', 'Lua de Âmbar'] as const;

/** Cor do céu do mostrador: noite, entardecer e dia (a mesma ideia do horizonte em Sky.ts). */
const NIGHT = [14, 22, 52];
const DUSK = [150, 78, 92];
const DAY = [96, 162, 214];

const smooth = (a: number, b: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

function el<K extends keyof SVGElementTagNameMap>(tag: K, attrs: Record<string, string | number>) {
  const e = document.createElementNS(SVG, tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, String(v));
  return e;
}

/** Período do dia pela hora do jogo. */
function periodName(hour: number): string {
  if (hour < 5) return 'Madrugada';
  if (hour < 7) return 'Amanhecer';
  if (hour < 12) return 'Manhã';
  if (hour < 17) return 'Tarde';
  if (hour < 19) return 'Entardecer';
  return 'Noite';
}

/** Nome da fase pela parte iluminada (0–1) e se a lua está crescendo. */
function phaseName(lit: number, waxing: boolean): string {
  if (lit < 0.04) return 'nova';
  if (lit > 0.96) return 'cheia';
  if (Math.abs(lit - 0.5) < 0.06) return waxing ? 'quarto crescente' : 'quarto minguante';
  if (lit < 0.5) return waxing ? 'crescente' : 'minguante';
  return waxing ? 'gibosa crescente' : 'gibosa minguante';
}

/**
 * Parte acesa de um disco de raio r centrado na origem: borda do lado direito e a linha da sombra (meia elipse).
 * Minguante é a mesma forma espelhada (feito com `scale(-1, 1)` por quem chama).
 */
function litPath(r: number, lit: number): string {
  const rx = Math.abs(1 - 2 * lit) * r;
  const sweep = lit > 0.5 ? 1 : 0;
  return `M0 ${-r} A${r} ${r} 0 0 1 0 ${r} A${rx.toFixed(2)} ${r} 0 0 ${sweep} 0 ${-r} Z`;
}

/**
 * Relógio do céu no HUD (só onde há ciclo de dia e noite, a Camada 1): meia órbita sobre o horizonte com o sol e as
 * duas luas no lugar e na fase em que estão, a hora do jogo e o período do dia.
 */
export class DayClock {
  private root: HTMLElement;
  private sky: SVGRectElement;
  private glow: SVGPathElement;
  private bodies: SVGGElement[] = [];
  private moonLit: SVGPathElement[] = [];
  private time: HTMLElement;
  private period: HTMLElement;
  private moonsText: HTMLElement;
  private lastText = '';

  constructor(root: HTMLElement) {
    this.root = root;
    const svg = el('svg', {
      viewBox: `${CX - ORBIT_R - 14} 0 ${2 * (ORBIT_R + 14)} ${HORIZON + 4}`,
      class: 'day-clock-dial',
      'aria-hidden': 'true',
    });
    const defs = el('defs', {});
    const clip = el('clipPath', { id: 'day-clock-clip' });
    clip.append(el('path', { d: this.dome(ORBIT_R + 12) }));
    // Brilho do entardecer: laranja rente ao horizonte, sumindo para cima.
    const dusk = el('linearGradient', { id: 'day-clock-dusk', x1: 0, y1: 1, x2: 0, y2: 0 });
    dusk.append(
      el('stop', { offset: 0, 'stop-color': '#ff8a4a', 'stop-opacity': 0.9 }),
      el('stop', { offset: 0.6, 'stop-color': '#ff8a4a', 'stop-opacity': 0 }),
    );
    defs.append(clip, dusk);
    svg.append(defs);

    const sky = el('g', { 'clip-path': 'url(#day-clock-clip)' });
    this.sky = el('rect', { x: 0, y: 0, width: 200, height: HORIZON });
    this.glow = el('path', { d: this.dome(ORBIT_R + 12), class: 'day-clock-glow' });
    sky.append(this.sky, this.glow);
    // Marcas das horas: nascer, meio do dia e pôr (6, 12, 18 h do sol).
    for (const t of [0, 0.125, 0.25, 0.375, 0.5]) {
      const a = t * Math.PI * 2;
      const c = -Math.cos(a);
      const s = Math.sin(a);
      sky.append(
        el('line', {
          x1: CX + c * (ORBIT_R - 3),
          y1: HORIZON - s * (ORBIT_R - 3),
          x2: CX + c * (ORBIT_R + 3),
          y2: HORIZON - s * (ORBIT_R + 3),
          class: 'day-clock-tick',
        }),
      );
    }
    sky.append(el('path', { d: this.dome(ORBIT_R, false), class: 'day-clock-orbit' }));

    // Astros: sol, Lua Prata e Lua de Âmbar; a pequena vai por cima para não sumir atrás da grande.
    const sun = el('g', { class: 'day-clock-sun' });
    sun.append(el('circle', { r: BODY_R[0] + 4, class: 'halo' }), el('circle', { r: BODY_R[0] }));
    this.bodies.push(sun);
    (['silver', 'amber'] as const).forEach((kind, i) => {
      const g = el('g', { class: `day-clock-moon ${kind}` });
      const r = BODY_R[i + 1];
      const lit = el('path', { d: litPath(r, 1), class: 'lit' });
      g.append(el('circle', { r, class: 'dark' }), lit, el('title', {}));
      g.lastElementChild!.textContent = MOON_NAMES[i];
      this.moonLit.push(lit);
      this.bodies.push(g);
    });
    sky.append(this.bodies[0], this.bodies[1], this.bodies[2]);
    svg.append(
      sky,
      el('line', {
        x1: CX - ORBIT_R - 12,
        y1: HORIZON,
        x2: CX + ORBIT_R + 12,
        y2: HORIZON,
        class: 'day-clock-horizon',
      }),
    );

    const text = document.createElement('div');
    text.className = 'day-clock-text';
    this.time = document.createElement('strong');
    this.period = document.createElement('span');
    text.append(this.time, this.period);
    this.moonsText = document.createElement('div');
    this.moonsText.className = 'day-clock-moons';
    root.replaceChildren(svg, text, this.moonsText);

    this.update();
    setInterval(() => this.update(), RATE_MS);
  }

  /** Meia circunferência sobre o horizonte (fechada pela linha do horizonte, se `closed`). */
  private dome(r: number, closed = true): string {
    const d = `M${CX - r} ${HORIZON} A${r} ${r} 0 0 1 ${CX + r} ${HORIZON}`;
    return closed ? `${d} Z` : d;
  }

  private update() {
    const c = skyClock();
    this.root.hidden = !c.active;
    if (!c.active) return;
    // Sol ou lua no mostrador (hud-pedra.css).
    this.root.dataset.noite = c.sunY < 0 ? '1' : '0';

    // Cor do céu do mostrador pela altura do sol.
    const day = smooth(-0.16, 0.12, c.sunY);
    const dusk = 1 - smooth(0, 0.32, Math.abs(c.sunY + 0.02));
    const col = NIGHT.map((n, i) => {
      const v = n + (DAY[i] - n) * day;
      return Math.round(v + (DUSK[i] - v) * dusk * 0.6);
    });
    this.sky.setAttribute('fill', `rgb(${col.join(',')})`);
    this.glow.style.opacity = (dusk * 0.8).toFixed(2);

    c.turns.forEach((t, i) => {
      const a = t * Math.PI * 2;
      const x = CX - Math.cos(a) * ORBIT_R;
      const y = HORIZON - Math.sin(a) * ORBIT_R;
      const g = this.bodies[i];
      g.setAttribute('transform', `translate(${x.toFixed(1)} ${y.toFixed(1)})`);
      // Some devagar ao passar do horizonte (a parte de baixo já é cortada).
      g.style.opacity = smooth(-0.18, 0.02, Math.sin(a)).toFixed(2);
    });

    const phases = c.moonLit.map((lit, i) => {
      // Crescente quando a lua anda atrás do sol menos de meia volta.
      const behind = (((c.turns[i + 1] - c.turns[0]) % 1) + 1) % 1;
      const waxing = behind < 0.5;
      const path = this.moonLit[i];
      path.setAttribute('d', litPath(BODY_R[i + 1], lit));
      path.setAttribute('transform', waxing ? '' : 'scale(-1 1)');
      return `${MOON_NAMES[i]} ${phaseName(lit, waxing)}`;
    });

    const minutes = Math.floor(c.hour * 60) % (24 * 60);
    const hh = String(Math.floor(minutes / 60)).padStart(2, '0');
    const mm = String(minutes % 60).padStart(2, '0');
    const label = `${hh}:${mm}|${periodName(c.hour)}|${phases.join(' · ')}`;
    if (label === this.lastText) return;
    this.lastText = label;
    this.time.textContent = `${hh}:${mm}`;
    this.period.textContent = periodName(c.hour);
    this.moonsText.textContent = phases.join('\n');
    this.root.title = `Hora do jogo ${hh}:${mm} · ${phases.join(' · ')}`;
  }
}
