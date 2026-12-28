import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { launchApp, type LaunchedApp } from './helpers';

let base: string;
let repo: string;
let userData: string;
let env: Record<string, string>;
let app: LaunchedApp | undefined;

const git = (...args: string[]): string => execFileSync('git', args, { cwd: repo, env: { ...process.env, ...env }, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const put = (files: Record<string, string>, message: string): void => {
  for (const [name, text] of Object.entries(files)) writeFileSync(join(repo, name), text);
  git('add', '-A');
  git('commit', '-q', '-m', message);
};
const read = (name: string): string => readFileSync(join(repo, name), 'utf8');
const shot = async (page: Page, name: string): Promise<void> => {
  if (process.env['GS_SHOTS']) await page.screenshot({ path: join(process.env['GS_SHOTS'], `${name}.png`) });
};
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const code = (a: string, b: string, c: string): string => `inicio\n${a}\n-\n-\n-\n${b}\n-\n-\n-\n${c}\nfim\n`;

test.beforeEach(() => {
  base = realpathSync.native(mkdtempSync(join(tmpdir(), 'gs-git-e2e-')));
  userData = mkdtempSync(join(tmpdir(), 'gunslinger-e2e-'));
  env = { GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: join(base, 'config') };
  writeFileSync(env['GIT_CONFIG_GLOBAL']!, '[user]\n\tname = Ana\n\temail = ana@exemplo.com\n[init]\n\tdefaultBranch = main\n[core]\n\tautocrlf = false\n');
  writeFileSync(join(userData, 'settings.json'), JSON.stringify({ version: 1, defaultProfile: 'builtin.cmd' }));
  repo = join(base, 'loja');
  execFileSync('git', ['init', '-q', 'loja'], { cwd: base, env: { ...process.env, ...env } });
  put({ 'total.js': code('frete();', 'total();', 'fim();'), 'a.lock': 'a\n', 'b.lock': 'b\n' }, 'inicial');
  git('switch', '-q', '-c', 'pix');
  // O primeiro só muda o recuo aqui; os outros dois mudam dos dois lados.
  put({ 'total.js': code('  frete();', 'total(pix);', 'fim(pix);'), 'a.lock': 'a pix\n', 'b.lock': 'b pix\n' }, 'pix');
  git('switch', '-q', 'main');
  put({ 'total.js': code('frete(cep);', 'total(main);', 'fim(main);'), 'a.lock': 'a main\n', 'b.lock': 'b main\n' }, 'cep');
});
test.afterEach(async () => {
  await app?.close();
  app = undefined;
  for (const dir of [base, userData]) rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
});

async function openPanel(): Promise<Page> {
  app = await launchApp({ userData, env });
  const { page } = app;
  page.setDefaultTimeout(10_000);
  await app.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.setSize(1750, 900));
  await page.locator('[data-testid="active-terminal"] .xterm-helper-textarea').focus();
  await page.keyboard.type(`cd /d "${repo}"`);
  await page.keyboard.press('Enter');
  await page.getByTestId('status-git').click();
  await expect(page.getByTestId('git-graph')).toBeVisible({ timeout: 15_000 });
  return page;
}
async function join2(page: Page): Promise<void> {
  if (!(await page.getByTestId('git-branches').isVisible())) await button(page, 'Mostrar ou esconder as branches').click();
  await page.getByTestId('git-branch').filter({ hasText: 'pix' }).click({ button: 'right' });
  await page.getByTestId('git-branch-menu').getByRole('menuitem', { name: /Juntar com main/ }).click();
}

test('avisa antes, resolve vários de uma vez, os de espaço e os já resolvidos', async () => {
  const page = await openPanel();
  await join2(page);
  const ask = page.getByTestId('git-choice');
  await expect(ask).toContainText('Vai dar conflito em a.lock, b.lock, total.js.');
  await shot(page, 'conflito-aviso');
  await ask.getByRole('button', { name: 'Fazer merge' }).click();

  // Vários arquivos de uma vez.
  const all = page.getByTestId('git-conflict-all');
  await expect(all.getByRole('button', { name: /^Ficar com main/ })).toBeDisabled();
  await page.getByRole('checkbox', { name: 'Marcar a.lock' }).check();
  await page.getByRole('checkbox', { name: 'Marcar b.lock' }).check();
  await expect(all).toContainText('2 marcados');
  await shot(page, 'conflito-varios');
  await all.getByRole('button', { name: /^Ficar com pix/ }).click();
  await button(page, 'Ficar com esta').click();
  await expect(page.getByTestId('git-file-conflict')).toHaveCount(1);
  expect([read('a.lock'), read('b.lock')]).toEqual(['a pix\n', 'b pix\n']);

  // Só de espaço: um clique, e o arquivo só muda ao concluir.
  await button(page, 'Resolver: total.js').click();
  const left = page.getByTestId('merge-left');
  const assist = page.getByTestId('merge-assist');
  await expect(left).toHaveText('Faltam 3 conflitos');
  await shot(page, 'conflito-espacos');
  await assist.getByRole('button', { name: 'Resolver 1 conflito só de espaço' }).click();
  await expect(left).toHaveText('Faltam 2 conflitos');
  await expect(assist).toHaveCount(0);
  await expect(page.getByTestId('merge-result')).toContainText('frete(cep);');
  await expect(page.getByTestId('merge-bar')).toContainText('Conflito 2 de 3');
  await button(page, 'Os dois, main primeiro').click();
  await button(page, 'Próximo conflito').click();
  await button(page, 'Aceitar pix').click();
  await page.getByTestId('merge-finish').click();
  await expect(page.getByTestId('merge-editor')).toHaveCount(0);
  const solved = read('total.js');
  expect(solved).toContain('frete(cep);\n-\n-\n-\ntotal(main);\ntotal(pix);\n-\n-\n-\nfim(pix);');

  // O mesmo merge de novo: as soluções voltam, também depois de fechar o app.
  await app!.close();
  git('merge', '--abort');
  const again = await openPanel();
  await join2(again);
  await again.getByTestId('git-choice').getByRole('button', { name: 'Fazer merge' }).click();
  await button(again, 'Resolver: total.js').click();
  await expect(again.getByTestId('merge-assist')).toBeVisible();
  await shot(again, 'conflito-memoria');
  await again.getByTestId('merge-assist').getByRole('button', { name: 'Repetir 3 soluções anteriores' }).click();
  await expect(again.getByTestId('merge-left')).toHaveText('Nenhum conflito pendente');
  await expect(again.getByTestId('merge-status')).toHaveText('✓ Como da última vez');
  await again.getByTestId('merge-finish').click();
  await expect(again.getByTestId('merge-editor')).toHaveCount(0);
  expect(read('total.js')).toBe(solved);
});
