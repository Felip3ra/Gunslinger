import type { FileService } from '../../files/file-service';
import type { DialogPort } from '../../ports';
import type { IpcRegistry } from '../registry';

/** Arquivos abertos em abas do app. */
export function registerFileHandlers(ipc: IpcRegistry, { files, dialogs }: { files: FileService; dialogs: DialogPort }): void {
  ipc.handle('files:pick', () => dialogs.openFile({ title: 'Abrir arquivo', filters: [{ name: 'Todos os arquivos', extensions: ['*'] }] }));
  ipc.handle('files:open', ({ path }) => files.open(path));
  ipc.handle('files:close', ({ id }) => files.close(id));
  ipc.handle('files:dirty', ({ id, dirty }) => files.setDirty(id, dirty));
  ipc.handle('files:changed', ({ id }) => files.changed(id));
  ipc.handle('files:save', (request) => files.save(request));
}
