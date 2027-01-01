import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { launchApp, type LaunchedApp } from './helpers';

/** Config própria: assinatura ou hooks globais de quem roda os testes não interferem. */
const configDir = mkdtempSync(join(tmpdir(), 'gs-git-cfg-'));
const env = { GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: join(configDir, 'config') };
writeFileSync(env.GIT_CONFIG_GLOBAL, '[user]\n\tname = Ana\n\temail = ana@exemplo.com\n[init]\n\tdefaultBranch = main\n[core]\n\tautocrlf = false\n');
test.afterAll(() => rmSync(configDir, { recursive: true, force: true }));

let base: string;
let repo: string;
let userData: string;
let app: LaunchedApp;

const git = (...args: string[]): string => execFileSync('git', args, { cwd: repo, env: { ...process.env, ...env }, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const write = (name: string, content: string): void => writeFileSync(join(repo, name), content);
const commit = (message: string, files: Record<string, string>): void => {
  for (const [name, content] of Object.entries(files)) write(name, content);
  git('add', '-A');
  git('commit', '-q', '-m', message);
};
const settings = (extra: object = {}): void => writeFileSync(join(userData, 'settings.json'), JSON.stringify({ version: 1, defaultProfile: 'builtin.cmd', ...extra }));
const shot = async (page: Page, name: string): Promise<void> => {
  if (process.env['GS_SHOTS']) await page.screenshot({ path: join(process.env['GS_SHOTS'], `${name}.png`) });
};
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const panes = (page: Page) => page.locator('.terminal-group.active .terminal-pane');

async function start(): Promise<Page> {
  app = await launchApp({ userData, env });
  const { page } = app;
  page.setDefaultTimeout(10_000);
  await page.locator('[data-testid="active-terminal"] .xterm-helper-textarea').focus();
  await page.keyboard.type(`cd /d "${repo}"`);
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('status-git')).toBeVisible();
  return page;
}
async function openPanel(): Promise<Page> {
  const page = await start();
  await page.getByTestId('status-git').click();
  await expect(page.getByTestId('git-graph')).toBeVisible();
  return page;
}

test.beforeEach(() => {
  base = realpathSync.native(mkdtempSync(join(tmpdir(), 'gs-flow-e2e-')));
  userData = mkdtempSync(join(tmpdir(), 'gunslinger-e2e-'));
  settings();
  repo = join(base, 'loja');
  execFileSync('git', ['init', '-q', 'loja'], { cwd: base, env: { ...process.env, ...env } });
  commit('inicial', { 'a.txt': 'um\n' });
});
test.afterEach(async () => {
  await app?.close();
  rmSync(base, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
});

test('o painel Git abre na própria aba quando configurado, e Ctrl+clique faz o contrário', async () => {
  settings({ git: { openIn: 'tab' } });
  const page = await openPanel();
  await expect(page.getByTestId('tab')).toHaveCount(2);
  await expect(panes(page)).toHaveCount(1);
  // De volta ao terminal, pedir de novo vai para a mesma aba.
  await page.getByTestId('tab').first().click();
  await page.keyboard.press('Control+Shift+G');
  await expect(page.getByTestId('tab')).toHaveCount(2);
  await expect(page.getByTestId('tab').nth(1)).toHaveAttribute('aria-selected', 'true');
  await page.getByTestId('tab').first().click();
  await page.getByTestId('status-git').click({ modifiers: ['Control'] });
  await expect(panes(page)).toHaveCount(2);
});

test('ampliar um painel e voltar, sem fechar os outros', async () => {
  const page = await openPanel();
  await expect(panes(page)).toHaveCount(2);
  const area = (await page.locator('.terminal-group.active').boundingBox())!;
  const width = async (): Promise<number> => (await page.locator('.terminal-group.active .terminal-pane.focused').boundingBox())!.width;
  const before = await width();
  await page.keyboard.press('Alt+Shift+Enter');
  await expect.poll(width).toBeGreaterThan(area.width - 4);
  await shot(page, 'ampliado');
  // O próximo painel ocupa o lugar deste.
  await page.keyboard.press('Alt+ArrowLeft');
  await expect(page.getByTestId('active-terminal')).toBeVisible();
  await expect.poll(width).toBeGreaterThan(area.width - 4);
  await page.locator('.terminal-pane.focused').getByTestId('pane-zoom').click();
  await expect.poll(width).toBeLessThan(area.width - 100);
  await page.keyboard.press('Alt+ArrowRight');
  await expect.poll(async () => Math.abs((await width()) - before)).toBeLessThan(3);
  await expect(panes(page)).toHaveCount(2);
});

test('concluir um conflito e ir direto ao próximo', async () => {
  commit('base', { 'a.txt': 'um\n', 'b.txt': 'um\n' });
  git('switch', '-q', '-c', 'pix');
  commit('pix', { 'a.txt': 'pix\n', 'b.txt': 'pix\n' });
  git('switch', '-q', 'main');
  commit('main', { 'a.txt': 'main\n', 'b.txt': 'main\n' });
  expect(() => git('merge', '-q', 'pix')).toThrow();
  const page = await openPanel();
  await button(page, 'Resolver: a.txt').click();
  await button(page, 'Conflito 1: aceitar pix').click();
  await shot(page, 'proximo-conflito');
  await page.getByTestId('merge-finish-next').click();
  await expect(page.getByTestId('tab').nth(1)).toContainText('Conflito: b.txt');
  await expect(page.getByTestId('tab')).toHaveCount(2);
  // No último não há próximo.
  await expect(page.getByTestId('merge-finish-next')).toHaveCount(0);
  await button(page, 'Conflito 1: aceitar main').click();
  await page.getByTestId('merge-finish').click();
  await expect(page.getByTestId('git-ongoing')).toContainText('Nenhum conflito pendente');
  expect(readFileSync(join(repo, 'a.txt'), 'utf8')).toBe('pix\n');
  expect(readFileSync(join(repo, 'b.txt'), 'utf8')).toBe('main\n');
});

test('buscar commits na Nova release e marcar só os achados', async () => {
  commit('Correção do frete', { 'frete.txt': '1\n' });
  commit('Pagamento por Pix', { 'pix.txt': '1\n' });
  commit('Testes do frete', { 'teste.txt': '1\n' });
  const page = await openPanel();
  await page.getByTestId('git-more').click();
  await page.getByRole('menuitem', { name: 'Nova release…' }).click();
  const commits = page.getByTestId('release-commit');
  await expect(commits).toHaveCount(4);
  await button(page, 'Desmarcar todos').click();
  await page.getByTestId('release-search').fill('FRETE');
  await expect(commits).toHaveCount(2);
  await button(page, 'Marcar os achados').click();
  await shot(page, 'busca-release');
  await expect(page.getByTestId('release-included')).toContainText('(2)');
  await page.getByTestId('release-search').fill('correcao');
  await expect(commits).toHaveCount(1);
  await page.getByTestId('release-search').fill('');
  await expect(commits).toHaveCount(4);
  await expect(page.getByTestId('release-left')).toContainText('Pix');
});

test('digitar um comando do Git no painel: resultado, aviso e recusa', async () => {
  commit('dois', { 'b.txt': '1\n' });
  const page = await openPanel();
  await page.getByTestId('git-log-toggle').click();
  const field = page.getByTestId('git-typed');
  await expect(field).toBeFocused();
  await field.fill('reset --mixed HEAD~1');
  await field.press('Enter');
  await expect(page.getByTestId('git-commit').filter({ hasText: 'dois' })).toHaveCount(0);
  await expect(page.getByTestId('git-log')).toContainText('git reset --mixed HEAD~1');
  expect(git('status', '--porcelain')).toBe('?? b.txt');
  await field.fill('status --short');
  await field.press('Enter');
  await expect(page.getByTestId('git-log').locator('pre').first()).toHaveText('?? b.txt');
  await shot(page, 'comando');

  await field.fill('clean -fd');
  await field.press('Enter');
  await expect(page.getByRole('dialog')).toContainText('apagados de vez');
  await shot(page, 'comando-aviso');
  await button(page, 'Cancelar').click();
  expect(git('status', '--porcelain')).toBe('?? b.txt');

  await field.fill('rebase -i HEAD~1');
  await field.press('Enter');
  await expect(page.getByTestId('git-log').getByRole('alert')).toContainText('Use o terminal');
  await page.getByRole('button', { name: 'Levar para o terminal' }).click();
  await expect(page.getByTestId('active-terminal')).toBeVisible();
  await expect.poll(() => page.evaluate(() => (globalThis as unknown as { __gunslingerDebug: { bufferText(): string } }).__gunslingerDebug.bufferText())).toContain('git rebase -i HEAD~1');
});
