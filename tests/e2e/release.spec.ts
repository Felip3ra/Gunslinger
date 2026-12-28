import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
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

const git = (cwd: string, ...args: string[]): string => execFileSync('git', args, { cwd, env: { ...process.env, ...env }, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const commit = (message: string, name: string, content: string): void => {
  writeFileSync(join(repo, name), content);
  git(repo, 'add', '-A');
  git(repo, 'commit', '-q', '-m', message);
};
const button = (page: Page, name: string) => page.getByTestId('release').getByRole('button', { name, exact: true });
const box = (page: Page, subject: string) => page.getByTestId('release-commit').filter({ hasText: subject }).getByRole('checkbox');

async function openWindow(): Promise<Page> {
  app = await launchApp({ userData, env });
  const { page } = app;
  page.setDefaultTimeout(10_000);
  await page.locator('[data-testid="active-terminal"] .xterm-helper-textarea').focus();
  await page.keyboard.type(`cd /d "${repo}"`);
  await page.keyboard.press('Enter');
  await page.getByTestId('status-git').click();
  await expect(page.getByTestId('git-graph')).toBeVisible({ timeout: 10_000 });
  await reopen(page);
  return page;
}
async function reopen(page: Page): Promise<void> {
  await page.locator('[data-testid="git-more"]:visible').click();
  await page.getByRole('menuitem', { name: 'Nova release…' }).click();
  await expect(page.getByTestId('release-from')).toBeVisible();
}
async function toFinish(page: Page): Promise<void> {
  for (const next of ['Versão', 'Notas', 'Conferir']) await page.getByRole('navigation', { name: 'Partes da release' }).getByRole('button', { name: next }).click();
}

test.beforeEach(() => {
  base = realpathSync.native(mkdtempSync(join(tmpdir(), 'gs-rel-e2e-'))); // o nome curto (RUNNER~1) não é o que o Git devolve
  userData = mkdtempSync(join(tmpdir(), 'gunslinger-e2e-'));
  writeFileSync(join(userData, 'settings.json'), JSON.stringify({ version: 1, defaultProfile: 'builtin.cmd' }));
  repo = join(base, 'loja');
  git(base, 'init', '-q', 'loja');
  commit('inicial', 'package.json', '{\n  "name": "loja",\n  "version": "1.4.0"\n}\n');
  commit('total', 'total.txt', '1\n2\n3\n');
  git(repo, 'tag', 'v1.4.0');
});
test.afterEach(async () => {
  await app?.close();
  rmSync(base, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
});

test('parcial: só a correção entra, com alterações locais intactas, notas arrumadas e tag depois do teste', async () => {
  commit('feat: pagamento por Pix', 'pix.txt', 'pix\n');
  commit('fix: arred. frete', 'frete.txt', 'ok\n');
  commit('Ajusta os testes', 'frete.txt', 'ok!\n');
  writeFileSync(join(repo, 'total.txt'), 'mexendo\n');
  const page = await openWindow();
  await expect(page.getByTestId('release-from')).toContainText('última versão v1.4.0');
  await expect(page.getByTestId('release-left')).toContainText('(0)');

  await button(page, 'Desmarcar todos').click();
  await expect(page.getByRole('alert')).toContainText('Marque ao menos um commit');
  await expect(button(page, 'Continuar')).toBeDisabled();
  await box(page, 'Ajusta os testes').check();
  await expect(page.getByTestId('release-related')).toContainText('frete.txt');
  await button(page, 'Incluir também').click();
  await expect(page.getByTestId('release-related')).toHaveCount(0);
  await expect(page.getByTestId('release-left')).toContainText('Pix');
  await button(page, 'Continuar').click();

  await expect(page.getByTestId('release-version')).toHaveValue('1.4.1');
  await page.getByTestId('release-version').fill('1.4.0');
  await expect(page.getByRole('alert')).toContainText('v1.4.0');
  await page.getByTestId('release-version').fill('1.4.1');
  await button(page, 'Continuar').click();

  const note = (text: string) => page.getByTestId('release-note').filter({ hasText: text });
  await note('Arred. frete').focus();
  await page.keyboard.press('Enter');
  await page.getByLabel('Texto nas notas').fill('O frete agora é arredondado corretamente');
  await page.keyboard.press('Enter');
  await note('Ajusta os testes').focus();
  await page.keyboard.press('Alt+ArrowUp');
  await expect(page.getByTestId('release-section-fixes').getByTestId('release-note')).toHaveCount(2);
  await note('Ajusta os testes').dragTo(note('O frete agora'));
  await expect(page.getByTestId('release-section-fixes').getByTestId('release-note').first()).toContainText('Ajusta os testes');
  await note('Ajusta os testes').focus();
  await page.keyboard.press('Delete');
  await page.getByTestId('release-intro').fill('Correção do frete.');
  await expect(page.getByTestId('release-preview')).toHaveText('Correção do frete.\n\n### Correções\n\n- O frete agora é arredondado corretamente');
  await button(page, 'Continuar').click();

  await page.getByRole('radio', { name: /Criar a tag v1\.4\.1/ }).check();
  await expect(page.getByTestId('release-local').getByRole('listitem')).toHaveCount(5);
  await expect(page.getByTestId('release-remote-steps')).toHaveCount(0);
  await page.getByTestId('release-start-button').click();
  await expect(page.getByTestId('release-testing')).toBeVisible({ timeout: 20_000 });
  const folder = join(base, 'loja-release-1.4.1');
  expect(existsSync(join(folder, 'pix.txt'))).toBe(false);
  expect(readFileSync(join(folder, 'package.json'), 'utf8')).toContain('"version": "1.4.1"');
  expect(git(repo, 'tag')).toBe('v1.4.0');
  expect(git(repo, 'status', '--porcelain')).toBe('M total.txt');
  expect(git(repo, 'branch', '--show-current')).toBe('main');

  // Fechar o app e voltar depois do teste.
  await app.close();
  const again = await openWindow();
  await again.getByTestId('release-publish').click();
  await expect(again.getByTestId('release-finished')).toContainText('A tag v1.4.1 foi criada');
  expect(git(repo, 'rev-parse', 'v1.4.1^{commit}')).toBe(git(repo, 'rev-parse', 'release/1.4.1'));
  await button(again, 'Concluir').click();
  await expect(again.getByTestId('release')).toHaveCount(0);
  expect(existsSync(folder)).toBe(false);
  await reopen(again);
  await expect(again.getByTestId('release-from')).toContainText('v1.4.1');
  await expect(again.getByTestId('release-commit')).toHaveCount(1);
  await expect(again.getByTestId('release-commit')).toContainText('Pix');
});

test('completa com envio; a montagem volta ao reabrir a janela', async () => {
  const bare = join(base, 'remoto.git');
  git(base, 'init', '-q', '--bare', bare);
  git(repo, 'remote', 'add', 'origin', bare);
  git(repo, 'push', '-q', '-u', 'origin', 'main');
  commit('feat: pagamento por Pix', 'pix.txt', 'pix\n');
  const page = await openWindow();
  await toFinish(page);
  await page.getByRole('radio', { name: /Criar a tag v1\.5\.0/ }).check();
  await expect(page.getByTestId('release-remote-steps')).toContainText('git push --atomic origin main:refs/heads/main refs/tags/v1.5.0');
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('release')).toHaveCount(0);
  await reopen(page);
  await toFinish(page);
  await expect(page.getByRole('radio', { name: /Criar a tag v1\.5\.0/ })).toBeChecked();
  await page.getByTestId('release-start-button').click();
  await expect(page.getByTestId('release-finished')).toContainText('enviada para origin', { timeout: 20_000 });
  expect(git(bare, 'rev-parse', 'v1.5.0^{commit}')).toBe(git(repo, 'rev-parse', 'HEAD'));
  expect(git(repo, 'log', '-1', '--format=%s')).toBe('Versão 1.5.0');
});

test('conflito resolvido no painel Git, e cancelar apaga só o que a release criou', async () => {
  commit('feat: dois', 'total.txt', '1\ndois\n3\n');
  commit('fix: dois', 'total.txt', '1\ndois!\n3\n');
  commit('fix: outro', 'outro.txt', 'x\n');
  const page = await openWindow();
  await box(page, 'feat: dois').uncheck();
  await toFinish(page);
  await page.getByTestId('release-start-button').click();
  await expect(page.getByTestId('release-conflict')).toContainText('total.txt', { timeout: 20_000 });
  await button(page, 'Resolver no painel Git').click();
  const panel = page.locator('[data-testid="git-current"]:visible').filter({ hasText: 'release/1.4.1' });
  await expect(panel).toBeVisible();
  const folder = join(base, 'loja-release-1.4.1');
  await page.getByRole('button', { name: 'Resolver: total.txt', exact: true }).click();
  await page.getByTestId('merge-bar').getByRole('button', { name: /^Aceitar [0-9a-f]{8} fix: dois$/ }).click();
  await page.getByTestId('merge-finish').click();
  await expect(page.getByTestId('merge-editor')).toHaveCount(0);
  expect(readFileSync(join(folder, 'total.txt'), 'utf8')).toBe('1\ndois!\n3\n');
  await reopen(page);
  await expect(page.getByTestId('release-conflict')).toContainText('conflito resolvido');
  await button(page, 'Continuar').click();
  await expect(page.getByTestId('release-finished')).toContainText('fix: dois', { timeout: 20_000 });
  // A aba do painel está na pasta: ela não é apagada por baixo dele.
  await button(page, 'Cancelar a release').click();
  await expect(page.getByTestId('release-notice')).toContainText('Feche as abas');
  await page.keyboard.press('Escape');
  await page.keyboard.press('Control+W');
  await expect(panel).toHaveCount(0);
  await reopen(page);
  await button(page, 'Cancelar a release').click();
  await page.getByRole('dialog', { name: 'Cancelar a release' }).getByRole('button', { name: 'Cancelar a release' }).click();
  await expect(page.getByTestId('release-commit')).toHaveCount(3);
  expect(existsSync(folder)).toBe(false);
  expect(git(repo, 'branch', '--format=%(refname:short)')).toBe('main');
  await expect(box(page, 'feat: dois')).not.toBeChecked();
});

test('na main, a develop é sugerida, juntada e lançada; cancelar desfaz o merge', async () => {
  git(repo, 'switch', '-q', '-c', 'develop');
  commit('feat: pagamento por Pix', 'pix.txt', 'pix\n');
  commit('fix: frete', 'frete.txt', 'ok\n');
  git(repo, 'switch', '-q', 'main');
  commit('fix: só na main', 'main.txt', 'x\n');
  const head = git(repo, 'rev-parse', 'HEAD');
  const page = await openWindow();
  await expect(page.getByTestId('release-commit')).toHaveCount(1);
  await expect(page.getByTestId('release-hint')).toContainText('develop tem 2 commits que ainda não estão em main');
  await button(page, 'Incluir').click();
  await expect(page.getByTestId('release-commit')).toHaveCount(3);
  await expect(page.getByTestId('release-source')).toHaveValue('branch:develop');
  await expect(page.getByTestId('release-left')).toContainText('(0)');
  await expect(page.getByTestId('release-commit').filter({ hasText: 'Pix' })).toContainText('develop');
  await expect(page.getByTestId('release-hint')).toHaveCount(0);

  // Tirar e escolher pela lista dá no mesmo.
  await page.getByTestId('release-source').selectOption('');
  await expect(page.getByTestId('release-commit')).toHaveCount(1);
  await expect(page.getByTestId('release-notice')).toHaveCount(0);
  await page.getByTestId('release-source').selectOption('branch:develop');
  await expect(box(page, 'Pix')).toBeChecked();
  await toFinish(page);
  await page.getByRole('radio', { name: /Criar a tag v1\.5\.0/ }).check();
  await expect(page.getByTestId('release-local')).toContainText('Juntar develop em main');

  await page.getByTestId('release-start-button').click();
  await expect(page.getByTestId('release-finished')).toContainText('develop foi juntada em main', { timeout: 20_000 });
  await expect(page.getByTestId('release-notice')).toHaveCount(0);
  expect(existsSync(join(repo, 'pix.txt'))).toBe(true);
  expect(git(repo, 'rev-parse', 'v1.5.0^{commit}')).toBe(git(repo, 'rev-parse', 'main'));
  await button(page, 'Cancelar a release').click();
  const question = page.getByRole('dialog', { name: 'Cancelar a release' });
  await expect(question).toContainText('main volta para antes do merge de develop');
  await question.getByRole('button', { name: 'Cancelar a release' }).click();
  await button(page, '1. Commits').click();
  await expect(page.getByTestId('release-commit')).toHaveCount(3);
  await expect(page.getByTestId('release-left')).toContainText('(0)');
  expect(git(repo, 'rev-parse', 'HEAD')).toBe(head);
  expect(git(repo, 'tag')).toBe('v1.4.0');
});

test('lançar a main estando na develop: a branch aberta e as alterações não mudam', async () => {
  commit('fix: só na main', 'main.txt', 'x\n');
  git(repo, 'switch', '-q', '-c', 'develop', 'v1.4.0');
  commit('feat: pagamento por Pix', 'pix.txt', 'pix\n');
  writeFileSync(join(repo, 'total.txt'), 'mexendo\n');
  const page = await openWindow();
  const chosen = page.getByTestId('release-base');
  await expect(chosen).toHaveValue('develop');
  await expect(page.getByTestId('release-apart')).toHaveCount(0);
  await chosen.selectOption('main');
  await expect(page.getByTestId('release-from')).toContainText('main');
  await expect(page.getByTestId('release-apart')).toContainText('Você continua em develop');
  await expect(page.getByTestId('release-included')).toContainText('só na main');
  await expect(page.getByTestId('release-included')).not.toContainText('Pix');
  await expect(page.getByTestId('release-notice')).toHaveCount(0);
  await button(page, 'Incluir').click();
  await expect(page.getByTestId('release-included')).toContainText('(2)');

  // A escolha volta ao reabrir a janela.
  await page.keyboard.press('Escape');
  await reopen(page);
  await expect(chosen).toHaveValue('main');
  await expect(page.getByTestId('release-included')).toContainText('(2)');

  await toFinish(page);
  await page.getByRole('radio', { name: /Criar a tag v1\.5\.0/ }).check();
  await expect(page.getByTestId('release-local')).toContainText('Abrir main em uma pasta separada');
  await page.getByTestId('release-start-button').click();
  await expect(page.getByTestId('release-finished')).toContainText('A tag v1.5.0 foi criada', { timeout: 20_000 });
  expect(git(repo, 'rev-parse', 'v1.5.0^{commit}')).toBe(git(repo, 'rev-parse', 'main'));
  expect(existsSync(join(base, 'loja-release-1.5.0', 'pix.txt'))).toBe(true);
  await button(page, 'Concluir').click();
  await expect(page.getByTestId('release')).toHaveCount(0);
  expect(existsSync(join(base, 'loja-release-1.5.0'))).toBe(false);
  expect(git(repo, 'branch', '--show-current')).toBe('develop');
  expect(git(repo, 'status', '--porcelain')).toBe('M total.txt');
});
