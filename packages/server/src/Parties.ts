// Equipes (grupos de aliados). O registro vale para o processo inteiro, então a equipe continua
// quando um membro troca de camada (cada camada é uma sala diferente). Membros são contas, pelo nome.

import { PARTY_INVITE_MS, PARTY_MAX_SIZE } from '@ambar/shared';

export type PartyEvent =
  | { type: 'changed'; names: string[] }
  | { type: 'invite'; to: string; from: string }
  | { type: 'info'; to: string; text: string };

interface Invite {
  from: string;
  partyId: string | null;
  expiresAt: number;
}

const key = (name: string) => name.toLowerCase();

class PartyRegistry {
  private partyOfName = new Map<string, string>();
  private members = new Map<string, string[]>();
  private invites = new Map<string, Invite>();
  private listeners = new Set<(e: PartyEvent) => void>();
  private nextId = 1;

  subscribe(cb: (e: PartyEvent) => void): () => void {
    this.listeners.add(cb);
    return () => this.listeners.delete(cb);
  }

  private emit(e: PartyEvent) {
    for (const cb of this.listeners) cb(e);
  }

  /** Identificador da equipe do jogador, ou '' sem equipe. */
  partyOf(name: string): string {
    return this.partyOfName.get(key(name)) ?? '';
  }

  membersOf(partyId: string): string[] {
    return this.members.get(partyId) ?? [];
  }

  allies(a: string, b: string): boolean {
    const pa = this.partyOf(a);
    return pa !== '' && pa === this.partyOf(b);
  }

  /** `from` convida `to`. Devolve um texto de erro (para quem convidou) ou null se o convite foi enviado. */
  invite(from: string, to: string): string | null {
    if (key(from) === key(to)) return 'Você não pode convidar a si mesmo.';
    const partyId = this.partyOf(from);
    if (partyId && this.membersOf(partyId).length >= PARTY_MAX_SIZE) return 'A equipe está cheia.';
    if (this.partyOf(to) && this.partyOf(to) === partyId) return `${to} já está na sua equipe.`;
    if (this.partyOf(to)) return `${to} já está em outra equipe.`;
    this.invites.set(key(to), { from, partyId: partyId || null, expiresAt: Date.now() + PARTY_INVITE_MS });
    this.emit({ type: 'invite', to, from });
    return null;
  }

  /** `name` responde ao convite pendente. */
  answer(name: string, accept: boolean) {
    const inv = this.invites.get(key(name));
    this.invites.delete(key(name));
    if (!inv || Date.now() > inv.expiresAt) {
      this.emit({ type: 'info', to: name, text: 'Nenhum convite de equipe pendente.' });
      return;
    }
    if (!accept) {
      this.emit({ type: 'info', to: inv.from, text: `${name} recusou o convite.` });
      return;
    }
    if (this.partyOf(name)) {
      this.emit({ type: 'info', to: name, text: 'Você já está em uma equipe. Saia dela antes.' });
      return;
    }
    // Quem convidou pode ter saído da equipe ou criado outra desde o convite.
    let partyId = this.partyOf(inv.from);
    if (!partyId) {
      partyId = `p${this.nextId++}`;
      this.members.set(partyId, [inv.from]);
      this.partyOfName.set(key(inv.from), partyId);
    }
    if (this.membersOf(partyId).length >= PARTY_MAX_SIZE) {
      this.emit({ type: 'info', to: name, text: 'A equipe está cheia.' });
      return;
    }
    this.members.get(partyId)!.push(name);
    this.partyOfName.set(key(name), partyId);
    const names = [...this.membersOf(partyId)];
    this.emit({ type: 'changed', names });
    for (const n of names) this.emit({ type: 'info', to: n, text: `${name} entrou na equipe.` });
  }

  leave(name: string) {
    const partyId = this.partyOf(name);
    if (!partyId) return;
    this.partyOfName.delete(key(name));
    const rest = this.membersOf(partyId).filter((n) => key(n) !== key(name));
    const changed = [name];
    if (rest.length <= 1) {
      // Equipe de uma pessoa só não existe: desfaz.
      for (const n of rest) {
        this.partyOfName.delete(key(n));
        changed.push(n);
      }
      this.members.delete(partyId);
    } else {
      this.members.set(partyId, rest);
      changed.push(...rest);
    }
    this.emit({ type: 'info', to: name, text: 'Você saiu da equipe.' });
    for (const n of rest) this.emit({ type: 'info', to: n, text: `${name} saiu da equipe.` });
    this.emit({ type: 'changed', names: changed });
  }
}

export const parties = new PartyRegistry();
