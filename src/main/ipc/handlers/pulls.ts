import type { PullService } from '../../pulls/pull-service';
import type { IpcRegistry } from '../registry';

/** Pull requests do repositório de um painel Git. */
export function registerPullHandlers(ipc: IpcRegistry, { pulls, rootOf }: { pulls: PullService; rootOf: (panelId: string) => string }): void {
  ipc.handle('pulls:list', ({ panelId, remote }) => pulls.list(rootOf(panelId), remote));
  ipc.handle('pulls:checks', ({ panelId, remote, id }) => pulls.checks(rootOf(panelId), remote, id));
  ipc.handle('pulls:create', ({ panelId, request }) => pulls.create(rootOf(panelId), request));
}
