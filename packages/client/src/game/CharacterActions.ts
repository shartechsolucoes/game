import type { Character } from './CharacterModel.ts';
import type { NetPlayer } from '../net/Network.ts';

/**
 * Descobre pelo estado do servidor quando o jogador deu um golpe, para tocar a animação de ataque: o
 * instante do último golpe só avança quando o servidor aceita o ataque.
 */
export class ActionWatcher {
  private last: number | null = null;

  /** `skipAttack`: o próprio jogador já toca o golpe no clique, sem esperar o servidor. */
  constructor(private skipAttack = false) {}

  /** `onAttack`: roda a cada golpe aceito (o arco do golpe dos outros jogadores). */
  check(p: NetPlayer, character: Character | null, onAttack?: () => void) {
    const now = p.attackReadyAt;
    const last = this.last;
    this.last = now;
    if (last === null || now <= last) return;
    if (!this.skipAttack) character?.attack();
    onAttack?.();
  }
}
