import { existsSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { _electron as electron, expect, test } from '@playwright/test';

/** App empacotado de cada sistema, com o shell e os comandos usados para conferir a integração. */
const TARGETS = {
  win32: {
    executables: ['dist/win-unpacked/Gunslinger.exe'],
    profile: 'builtin.powershell',
    command: 'Set-Location C:\\Windows',
    cwd: 'C:\\Windows',
  },
  linux: { executables: ['dist/linux-unpacked/gunslinger'], profile: 'builtin.bash', command: 'cd /usr', cwd: '/usr' },
  darwin: {
    executables: ['dist/mac-arm64/Gunslinger.app/Contents/MacOS/Gunslinger', 'dist/mac/Gunslinger.app/Contents/MacOS/Gunslinger'],
    profile: 'builtin.zsh',
    command: 'cd /usr',
    cwd: '/usr',
  },
} as const;

const target = TARGETS[process.platform as keyof typeof TARGETS];
const EXE = target?.executables.map((p) => resolve(p)).find((p) => existsSync(p));

// Roda só depois de `npm run dist` (ou dist:linux / dist:mac): app empacotado, scripts de integração em resources/.
test.skip(!EXE, 'app empacotado não encontrado (rode npm run dist)');

test('app empacotado abre um terminal com integração ativa', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'gunslinger-e2e-'));
  writeFileSync(join(dir, 'settings.json'), JSON.stringify({ version: 1, defaultProfile: target.profile }));
  const env: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) if (v !== undefined && k !== 'ELECTRON_RUN_AS_NODE') env[k] = v;
  env['GUNSLINGER_USER_DATA'] = dir;
  const app = await electron.launch({ executablePath: EXE!, env });
  try {
    const page = await app.firstWindow();
    await page.locator('[data-testid="active-terminal"] .xterm-helper-textarea').focus({ timeout: 15_000 });
    await page.waitForTimeout(3000);
    await page.keyboard.type(target.command);
    await page.keyboard.press('Enter');
    await expect(page.getByTestId('status-cwd')).toHaveText(target.cwd, { timeout: 15_000 });
    if (process.platform === 'win32') {
      // Ctrl+Shift+I é o atalho das DevTools no menu padrão do Electron: aqui vale o do app.
      await page.keyboard.press('Alt+Shift+=');
      await expect(page.getByTestId('tab-panes')).toContainText('2');
      await page.keyboard.press('Control+Shift+I');
      await expect(page.getByTestId('broadcast-badge')).toHaveCount(2);
      expect(await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.webContents.isDevToolsOpened())).toBe(false);
    }
  } finally {
    await app.evaluate(({ dialog }) => {
      dialog.showMessageBox = (async () => ({ response: 0, checkboxChecked: false })) as never;
    });
    await app.close();
  }
});
