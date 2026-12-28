import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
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
let app: LaunchedApp;

const git = (cwd: string, ...args: string[]): string => execFileSync('git', args, { cwd, env: { ...process.env, ...env }, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const write = (name: string, text: string): void => writeFileSync(join(repo, name), text);
const hash = (ref = 'HEAD'): string => git(repo, 'rev-parse', ref);
const commit = (message: string, name: string, content: string): void => {
  write(name, content);
  git(repo, 'add', '-A');
  git(repo, 'commit', '-q', '-m', message);
};

async function openPanel(): Promise<Page> {
  const userData = mkdtempSync(join(tmpdir(), 'gunslinger-e2e-'));
  writeFileSync(join(userData, 'settings.json'), JSON.stringify({ version: 1, defaultProfile: 'builtin.cmd' }));
  app = await launchApp({ userData, env });
  const { page } = app;
  page.setDefaultTimeout(10_000);
  await page.locator('[data-testid="active-terminal"] .xterm-helper-textarea').focus();
  await page.keyboard.type(`cd /d "${repo}"`);
  await page.keyboard.press('Enter');
  await page.getByTestId('status-git').click();
  await expect(page.getByTestId('git-graph')).toBeVisible({ timeout: 10_000 });
  return page;
}

const row = (page: Page, subject: string) => page.getByTestId('git-commit').filter({ hasText: subject });
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const menu = async (page: Page, subject: string, item: string): Promise<void> => {
  await row(page, subject).click({ button: 'right' });
  await page.getByRole('menuitem', { name: item }).click();
};

test.beforeEach(() => {
  base = realpathSync.native(mkdtempSync(join(tmpdir(), 'gs-git-e2e-'))); // o nome curto (RUNNER~1) não é o que o Git devolve
  repo = join(base, 'loja');
  git(base, 'init', '-q', 'loja');
  commit('inicial', 'a.txt', 'um\n');
});
test.afterEach(async () => {
  await app?.close();
  rmSync(base, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
});

test('iniciar em uma pasta sem repositório e clonar', async () => {
  const folder = join(base, 'vazia');
  mkdirSync(folder);
  const userData = mkdtempSync(join(tmpdir(), 'gunslinger-e2e-'));
  writeFileSync(join(userData, 'settings.json'), JSON.stringify({ version: 1, defaultProfile: 'builtin.cmd' }));
  app = await launchApp({ userData, env });
  const { page } = app;
  page.setDefaultTimeout(10_000);
  const palette = async (title: string): Promise<void> => {
    await page.keyboard.press('Control+P');
    await page.keyboard.type(title);
    await expect(page.getByText(title, { exact: true }).first()).toBeVisible();
    await page.keyboard.press('Enter');
  };
  await page.locator('[data-testid="active-terminal"] .xterm-helper-textarea').focus();
  await page.keyboard.type(`cd /d "${folder}"`);
  await page.keyboard.press('Enter');
  await expect(page.getByText(folder, { exact: true }).first()).toBeVisible();
  await palette('Painel Git do repositório atual');
  await button(page, 'Iniciar repositório aqui…').click();
  expect(existsSync(join(folder, '.git'))).toBe(false);
  await button(page, 'Iniciar').click();
  await expect(page.getByTestId('git-current')).toContainText('main');
  expect(existsSync(join(folder, '.git'))).toBe(true);

  await page.getByTestId('git-more').click();
  await page.getByRole('menuitem', { name: 'Clonar outro repositório…' }).click();
  const dialog = page.getByTestId('git-clone');
  await dialog.getByLabel('Endereço').fill(repo);
  await dialog.getByLabel('Criar dentro de').fill(base);
  await expect(dialog.getByLabel('Nome da pasta')).toHaveValue('loja');
  // A pasta do próprio repositório está ocupada.
  await dialog.getByRole('button', { name: 'Clonar', exact: true }).click();
  await expect(page.getByTestId('git-clone-error')).toContainText('não está vazia');
  await dialog.getByLabel('Nome da pasta').fill('copia');
  await dialog.getByRole('button', { name: 'Clonar', exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.locator('[data-testid="git-pane"]:visible').getByTestId('git-commit')).toContainText('inicial');
  expect(existsSync(join(base, 'copia', 'a.txt'))).toBe(true);
});

test('worktree: criar, abrir em outro painel e remover com aviso', async () => {
  const page = await openPanel();
  const pane = page.locator('[data-testid="git-pane"]:visible');
  if (!(await page.getByTestId('git-branches').isVisible())) await page.getByRole('button', { name: 'Mostrar ou esconder as branches' }).click();
  await button(page, 'Nova worktree').click();
  await page.getByTestId('git-form').getByLabel('Nome da branch').fill('feat/x');
  await expect(page.getByLabel('Pasta da worktree')).toHaveValue(`${repo}-feat-x`);
  await button(page, 'Criar worktree').click();
  const tree = page.getByTestId('git-worktree').filter({ hasText: 'loja-feat-x' });
  await expect(tree).toContainText('feat/x');
  await tree.click();
  await page.getByRole('menuitem', { name: 'Abrir painel Git' }).click();
  await expect(pane.getByTestId('git-current')).toContainText('feat/x');
  await page.keyboard.press('Control+W');
  await expect(pane.getByTestId('git-current')).toContainText('main');

  writeFileSync(join(`${repo}-feat-x`, 'rascunho.txt'), 'x');
  await tree.click();
  await page.getByRole('menuitem', { name: 'Remover…' }).click();
  await expect(page.getByRole('dialog')).toContainText('rascunho.txt');
  await expect(button(page, 'Cancelar')).toBeFocused();
  await button(page, 'Remover').click();
  await expect(tree).toHaveCount(0);
  expect(existsSync(`${repo}-feat-x`)).toBe(false);
  expect(hash('feat/x')).toBe(hash('main'));
});

test('bisect: do menu do grafo até o culpado e de volta à branch', async () => {
  for (let i = 1; i <= 6; i++) commit(`passo ${i}`, 'v.txt', `${i}\n`);
  const page = await openPanel();
  await menu(page, 'passo 1', 'Procurar o commit que quebrou…');
  await button(page, 'Começar a busca').click();
  const bar = page.getByTestId('git-bisect');
  await expect(bar).toContainText('5 commits suspeitos');
  await expect(row(page, 'inicial')).toHaveClass(/dimmed/);
  // O problema entrou no passo 4.
  for (let i = 0; i < 4 && !(await bar.getByText('Primeiro commit ruim').isVisible()); i++) {
    const before = await bar.innerText();
    const at = Number(git(repo, 'show', 'HEAD:v.txt'));
    await page.getByTestId(at >= 4 ? 'git-bisect-bad' : 'git-bisect-good').click();
    await expect.poll(() => bar.innerText()).not.toBe(before);
  }
  await expect(bar).toContainText('passo 4');
  await expect(row(page, 'passo 4').getByTestId('git-bisect-mark')).toHaveText('culpado');
  await expect(page.getByTestId('git-details-message')).toHaveText('passo 4');
  await button(page, 'Encerrar e voltar para main').click();
  await expect(bar).toHaveCount(0);
  await expect(page.getByTestId('git-current')).toContainText('main');
  expect(git(repo, 'branch', '--show-current')).toBe('main');
});

test('limpar: ignorados desmarcados, e só o escolhido sai', async () => {
  commit('regras', '.gitignore', '.env\nbuild/\n');
  write('.env', 'SEGREDO=1');
  write('sobra.txt', 'x');
  mkdirSync(join(repo, 'build'));
  write('build/a.o', 'x'.repeat(2048));
  const page = await openPanel();
  await page.getByTestId('git-more').click();
  await page.getByRole('menuitem', { name: 'Limpar arquivos…' }).click();
  const dialog = page.getByTestId('git-clean');
  const item = (name: string) => dialog.getByTestId('git-clean-item').filter({ hasText: name });
  await expect(item('sobra.txt')).toBeVisible();
  await expect(item('.env')).toHaveCount(0);
  await dialog.getByLabel('Mostrar os ignorados pelo .gitignore').check();
  await expect(item('build/')).toContainText('2 KB');
  await dialog.getByRole('button', { name: 'Marcar todos os novos' }).click();
  await expect(item('sobra.txt').getByRole('checkbox')).toBeChecked();
  await expect(item('.env').getByRole('checkbox')).not.toBeChecked();
  await expect(item('build/').getByRole('checkbox')).not.toBeChecked();
  await item('build/').getByRole('checkbox').check();
  await dialog.getByRole('button', { name: /^Mover para a Lixeira \(2/ }).click();
  await expect.poll(() => existsSync(join(repo, 'build'))).toBe(false);
  await expect.poll(() => existsSync(join(repo, 'sobra.txt'))).toBe(false);
  expect(existsSync(join(repo, '.env'))).toBe(true);
});
