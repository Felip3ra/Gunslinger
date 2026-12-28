/**
 * Carregado antes do app nos testes: a janela fica fora da área visível, sem tomar o foco nem aparecer na barra
 * de tarefas, para não atrapalhar quem está usando o computador. GS_SHOW=1 mostra as janelas.
 */
/* eslint-disable @typescript-eslint/no-require-imports, no-undef */
const { app } = require('electron');

const AWAY = -20000;
// Fora da tela, o Windows diria que a janela está coberta, e o Chromium pararia de desenhar.
app.commandLine.appendSwitch('disable-features', 'CalculateNativeWinOcclusion');
app.commandLine.appendSwitch('disable-renderer-backgrounding');
app.commandLine.appendSwitch('disable-backgrounding-occluded-windows');

app.on('browser-window-created', (_event, win) => {
  win.webContents.setBackgroundThrottling(false);
  win.setFocusable(false);
  win.setSkipTaskbar(true);
  win.setPosition(AWAY, AWAY);
  win.show = () => win.showInactive();
  // Restaurar uma janela minimizada também a traria para a frente.
  win.minimize = () => void (win.quietMinimized = true);
  win.isMinimized = () => win.quietMinimized === true;
  win.restore = () => void (win.quietMinimized = false);
  win.focus = () => undefined;
  // O app se comporta como se estivesse em uso (sem avisos do Windows).
  win.isFocused = () => true;
});
