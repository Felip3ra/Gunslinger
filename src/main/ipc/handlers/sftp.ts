import type { SftpService } from '../../sftp/sftp-service';
import type { IpcRegistry } from '../registry';

/** Painel SFTP: arquivos dos dois lados, transferências e edição remota. */
export function registerSftpHandlers(ipc: IpcRegistry, deps: { sftp: SftpService }): void {
  const { sftp } = deps;
  ipc.handle('sftp:open', ({ target, panelId }) => sftp.open(target, panelId));
  ipc.handle('sftp:close', ({ panelId }) => sftp.close(panelId));
  ipc.handle('sftp:busy', ({ panelId }) => sftp.busy(panelId));
  ipc.handle('sftp:list', ({ panelId, side, path }) => sftp.list(panelId, side, path));
  ipc.handle('sftp:mkdir', ({ panelId, side, dir, name }) => sftp.mkdir(panelId, side, dir, name));
  ipc.handle('sftp:rename', ({ panelId, side, path, name }) => sftp.rename(panelId, side, path, name));
  ipc.handle('sftp:count', ({ panelId, side, paths }) => sftp.count(panelId, side, paths));
  ipc.handle('sftp:delete', ({ panelId, side, paths }) => sftp.delete(panelId, side, paths));
  ipc.handle('sftp:chmod', ({ panelId, paths, mode, recursive }) => sftp.chmod(panelId, paths, mode, recursive));
  ipc.handle('sftp:start', ({ panelId, direction, sources, targetDir }) => sftp.transfer(panelId, direction, sources, targetDir));
  ipc.handle('sftp:resolveConflict', ({ conflictId, answer }) => sftp.answerConflict(conflictId, answer));
  ipc.handle('sftp:cancel', ({ panelId, id }) => sftp.cancel(panelId, id));
  ipc.handle('sftp:retry', ({ panelId, id }) => sftp.retry(panelId, id));
  ipc.handle('sftp:clearFinished', ({ panelId }) => sftp.clearFinished(panelId));
  ipc.handle('sftp:edit', ({ panelId, path }) => sftp.edit(panelId, path));
  ipc.handle('sftp:resolveEdit', ({ editId, action }) => sftp.resolveEdit(editId, action));
}
