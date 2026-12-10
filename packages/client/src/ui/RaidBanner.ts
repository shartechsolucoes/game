import type { RaidEvent } from '@ambar/shared';

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

/** Faixa no topo da tela durante uma invasão: quem invade, o tempo e quanto do roubo já foi feito. */
export class RaidBanner {
  private root = $('raid-banner');
  private hideTimer = 0;

  render(e: RaidEvent) {
    clearTimeout(this.hideTimer);
    const over = e.invader === null;
    this.root.hidden = false;
    this.root.classList.toggle('over', over);
    const progress = e.progress ?? 0;
    const bar = $('raid-bar');
    bar.hidden = over || progress === 0;
    (bar.firstElementChild as HTMLElement).style.width = `${Math.round(progress * 100)}%`;
    if (over) {
      $('raid-title').textContent = 'Fim da invasão';
      $('raid-text').textContent = e.text ?? '';
      this.hideTimer = window.setTimeout(() => (this.root.hidden = true), 6000);
      return;
    }
    const s = Math.ceil((e.msLeft ?? 0) / 1000);
    const time = `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
    $('raid-title').textContent = e.you ? `Invasão · ${time}` : `${e.invader} está invadindo! · ${time}`;
    $('raid-text').textContent = e.you
      ? progress > 0
        ? 'Roubando... não saia do círculo'
        : 'Chegue ao cofre e fique no círculo dourado'
      : progress > 0
        ? 'Está roubando o cofre! Tire-o de lá!'
        : 'Defenda o cofre';
  }
}
