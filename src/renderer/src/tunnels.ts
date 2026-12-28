import type { TunnelRule } from '@shared/model';
import type { TunnelState } from '@shared/tunnels';
import { api } from './api';
import { confirmDialog, useStore } from './store';

const byId = (states: TunnelState[]): Record<string, TunnelState> => Object.fromEntries(states.map((s) => [s.id, s]));

export function wireTunnelEvents(): void {
  api.on('tunnels:changed', (states) => useStore.setState({ tunnelStates: byId(states) }));
  void api.invoke('tunnels:list').then((states) => useStore.setState({ tunnelStates: byId(states) }));
}

export const isTunnelOn = (state: TunnelState | undefined): boolean => state?.status === 'active' || state?.status === 'connecting';

export async function toggleTunnel(id: string): Promise<void> {
  const on = isTunnelOn(useStore.getState().tunnelStates[id]);
  await api.invoke(on ? 'tunnels:stop' : 'tunnels:start', { id });
}

export async function deleteTunnel(rule: TunnelRule): Promise<void> {
  if (!(await confirmDialog('Excluir túnel', `Excluir "${rule.name}"?`, 'Excluir'))) return;
  const result = await api.invoke('tunnels:delete', { id: rule.id });
  if (!result.ok) useStore.getState().pushNotice('error', result.error);
}
