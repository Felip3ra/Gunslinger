import type { PullService } from '../../pulls/pull-service';
import type { IpcRegistry } from '../registry';

/** Pull requests e execuções dos testes do repositório de um painel Git. */
export function registerPullHandlers(ipc: IpcRegistry, { pulls, rootOf }: { pulls: PullService; rootOf: (panelId: string) => string }): void {
  ipc.handle('pulls:list', ({ panelId, remote }) => pulls.list(rootOf(panelId), remote));
  ipc.handle('pulls:checks', ({ panelId, remote, id }) => pulls.checks(rootOf(panelId), remote, id));
  ipc.handle('pulls:create', ({ panelId, request }) => pulls.create(rootOf(panelId), request));
  ipc.handle('runs:list', ({ panelId, remote, branch }) => pulls.runs(rootOf(panelId), remote, branch));
  ipc.handle('runs:jobs', ({ panelId, remote, id }) => pulls.jobs(rootOf(panelId), remote, id));
  ipc.handle('runs:log', ({ panelId, remote, job }) => pulls.log(rootOf(panelId), remote, job));
  ipc.handle('runs:rerun', ({ panelId, remote, id, failed }) => pulls.rerun(rootOf(panelId), remote, id, failed));
}
