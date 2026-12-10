import { WORLD_VAULT, portalLabel, type LevelLayout } from '@ambar/shared';

/** Graus visíveis de ponta a ponta da faixa. */
const SPAN_DEG = 180;
/** Rótulos a cada 45° (0° = norte = +z; 90° = leste = +x). */
const LABELS = ['N', 'NE', 'L', 'SE', 'S', 'SO', 'O', 'NO'];

interface Mark {
  el: HTMLElement;
  deg: number;
}

interface Target {
  el: HTMLElement;
  dist: HTMLElement;
  x: number;
  z: number;
}

const wrap180 = (d: number) => ((((d + 180) % 360) + 360) % 360) - 180;

/**
 * Bússola horizontal no topo do HUD: a faixa corre conforme a direção do jogador, com N/L/S/O, graus a cada 45°,
 * marcas a cada 15° e losangos com a distância nos portais e no mercador da camada.
 */
export class Compass {
  private strip: HTMLElement;
  private heading: HTMLElement;
  private marks: Mark[] = [];
  private targets: Target[] = [];
  private last = '';
  /** Losango da missão ativa (o próximo lugar que falta); fica escondido sem objetivo de lugar. */
  private quest: Target;
  private questOn = false;

  constructor(root: HTMLElement, level: LevelLayout, inWorld = false) {
    this.strip = root.querySelector('.compass-strip') as HTMLElement;
    this.heading = root.querySelector('.compass-heading') as HTMLElement;
    for (let deg = 0; deg < 360; deg += 15) {
      const el = document.createElement('span');
      if (deg % 90 === 0) {
        el.className = `compass-label cardinal${deg === 0 ? ' north' : ''}`;
        el.textContent = LABELS[deg / 45];
      } else if (deg % 45 === 0) {
        el.className = 'compass-label';
        el.textContent = String(deg);
      } else {
        el.className = 'compass-tick';
      }
      this.strip.append(el);
      this.marks.push({ el, deg });
    }
    for (const p of level.portals) this.addTarget('portal', p.x, p.z, portalLabel(p.targetLayer));
    if (inWorld) this.addTarget('merchant', WORLD_VAULT.x, WORLD_VAULT.z, 'Cofre');
    for (const r of level.rooms) if (r.feature === 'merchant') this.addTarget('merchant', r.x, r.z, 'Mercador');
    this.quest = this.addTarget('quest', 0, 0, 'Missão');
    this.targets.pop();
    this.quest.el.style.display = 'none';
  }

  /** Para onde aponta o losango da missão (null esconde). */
  setQuestTarget(t: { x: number; z: number; label: string } | null) {
    this.questOn = !!t;
    if (t) {
      this.quest.x = t.x;
      this.quest.z = t.z;
      this.quest.el.title = `Missão: ${t.label}`;
    } else this.quest.el.style.display = 'none';
    this.last = '';
  }

  private addTarget(kind: string, x: number, z: number, title: string): Target {
    const el = document.createElement('span');
    el.className = `compass-mark ${kind}`;
    el.title = title;
    const dist = document.createElement('small');
    el.append(document.createElement('i'), dist);
    this.strip.append(el);
    const target = { el, dist, x, z };
    this.targets.push(target);
    return target;
  }

  /** Direção do jogador (yaw em radianos: 0 olha para +z, o norte) e posição, para os marcadores. */
  update(yaw: number, x: number, z: number) {
    const deg = (yaw * 180) / Math.PI;
    const key = `${deg.toFixed(1)}|${x.toFixed(0)}|${z.toFixed(0)}`;
    if (key === this.last) return;
    this.last = key;
    const width = this.strip.clientWidth;
    const place = (el: HTMLElement, at: number) => {
      const rel = wrap180(at - deg);
      const show = Math.abs(rel) <= SPAN_DEG / 2;
      el.style.display = show ? '' : 'none';
      if (show) el.style.left = `${(0.5 + rel / SPAN_DEG) * width}px`;
    };
    for (const m of this.marks) place(m.el, m.deg);
    for (const t of this.questOn ? [...this.targets, this.quest] : this.targets) {
      place(t.el, (Math.atan2(t.x - x, t.z - z) * 180) / Math.PI);
      t.dist.textContent = `${Math.round(Math.hypot(t.x - x, t.z - z))} m`;
    }
    const h = Math.round(((deg % 360) + 360) % 360) % 360;
    this.heading.textContent = `${LABELS[Math.round(h / 45) % 8]} · ${String(h).padStart(3, '0')}°`;
  }
}
