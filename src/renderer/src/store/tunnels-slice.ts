import type { StateCreator } from 'zustand';
import type { TunnelRule } from '@shared/model';
import type { TunnelState } from '@shared/tunnels';

/** Túneis SSH: estado das regras (as definições ficam em config.hosts.tunnels) e o formulário. */
export interface TunnelsSlice {
  /** Por id da regra; sem entrada, a regra está parada. */
  tunnelStates: Record<string, TunnelState>;
  /** Regra em edição (id vazio = nova). */
  tunnelDialog: TunnelRule | null;
}

export const createTunnelsSlice: StateCreator<TunnelsSlice, [], [], TunnelsSlice> = () => ({ tunnelStates: {}, tunnelDialog: null });

export function newTunnel(partial: Partial<TunnelRule> = {}): TunnelRule {
  return { id: '', hostId: '', name: '', kind: 'local', bindAddress: '127.0.0.1', bindPort: 0, autoStart: false, ...partial };
}
