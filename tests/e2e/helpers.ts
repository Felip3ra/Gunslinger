import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { _electron as electron, type ElectronApplication, type Page } from '@playwright/test';

export interface LaunchedApp {
  app: ElectronApplication;
  page: Page;
  userData: string;
  close: () => Promise<void>;
}

export async function launchApp(
  options: { userData?: string; env?: Record<string, string>; args?: string[] } = {},
): Promise<LaunchedApp> {
  const userData = options.userData ?? mkdtempSync(join(tmpdir(), 'gunslinger-e2e-'));
  const env: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) if (v !== undefined) env[k] = v;
  // O VS Code define esta variável, o que faria o Electron rodar como Node puro.
  delete env['ELECTRON_RUN_AS_NODE'];
  env['GUNSLINGER_USER_DATA'] = userData;
  Object.assign(env, options.env);

  // No CI não há ninguém usando a tela.
  const quiet = !process.env['CI'] && !process.env['GS_SHOW'] ? ['-r', './tests/e2e/quiet-window.cjs'] : [];
  const app = await electron.launch({ args: [...quiet, 'out/main/index.js', ...(options.args ?? [])], env });
  const page = await app.firstWindow();
  await page.waitForSelector('[data-testid="app-root"]');
  // GS_WINDOW=1024x768 repete o tamanho de tela do CI.
  const size = process.env['GS_WINDOW']?.split('x').map(Number);
  if (size) await app.evaluate(({ BrowserWindow }, [w, h]) => BrowserWindow.getAllWindows()[0]!.setSize(w!, h!), size);
  return {
    app,
    page,
    userData,
    close: async () => {
      // Um diálogo nativo de confirmação (abas ocupadas) travaria o fechamento do teste.
      await app
        .evaluate(({ dialog }) => {
          dialog.showMessageBox = (async () => ({ response: 0, checkboxChecked: false })) as never;
        })
        .catch(() => undefined);
      await app.close();
      if (!options.userData) rmSync(userData, { recursive: true, force: true });
    },
  };
}

type Debug = { bufferText(): string; dims(): { cols: number; rows: number; viewportY: number } };
export const debug = <T,>(page: Page, fn: (d: Debug) => T): Promise<T> =>
  page.evaluate((src) => {
    const d = (globalThis as unknown as { __gunslingerDebug: Debug }).__gunslingerDebug;
    return (new Function('d', `return (${src})(d)`) as (d: Debug) => T)(d);
  }, fn.toString());
export const bufferText = (page: Page): Promise<string> => debug(page, (d) => d.bufferText());

/** Ctrl+clique no texto `needle` da última linha da saída que o contém. */
export async function ctrlClickText(page: Page, needle: string, lineFilter: (l: string) => boolean): Promise<void> {
  const lines = (await bufferText(page)).split('\n');
  const index = lines.map((l, i) => [l, i] as const).filter(([l]) => lineFilter(l)).pop()![1];
  const col = lines[index]!.indexOf(needle);
  const dims = await debug(page, (d) => d.dims());
  const box = (await page.locator('[data-testid="active-terminal"] .xterm-screen').boundingBox())!;
  const x = box.x + ((col + 1.5) * box.width) / dims.cols;
  const y = box.y + ((index - dims.viewportY + 0.5) * box.height) / dims.rows;
  // Passa por outra célula: o xterm só procura links quando o mouse muda de célula.
  await page.mouse.move(x, y + (2 * box.height) / dims.rows);
  await page.mouse.move(x, y);
  await page.waitForTimeout(300);
  await page.keyboard.down('Control');
  await page.mouse.click(x, y);
  await page.keyboard.up('Control');
}
