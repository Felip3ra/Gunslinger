/** Transmissão da entrada entre os painéis de uma aba. Nunca é gravada (workspaces, sessão). */
export interface BroadcastState {
  on: boolean;
  /** Painéis que o usuário retirou. */
  excluded: string[];
}

export interface BroadcastPane {
  key: string;
  /** Painel de terminal (o SFTP não recebe digitação). */
  terminal: boolean;
  /** Tem sessão viva: encerrados e desconectados são ignorados até voltarem. */
  live: boolean;
}

export const BROADCAST_OFF: BroadcastState = { on: false, excluded: [] };

export function participates(state: BroadcastState, pane: Pick<BroadcastPane, 'key' | 'terminal'>): boolean {
  return state.on && pane.terminal && !state.excluded.includes(pane.key);
}

/** Os outros painéis que recebem o que for digitado em `key`; nenhum se ele estiver fora. */
export function broadcastTargets(state: BroadcastState, key: string, panes: readonly BroadcastPane[]): string[] {
  const from = panes.find((p) => p.key === key);
  if (!from || !participates(state, from)) return [];
  return panes.filter((p) => p.key !== key && p.live && participates(state, p)).map((p) => p.key);
}

/** Só faz sentido transmitir com dois terminais ou mais. */
export const canBroadcast = (panes: readonly Pick<BroadcastPane, 'terminal'>[]): boolean => panes.filter((p) => p.terminal).length > 1;

/** A colagem executaria mais de uma linha (a quebra do fim não conta). */
export const isMultiLine = (text: string): boolean => /[\r\n]/.test(text.replace(/[\r\n]+$/, ''));
