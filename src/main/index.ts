import { join } from 'node:path';
import { app, BrowserWindow, dialog } from 'electron';
import { compose } from './composition';
import { LogService } from './log/log-service';
import { installQuitFlow } from './quit-flow';
import { createMainWindow, installContentSecurityPolicy } from './window';

let mainWindow: BrowserWindow | null = null;

// Usado pelos testes e2e para isolar configuração e a trava de instância única.
if (process.env['GUNSLINGER_USER_DATA']) {
  app.setPath('userData', process.env['GUNSLINGER_USER_DATA']);
}

const log = new LogService(join(app.getPath('userData'), 'logs'));
// Um erro fora de qualquer try (watcher, callback de processo) não pode derrubar os terminais abertos.
process.on('uncaughtException', (err) => log.error('erro não tratado', err));
process.on('unhandledRejection', (reason) => log.error('promise rejeitada', reason));
app.on('render-process-gone', (_event, _contents, details) => {
  if (details.reason !== 'clean-exit') log.write('error', 'janela', `Processo da janela encerrado: ${details.reason} (${details.exitCode})`);
});
app.on('child-process-gone', (_event, details) => {
  if (details.reason !== 'clean-exit' && details.reason !== 'killed') log.write('warn', 'electron', `Processo ${details.type} encerrado: ${details.reason} (${details.exitCode})`);
});

// Instância única: a segunda execução só traz a janela existente para a frente.
if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.setAppUserModelId('com.gunslinger.app');

  app.on('second-instance', () => {
    if (!mainWindow) return;
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.show();
    mainWindow.focus();
  });

  app.whenReady().then(async () => {
    installContentSecurityPolicy();
    // Os handlers de IPC precisam existir antes de o renderer carregar.
    let services;
    try {
      services = await compose(() => mainWindow, log);
    } catch (err) {
      log.error('inicialização', err);
      await log.flush();
      // Sem isso o processo ficaria vivo, sem janela e segurando a trava de instância única.
      dialog.showErrorBox('Gunslinger não pôde iniciar', `${err instanceof Error ? err.message : String(err)}\n\nPasta de dados: ${app.getPath('userData')}`);
      app.exit(1);
      return;
    }
    mainWindow = createMainWindow();
    services.attachWindow(mainWindow, installQuitFlow(mainWindow, services));
    mainWindow.on('closed', () => {
      mainWindow = null;
    });
  });

  app.on('window-all-closed', () => app.quit());
}
