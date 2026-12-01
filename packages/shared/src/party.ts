// Equipes: grupos de aliados que não se ferem e se ajudam.

/** Máximo de jogadores numa equipe. */
export const PARTY_MAX_SIZE = 5;
/** Tempo (ms) que um convite de equipe vale. */
export const PARTY_INVITE_MS = 30_000;
/** Alcance (m) da mira ao convidar alguém. */
export const PARTY_INVITE_RANGE = 25;

/** Convite recebido (servidor → cliente). */
export interface PartyInviteEvent {
  from: string;
}

/** Aviso de texto sobre a equipe (servidor → cliente). */
export interface PartyInfoEvent {
  text: string;
}
