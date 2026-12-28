import type { HostFailure, PullRequest } from '@shared/pulls/types';
import { api } from './api';
import { errorText, runGit } from './git';
import { useStore } from './store';

export const openPage = (url: string): void => void api.invoke('shell:openExternal', { url });

/** Envia a branch, se pedido, e abre o pull request; devolve o problema, ou null. */
export async function createPull(tabKey: string, request: PullRequest, push: { setUpstream: string | null } | null): Promise<HostFailure | null> {
  const failure = (message: string): HostFailure => ({ ok: false, problem: 'error', message, command: null });
  const panelId = useStore.getState().gitPanels[tabKey]?.panelId;
  if (!panelId) return failure('O painel foi fechado.');
  if (push) {
    const sent = await runGit(tabKey, { type: 'push', setUpstream: push.setUpstream });
    if (!sent?.ok) return failure(sent ? 'A branch não foi enviada, e o pull request não foi aberto. O motivo está no aviso do painel.' : 'Há outra operação do Git em andamento.');
  }
  const made = await api.invoke('pulls:create', { panelId, request }).catch((err): HostFailure => failure(errorText(err)));
  if (!made.ok) return made;
  useStore.getState().pushNotice('info', `Pull request ${made.id} aberto.`);
  return null;
}
