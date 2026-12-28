import type { LogService } from '../../log/log-service';
import type { ClipboardPort, DesktopPort } from '../../ports';
import type { IpcRegistry } from '../registry';

/** Log local e "Copiar diagnóstico". */
export function registerDiagnosticsHandlers(
  ipc: IpcRegistry,
  deps: { log: LogService; clipboard: ClipboardPort; desktop: DesktopPort; build: () => Promise<string> },
): void {
  const { log, clipboard, desktop, build } = deps;
  ipc.on('log:error', ({ source, message }) => log.write('error', `janela: ${source}`, message));
  ipc.handle('diagnostics:copy', async () => clipboard.writeText(await build()));
  ipc.handle('diagnostics:openLog', async () => {
    // Garante que o arquivo existe antes de abrir.
    log.write('info', 'log', 'Aberto pelas configurações');
    await log.flush();
    const error = await desktop.openPath(log.dir);
    return error ? { ok: false, error } : { ok: true };
  });
}
