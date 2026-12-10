import { type HitEvent } from '@ambar/shared';

/** Jeito da mira: cruz com marcas de queda (pedra), colchetes do arco (corpo a corpo) ou só o ponto (mãos livres). */
export type CrosshairStyle = 'rock' | 'melee' | 'free';

const $ = (id: string) => document.getElementById(id) as HTMLElement;

/** Abertura parada (px) por jeito de mira. */
const BASE_GAP: Record<CrosshairStyle, number> = { rock: 5, melee: 9, free: 0 };
/** Quanto a mira abre (px) por m/s de velocidade, no máximo `MOVE_GAP_MAX`. */
const MOVE_GAP = 1.3;
const MOVE_GAP_MAX = 14;
/** Abertura extra (px) no ar. */
const AIR_GAP = 7;
/** Velocidade com que a mira volta (1/s). */
const GAP_SPEED = 16;
/** Quanto o coice de um disparo some por segundo (1/s, exponencial). */
const BLOOM_DECAY = 7;
/** Números de dano na tela ao mesmo tempo. */
const NUM_POOL = 14;
const NUM_LIFE = 0.9;
/** Setas de dano recebido ao mesmo tempo, e quanto (s) cada uma dura. */
const DIR_POOL = 4;
const DIR_LIFE = 1.6;

/** Contexto de cada quadro: movimento do jogador e câmera. */
export interface CrosshairFrame {
  /** Velocidade horizontal (m/s). */
  speed: number;
  airborne: boolean;
  crouching: boolean;
  /** Ponto do mundo na tela (px), ou null atrás da câmera. */
  project: (x: number, y: number, z: number) => { x: number; y: number } | null;
  /** Câmera: posição (x, z) e para onde olha (yaw), para as setas de dano. */
  camX: number;
  camZ: number;
  camYaw: number;
  /** Queda da pedra a 10, 20 e 30 m, em px abaixo do centro da tela. */
  drops: (number | null)[];
}

interface DamageNum {
  el: HTMLElement;
  x: number;
  y: number;
  z: number;
  t: number;
  drift: number;
}

interface HurtDir {
  el: HTMLElement;
  x: number;
  z: number;
  t: number;
}

/** Mira do HUD, marca de acerto, números de dano e aviso de dano recebido. Tudo só na tela. */
export class Crosshair {
  private root = $('crosshair');
  private hitEl = this.root.querySelector('.ch-hit') as HTMLElement;
  private pulseEl = this.root.querySelector('.ch-pulse') as HTMLElement;
  private dropEls = [...this.root.querySelectorAll<HTMLElement>('.ch-drop i')];
  private hurtLayer = $('hurt-layer');
  private dmgLayer = $('dmg-layer');
  private style: CrosshairStyle = 'rock';
  private gap = BASE_GAP.rock;
  private bloom = 0;
  private onTarget = false;
  private hurtFlash = 0;
  private lowHealth = 0;
  private nums: DamageNum[] = [];
  private nextNum = 0;
  private dirs: HurtDir[] = [];
  private nextDir = 0;

  constructor() {
    for (let i = 0; i < NUM_POOL; i++) {
      const el = document.createElement('span');
      el.className = 'dmg-num';
      el.hidden = true;
      this.dmgLayer.appendChild(el);
      this.nums.push({ el, x: 0, y: 0, z: 0, t: NUM_LIFE, drift: 0 });
    }
    for (let i = 0; i < DIR_POOL; i++) {
      const el = document.createElement('div');
      el.className = 'hurt-dir';
      this.hurtLayer.appendChild(el);
      this.dirs.push({ el, x: 0, z: 0, t: DIR_LIFE });
    }
  }

  setStyle(style: CrosshairStyle) {
    if (style === this.style) return;
    this.style = style;
    this.root.dataset.style = style;
  }

  /** Mira sobre um inimigo ao alcance da ferramenta (a mira fica vermelha). */
  setTarget(on: boolean) {
    if (on === this.onTarget) return;
    this.onTarget = on;
    this.root.classList.toggle('on-target', on);
  }

  /** Disparo ou golpe: a mira abre e volta. */
  fired(kick = 1) {
    this.bloom = Math.min(22, this.bloom + 9 * kick);
  }

  /** Magia conjurada: anel na cor dela. */
  pulse(color: string) {
    this.root.style.setProperty('--pulse', color);
    restart(this.pulseEl, 'on');
    this.fired(0.6);
  }

  /** O servidor confirmou um acerto: marca na mira e o número de dano no alvo. */
  hit(e: HitEvent) {
    this.hitEl.classList.toggle('kill', e.kill);
    restart(this.hitEl, 'on');
    const n = this.nums[this.nextNum];
    this.nextNum = (this.nextNum + 1) % this.nums.length;
    n.x = e.x;
    n.y = e.y + 0.6;
    n.z = e.z;
    n.t = 0;
    // Sai para o lado da mira, para não cobrir o alvo nem a marca de acerto.
    n.drift = 18 + Math.random() * 26;
    n.el.textContent = String(e.amount);
    n.el.className = `dmg-num${e.creature ? ' creature' : ''}${e.kill ? ' kill' : ''}`;
    n.el.hidden = false;
  }

  /** Dano recebido: borda vermelha pela fração da vida perdida e, se veio de alguém, seta para o lado dele. */
  hurt(fraction: number, from?: { x: number; z: number }) {
    this.hurtFlash = Math.min(0.95, Math.max(this.hurtFlash, 0.35 + fraction * 3));
    if (!from) return;
    const d = this.dirs[this.nextDir];
    this.nextDir = (this.nextDir + 1) % this.dirs.length;
    d.x = from.x;
    d.z = from.z;
    d.t = 0;
  }

  /** Vida atual (0 a 1): abaixo de 30% a borda fica levemente vermelha. */
  setHealth(fraction: number) {
    this.lowHealth = fraction > 0 && fraction < 0.3 ? (0.3 - fraction) * 1.6 : 0;
  }

  update(dt: number, f: CrosshairFrame) {
    // Abertura: parado, andando, no ar, agachado, e o coice dos disparos.
    this.bloom *= Math.exp(-BLOOM_DECAY * dt);
    let target = BASE_GAP[this.style];
    if (this.style !== 'free') {
      target += Math.min(MOVE_GAP_MAX, f.speed * MOVE_GAP) + (f.airborne ? AIR_GAP : 0) - (f.crouching ? 2 : 0);
      target += this.style === 'melee' ? this.bloom * 0.5 : this.bloom;
    }
    this.gap += (Math.max(0, target) - this.gap) * Math.min(1, dt * GAP_SPEED);
    this.root.style.setProperty('--gap', `${this.gap.toFixed(1)}px`);

    if (this.style === 'rock') this.placeDropMarks(f.drops);

    // Borda vermelha.
    this.hurtFlash = Math.max(0, this.hurtFlash - dt * 1.4);
    this.hurtLayer.style.setProperty('--hurt', Math.max(this.hurtFlash, this.lowHealth).toFixed(3));

    for (const d of this.dirs) {
      if (d.t >= DIR_LIFE) continue;
      d.t += dt;
      if (d.t >= DIR_LIFE) {
        d.el.style.opacity = '0';
        continue;
      }
      // Ângulo do atacante em relação a para onde a câmera olha (positivo = à direita).
      const a = Math.atan2(d.x - f.camX, d.z - f.camZ) - f.camYaw;
      d.el.style.transform = `rotate(${a.toFixed(3)}rad) translateY(-150px)`;
      d.el.style.opacity = (1 - (d.t / DIR_LIFE) ** 2).toFixed(3);
    }

    for (const n of this.nums) {
      if (n.t >= NUM_LIFE) continue;
      n.t += dt;
      const p = n.t < NUM_LIFE ? f.project(n.x, n.y, n.z) : null;
      if (!p) {
        n.el.hidden = true;
        if (n.t >= NUM_LIFE) n.t = NUM_LIFE;
        continue;
      }
      const k = n.t / NUM_LIFE;
      const pop = k < 0.12 ? 1.5 - (k / 0.12) * 0.5 : 1;
      n.el.style.transform = `translate(${(p.x + 30 + n.drift * k).toFixed(1)}px, ${(p.y - 46 * k).toFixed(1)}px) translate(-50%, -50%) scale(${pop.toFixed(2)})`;
      n.el.style.opacity = (1 - k ** 3).toFixed(3);
    }
  }

  /** Marcas de queda da pedra: `px` abaixo do centro em cada distância (null = não mostra). */
  private placeDropMarks(marks: (number | null)[]) {
    this.dropEls.forEach((el, i) => {
      const px = marks[i] ?? null;
      // Perto do centro a marca se confunde com a cruz.
      const show = px !== null && px > this.gap + 12;
      el.style.opacity = show ? '1' : '0';
      if (show) el.style.transform = `translate(-50%, ${px.toFixed(1)}px)`;
    });
  }
}

/** Reinicia uma animação de CSS (tira e põe a classe). */
function restart(el: HTMLElement, cls: string) {
  el.classList.remove(cls);
  void el.offsetWidth;
  el.classList.add(cls);
}
