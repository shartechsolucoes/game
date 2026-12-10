import type { NetPlayer } from '../net/Network.ts';

/**
 * Descobre pelo estado do servidor quando outro jogador deu um golpe, para tocar a animação de ataque: o instante do
 * último golpe só avança quando o servidor aceita o ataque.
 */
export class ActionWatcher {
  private last: number | null = null;

  /** `onAttack`: roda a cada golpe aceito. */
  check(p: NetPlayer, onAttack: () => void) {
    const last = this.last;
    this.last = p.attackReadyAt;
    if (last !== null && p.attackReadyAt > last) onAttack();
  }
}
