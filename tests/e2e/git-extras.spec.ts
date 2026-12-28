import { execFileSync } from 'node:child_process';
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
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
const write = (name: string, text: string | Buffer): void => writeFileSync(join(repo, name), text);
const commitAll = (cwd: string, message: string): void => {
  git(cwd, 'add', '-A');
  git(cwd, 'commit', '-q', '-m', message);
};

async function open(settings: object = {}): Promise<Page> {
  const dir = mkdtempSync(join(tmpdir(), 'gunslinger-e2e-'));
  writeFileSync(join(dir, 'settings.json'), JSON.stringify({ version: 1, defaultProfile: 'builtin.cmd', ...settings }));
  app = await launchApp({ userData: dir, env });
  const { page } = app;
  page.setDefaultTimeout(10_000);
  await page.locator('[data-testid="active-terminal"] .xterm-helper-textarea').focus();
  await page.keyboard.type(`cd /d "${repo}"`);
  await page.keyboard.press('Enter');
  await page.getByTestId('status-git').click();
  await expect(page.getByTestId('git-graph')).toBeVisible();
  return page;
}
const file = (page: Page, group: string, name: string) => page.getByTestId(`git-file-${group}`).filter({ hasText: name });
/** Com GS_SHOTS, guarda a tela para conferência. */
const shot = async (page: Page, name: string): Promise<void> => {
  if (process.env.GS_SHOTS) await page.screenshot({ path: join(process.env.GS_SHOTS, `${name}.png`) });
};

test.beforeEach(() => {
  base = realpathSync.native(mkdtempSync(join(tmpdir(), 'gs-git-e2e-')));
  repo = join(base, 'loja');
  git(base, 'init', '-q', 'loja');
  write('a.txt', 'um\n');
  commitAll(repo, 'inicial');
});
test.afterEach(async () => {
  await app?.close();
  rmSync(base, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
});

/** PNG de 1 × 1 da cor pedida. */
const PNG = {
  red: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==', 'base64'),
  blue: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPj/HwADBwIAMCbHYQAAAABJRU5ErkJggg==', 'base64'),
};

test('diff: linhas soltas, lado a lado, espaços, palavras e imagens', async () => {
  write('preco.ts', 'const total = soma(a, b);\nconst taxa = 1;\n\tconst fim = 0;\n');
  write('logo.png', PNG.red);
  commitAll(repo, 'preço');
  write('preco.ts', 'const total = media(a, b);\nconst taxa = 2;\n  const fim = 0;\n');
  write('logo.png', PNG.blue);
  const page = await open();
  await file(page, 'unstaged', 'preco.ts').click();
  await expect(page.getByTestId('diff-del').first().locator('mark')).toHaveText('soma');
  await expect(page.getByTestId('diff-add').first().locator('mark')).toHaveText('media');

  // Só a troca da taxa: a linha antiga e a nova.
  const pick = page.getByTestId('diff-pick');
  await pick.nth(1).click();
  await pick.nth(4).click();
  await expect(page.getByTestId('git-picked')).toContainText('2 linhas');
  await shot(page, 'linhas');
  await page.getByRole('button', { name: 'Preparar 2 linhas' }).click();
  await expect(file(page, 'staged', 'preco.ts')).toBeVisible();
  expect(git(repo, 'show', ':preco.ts')).toBe('const total = soma(a, b);\nconst taxa = 2;\n\tconst fim = 0;');
  await expect(page.getByTestId('git-picked')).toHaveCount(0);

  // Pelo teclado: a primeira linha removida e, com Shift, as seguintes.
  await page.getByTestId('git-diff').focus();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Space');
  await expect(page.getByTestId('git-picked')).toContainText('1 linha');
  await page.getByRole('button', { name: 'Limpar' }).click();

  await page.getByRole('button', { name: 'Lado a lado' }).click();
  await page.getByRole('button', { name: 'Ampliar o diff' }).click();
  await expect(page.getByTestId('git-graph')).toBeHidden();
  await shot(page, 'lado-a-lado');
  const [left, right] = [await page.getByTestId('diff-del').first().boundingBox(), await page.getByTestId('diff-add').first().boundingBox()];
  expect(left!.y).toBe(right!.y);
  expect(right!.x).toBeGreaterThan(left!.x + 100);

  await page.getByTestId('diff-spaces').click();
  await expect(page.getByTestId('diff-del')).toHaveCount(1);
  await expect(page.getByTestId('diff-pick')).toHaveCount(0);
  await page.getByRole('button', { name: 'Ampliar o diff' }).click();
  await expect(page.getByTestId('git-graph')).toBeVisible();
  await file(page, 'unstaged', 'logo.png').click();
  await expect(page.getByTestId('git-images').locator('img')).toHaveCount(2);
  await expect(page.getByTestId('git-images')).toContainText('1 × 1');
  await shot(page, 'imagem');
});

test('comparar branches: arquivos, commits de cada lado e inverter', async () => {
  git(repo, 'switch', '-q', '-c', 'feat/preco');
  write('preco.ts', 'const total = 1;\n');
  commitAll(repo, 'preço novo');
  git(repo, 'switch', '-q', 'main');
  write('b.txt', 'b\n');
  commitAll(repo, 'só na main');
  const page = await open();
  await page.getByTestId('git-more').click();
  await page.getByRole('menuitem', { name: /Comparar branches/ }).click();
  const compare = page.getByTestId('git-compare');
  await expect(compare.getByLabel('Comparar a partir de')).toHaveValue('branch:main');
  await expect(compare.getByLabel('Comparar com')).toHaveValue('branch:feat/preco');
  await expect(compare.getByTestId('git-file-commit')).toHaveCount(1);
  await compare.getByTestId('git-file-commit').click();
  await expect(page.getByTestId('diff-add')).toHaveText(/const total = 1/);
  await shot(page, 'comparar');
  await compare.getByLabel('O que comparar nos arquivos').selectOption('true');
  await expect(compare.getByTestId('git-file-commit')).toHaveCount(2);
  await expect(page.getByTestId('git-diff')).toHaveCount(0);
  await compare.getByTestId('compare-to').click();
  await expect(compare.getByTestId('git-found')).toHaveText(/preço novo/);
  await compare.getByTestId('git-found').click();
  await expect(page.getByTestId('git-details-message')).toHaveText('preço novo');
  await compare.getByRole('button', { name: 'Inverter os lados' }).click();
  await expect(compare.getByTestId('compare-to')).toContainText('main (1)');
  await expect(compare.getByTestId('git-found')).toHaveText(/só na main/);
  await compare.getByRole('button', { name: 'Grafo' }).click();
  // Dois commits marcados no grafo.
  await page.getByTestId('git-commit').filter({ hasText: 'só na main' }).click();
  await page.getByTestId('git-commit').filter({ hasText: 'inicial' }).click({ modifiers: ['Control'] });
  await page.getByTestId('git-commit').filter({ hasText: 'inicial' }).click({ button: 'right' });
  await page.getByRole('menuitem', { name: /Comparar os dois/ }).click();
  await expect(compare.getByTestId('git-file-commit')).toHaveText(/b\.txt/);
});

test('commit: tipo, coautor, modelo, ignorar arquivo e busca automática', async () => {
  git(repo, 'commit', '-q', '--allow-empty', '-m', 'da Bia', '--author', 'Bia <bia@exemplo.com>');
  git(base, 'init', '-q', '--bare', 'remoto.git');
  git(repo, 'remote', 'add', 'origin', join(base, 'remoto.git'));
  git(repo, 'push', '-q', '-u', 'origin', 'main');
  const other = join(base, 'outro');
  git(base, 'clone', '-q', 'remoto.git', other);
  git(other, 'commit', '-q', '--allow-empty', '-m', 'novidade');
  git(other, 'push', '-q');
  write('x.log', 'log\n');
  write('novo.txt', 'n\n');
  const page = await open({ git: { autoFetchMinutes: 10, commitTemplates: [{ name: 'Correção', text: 'fix: \n\nCausa:' }] } });
  // Nunca buscado: a busca automática roda ao abrir.
  await expect(page.getByTestId('git-sync')).toHaveText('↑0 ↓1');
  await expect(page.getByText('loja: 1 commit novo em origin/main.')).toBeVisible();

  await page.getByRole('button', { name: 'Ignorar x.log' }).click();
  await shot(page, 'ignorar');
  await page.getByRole('menuitem', { name: /todos desta extensão/ }).click();
  await expect(file(page, 'untracked', 'x.log')).toHaveCount(0);
  await expect(file(page, 'untracked', '.gitignore')).toBeVisible();

  const message = page.getByTestId('git-message');
  await page.getByLabel('Usar um modelo de mensagem').selectOption({ label: 'Correção' });
  await expect(message).toHaveValue('fix: \n\nCausa:');
  await message.fill('novo arquivo');
  await page.getByLabel('Tipo do commit').selectOption('feat');
  await page.getByLabel('Acrescentar coautor').selectOption({ index: 1 });
  await expect(message).toHaveValue('feat: novo arquivo\n\nCo-authored-by: Bia <bia@exemplo.com>');
  await expect(page.getByLabel('Acrescentar coautor')).toBeDisabled();
  await shot(page, 'commit');
  await page.getByTestId('git-stage-all-untracked').click();
  await page.getByTestId('git-commit-button').click();
  await expect(message).toHaveValue('');
  expect(git(repo, 'log', '-1', '--format=%B')).toBe('feat: novo arquivo\n\nCo-authored-by: Bia <bia@exemplo.com>');

  await page.keyboard.press('Control+,');
  await page.getByRole('tab', { name: 'Git', exact: true }).click();
  await page.getByTestId('git-add-template').click();
  await expect(page.getByLabel('Nome do modelo 2')).toHaveValue('Modelo 2');
  await page.getByTestId('git-auto-fetch').selectOption('0');
  await shot(page, 'configuracoes');
});
