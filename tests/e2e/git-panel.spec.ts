import { execFileSync } from 'node:child_process';
import { chmodSync, existsSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { launchApp, type LaunchedApp } from './helpers';

/** Config própria: assinatura ou hooks globais de quem roda os testes não interferem. */
const configDir = mkdtempSync(join(tmpdir(), 'gs-git-cfg-'));
const env = { GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: join(configDir, 'config') };
writeFileSync(env.GIT_CONFIG_GLOBAL, '[user]\n\tname = Ana\n\temail = ana@exemplo.com\n[init]\n\tdefaultBranch = main\n[core]\n\tautocrlf = false\n[advice]\n\tdetachedHead = false\n');
test.afterAll(() => rmSync(configDir, { recursive: true, force: true }));

let base: string;
let repo: string;
let app: LaunchedApp;

const git = (cwd: string, ...args: string[]): string => execFileSync('git', args, { cwd, env: { ...process.env, ...env }, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const write = (name: string, text: string): void => writeFileSync(join(repo, name), text);
const commitAll = (cwd: string, message: string): void => {
  git(cwd, 'add', '-A');
  git(cwd, 'commit', '-q', '-m', message);
};

async function launch(userData?: string): Promise<LaunchedApp> {
  const dir = userData ?? mkdtempSync(join(tmpdir(), 'gunslinger-e2e-'));
  if (!userData) writeFileSync(join(dir, 'settings.json'), JSON.stringify({ version: 1, defaultProfile: 'builtin.cmd' }));
  const launched = await launchApp({ userData: dir, env });
  launched.page.setDefaultTimeout(10_000);
  // A Lixeira de verdade não entra nos testes.
  await launched.app.evaluate(({ shell }) => {
    (globalThis as unknown as { trashed: string[] }).trashed = [];
    shell.trashItem = async (path) => {
      (globalThis as unknown as { trashed: string[] }).trashed.push(path);
      process.getBuiltinModule('fs').rmSync(path, { recursive: true });
    };
  });
  return launched;
}

async function type(page: Page, command: string): Promise<void> {
  await page.locator('[data-testid="active-terminal"] .xterm-helper-textarea').focus();
  await page.keyboard.type(command);
  await page.keyboard.press('Enter');
}

/** Terminal na pasta e painel aberto pela barra de status. */
async function openPanel(page: Page, cwd = repo): Promise<void> {
  await type(page, `cd /d "${cwd}"`);
  await page.getByTestId('status-git').click({ timeout: 10_000 });
  await expect(page.getByTestId('git-graph')).toBeVisible({ timeout: 10_000 });
}

const file = (page: Page, group: string, name: string) => page.getByTestId(`git-file-${group}`).filter({ hasText: name });
const commitRow = (page: Page, subject: string) => page.getByTestId('git-commit').filter({ hasText: subject });

test.beforeEach(() => {
  base = realpathSync.native(mkdtempSync(join(tmpdir(), 'gs-git-e2e-'))); // o nome curto (RUNNER~1) não é o que o Git devolve
  repo = join(base, 'loja');
  git(base, 'init', '-q', 'loja');
  write('a.txt', 'um\n');
  commitAll(repo, 'inicial');
});
test.afterEach(async () => {
  await app?.close();
  rmSync(base, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
});

test('arquivos: diff, preparar, arrastar, hook que recusa, commit e descarte', async () => {
  write('b.txt', 'um\n');
  commitAll(repo, 'segundo');
  app = await launch();
  const { page } = app;
  // Tela de notebook: os grupos precisam caber juntos para arrastar entre eles.
  await app.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.setSize(1024, 768));
  await openPanel(page);

  // Alterações feitas por fora aparecem sozinhas.
  write('a.txt', 'dois\n');
  write('b.txt', 'dois\n');
  write('relatório final.txt', 'novo\n');
  await expect(file(page, 'unstaged', 'a.txt')).toBeVisible({ timeout: 5000 });
  await expect(file(page, 'untracked', 'relatório final.txt')).toBeVisible();
  await expect(page.getByTestId('git-local')).toContainText('3 arquivos');

  await file(page, 'unstaged', 'a.txt').click();
  await expect(page.getByTestId('diff-del')).toHaveText(/1-um/);
  await expect(page.getByTestId('diff-add')).toHaveText(/1\+dois/);

  await page.getByRole('button', { name: 'Preparar a.txt' }).click();
  await expect(file(page, 'staged', 'a.txt')).toBeVisible();
  await file(page, 'untracked', 'relatório').dragTo(page.getByTestId('git-group-staged'));
  await expect(file(page, 'staged', 'relatório final.txt')).toBeVisible();
  await file(page, 'staged', 'relatório').dragTo(page.getByTestId('git-group-unstaged'));
  await expect(file(page, 'untracked', 'relatório final.txt')).toBeVisible();

  // Hook que recusa: nada muda e a mensagem fica.
  const hook = join(repo, '.git', 'hooks', 'pre-commit');
  writeFileSync(hook, '#!/bin/sh\necho "falta o teste"\nexit 1\n');
  chmodSync(hook, 0o755);
  await expect(page.getByTestId('git-commit-button')).toBeDisabled();
  await page.getByTestId('git-message').fill('muda a');
  await page.getByTestId('git-commit-button').click();
  await expect(page.getByTestId('git-failure')).toContainText('falta o teste');
  await expect(page.getByTestId('git-message')).toHaveValue('muda a');
  expect(git(repo, 'log', '-1', '--format=%s')).toBe('segundo');

  rmSync(hook);
  await page.getByTestId('git-message').press('Control+Enter');
  await expect(commitRow(page, 'muda a')).toBeVisible();
  await expect(page.getByTestId('git-message')).toHaveValue('');
  await expect(page.getByTestId('git-failure')).toHaveCount(0);
  expect(git(repo, 'show', '--format=', '--name-only', 'HEAD')).toBe('a.txt');

  // Descartar: Esc e Enter (foco em Cancelar) não mudam nada.
  const discard = page.getByRole('button', { name: 'Descartar b.txt' });
  await discard.click();
  await expect(page.getByTestId('dialog')).toContainText('git restore -- b.txt');
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('dialog')).toHaveCount(0);
  await discard.click();
  await expect(page.getByRole('button', { name: 'Cancelar' })).toBeFocused();
  // O diálogo só aceita Enter depois de uma tecla solta.
  await page.keyboard.press('Shift');
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('dialog')).toHaveCount(0);
  expect(readFileSync(join(repo, 'b.txt'), 'utf8')).toBe('dois\n');
  await discard.click();
  await page.getByRole('button', { name: 'Descartar', exact: true }).click();
  await expect(file(page, 'unstaged', 'b.txt')).toHaveCount(0);
  expect(readFileSync(join(repo, 'b.txt'), 'utf8')).toBe('um\n');

  await page.getByRole('button', { name: 'Descartar relatório final.txt' }).click();
  await expect(page.getByTestId('dialog')).toContainText('Lixeira');
  await page.getByRole('button', { name: 'Descartar', exact: true }).click();
  await expect(file(page, 'untracked', 'relatório')).toHaveCount(0);
  expect(await app.app.evaluate(() => (globalThis as unknown as { trashed: string[] }).trashed)).toEqual([join(repo, 'relatório final.txt')]);

  await page.getByTestId('git-log-toggle').click();
  await expect(page.getByTestId('git-log')).toContainText('git add -- a.txt');
});

test('grafo: merge, mais de 200 commits, teclado, branch num commit antigo e linha de comando', async () => {
  // fast-import: centenas de `git commit` levariam minutos.
  const who = (i: number): string => `committer Ana <ana@exemplo.com> ${1_700_000_000 + i} +0000`;
  const stream = Array.from({ length: 450 }, (_, i) => `commit refs/heads/longa\nmark :${i + 1}\n${who(i)}\ndata ${`c${i}`.length}\nc${i}\n${i === 0 ? 'from refs/heads/main^0\n' : ''}`).join('\n');
  execFileSync('git', ['fast-import', '--quiet'], { cwd: repo, input: stream, env: { ...process.env, ...env } });
  git(repo, 'switch', '-q', 'longa');
  git(repo, 'switch', '-q', '-c', 'feat');
  write('f.txt', 'f\n');
  commitAll(repo, 'na feat');
  git(repo, 'switch', '-q', 'longa');
  write('l.txt', 'l\n');
  commitAll(repo, 'na longa');
  git(repo, 'merge', '-q', '--no-edit', 'feat');

  app = await launch();
  const { page } = app;
  await openPanel(page);
  const merge = commitRow(page, "Merge branch 'feat'");
  await expect(merge.locator('.git-lanes')).toHaveAttribute('data-lanes', '2');
  await expect(merge.getByTestId('git-ref').filter({ hasText: 'longa' })).toHaveClass(/current/);

  // Um clique mostra, sem mudar nada.
  await commitRow(page, 'na feat').click();
  await expect(page.getByTestId('git-details-message')).toHaveText('na feat');
  await expect(page.getByTestId('diff-add')).toHaveText(/\+f/);
  expect(git(repo, 'branch', '--show-current')).toBe('longa');

  // Até o primeiro commit, além da primeira leitura.
  const graph = page.getByTestId('git-graph');
  await expect(async () => {
    await graph.evaluate((el) => (el.scrollTop = el.scrollHeight));
    await expect(commitRow(page, 'inicial')).toBeVisible({ timeout: 500 });
  }).toPass({ timeout: 15_000 });

  // Menu pelo teclado: branch no commit mais antigo.
  await commitRow(page, 'inicial').click();
  await graph.press('Shift+F10');
  await expect(page.getByTestId('git-commit-menu')).toBeVisible();
  await page.keyboard.press('Enter');
  const form = page.getByTestId('git-form');
  await form.getByLabel('Nome da branch').fill('minha branch');
  await expect(form.getByRole('button', { name: 'Criar' })).toBeDisabled();
  await form.getByLabel('Nome da branch').fill('antiga');
  await form.getByLabel('Trocar para ela').uncheck();
  await form.getByRole('button', { name: 'Criar' }).click();
  await expect(form).toHaveCount(0);
  await expect(commitRow(page, 'inicial').getByTestId('git-ref').filter({ hasText: 'antiga' })).toBeVisible();
  expect(git(repo, 'rev-parse', 'antiga')).toBe(git(repo, 'rev-parse', 'main'));

  // Duplo clique na etiqueta troca de branch.
  await commitRow(page, 'inicial').getByTestId('git-ref').filter({ hasText: 'antiga' }).dblclick();
  await expect(page.getByTestId('git-current')).toContainText('antiga');
  expect(git(repo, 'branch', '--show-current')).toBe('antiga');

  // Linha de comando: qualquer comando, e o grafo acompanha.
  await page.getByTestId('git-command-line').click();
  await expect(page.locator('[data-testid="active-terminal"] .xterm-helper-textarea')).toBeFocused();
  await type(page, 'git commit --allow-empty -m "pela linha"');
  await graph.evaluate((el) => (el.scrollTop = 0));
  await expect(commitRow(page, 'pela linha')).toBeVisible({ timeout: 10_000 });

  // Inserir escreve e não executa.
  write('a.txt', 'mudou\n');
  await page.getByTestId('git-local').click();
  await page.getByRole('button', { name: 'Descartar a.txt' }).click();
  await page.getByRole('button', { name: 'Inserir na linha de comando' }).click();
  await expect.poll(() => page.evaluate(() => (globalThis as unknown as { __gunslingerDebug: { bufferText(): string } }).__gunslingerDebug.bufferText().replace(/\n/g, ''))).toContain('restore -- a.txt');
  expect(readFileSync(join(repo, 'a.txt'), 'utf8')).toBe('mudou\n');
  await page.keyboard.press('Enter');
  await expect.poll(() => readFileSync(join(repo, 'a.txt'), 'utf8'), { timeout: 10_000 }).toBe('um\n');
});

test('remoto: primeiro push, recusa, pull divergente e troca de branch bloqueada', async () => {
  git(base, 'init', '-q', '--bare', 'remoto.git');
  git(repo, 'remote', 'add', 'origin', join(base, 'remoto.git'));
  git(repo, 'branch', 'outra');
  app = await launch();
  const { page } = app;
  await openPanel(page);
  await expect(page.getByTestId('git-pull')).toBeDisabled();
  await page.getByTestId('git-push').click();
  await expect(page.getByTestId('git-sync')).toHaveText('↑0 ↓0', { timeout: 10_000 });

  // Outra pessoa envia um commit.
  git(base, 'clone', '-q', 'remoto.git', 'clone');
  writeFileSync(join(base, 'clone', 'c.txt'), 'c\n');
  commitAll(join(base, 'clone'), 'de outra pessoa');
  git(join(base, 'clone'), 'push', '-q');
  write('a.txt', 'dois\n');
  commitAll(repo, 'meu');
  await expect(page.getByTestId('git-sync')).toHaveText('↑1 ↓0', { timeout: 5000 });

  await page.getByTestId('git-push').click();
  await expect(page.getByTestId('git-failure')).toContainText('Faça pull', { timeout: 10_000 });
  await page.getByTestId('git-pull').click();
  await expect(page.getByTestId('dialog')).toContainText('divergiram', { timeout: 10_000 });
  expect(git(repo, 'log', '-1', '--format=%s')).toBe('meu');
  await page.getByRole('button', { name: 'Rebase', exact: true }).click();
  await expect(page.getByTestId('git-sync')).toHaveText('↑1 ↓0', { timeout: 10_000 });
  expect(existsSync(join(repo, 'c.txt'))).toBe(true);
  await page.getByTestId('git-push').click();
  await expect(page.getByTestId('git-sync')).toHaveText('↑0 ↓0', { timeout: 10_000 });

  // A troca que perderia alterações não acontece, e o motivo aparece.
  write('a.txt', 'não commitado\n');
  await commitRow(page, 'inicial').getByTestId('git-ref').filter({ hasText: 'outra' }).dblclick();
  await expect(page.getByTestId('git-failure')).toContainText('a.txt');
  expect(git(repo, 'branch', '--show-current')).toBe('main');
  expect(readFileSync(join(repo, 'a.txt'), 'utf8')).toBe('não commitado\n');
});

test('sessão restaurada, atalho, subpasta e pasta sem repositório', async () => {
  const userData = mkdtempSync(join(tmpdir(), 'gunslinger-e2e-'));
  writeFileSync(join(userData, 'settings.json'), JSON.stringify({ version: 1, defaultProfile: 'builtin.cmd' }));
  try {
    app = await launch(userData);
    await openPanel(app.page);
    await app.page.waitForTimeout(1200);
    await app.close();

    app = await launch(userData);
    const { page } = app;
    await expect(page.getByTestId('git-graph')).toBeVisible({ timeout: 15_000 });
    await expect(commitRow(page, 'inicial')).toBeVisible();
    await expect(page.locator('[data-testid="terminal-pane"], [data-testid="active-terminal"]')).toHaveCount(1);

    // Pasta sem repositório: avisa e não cria nada.
    await page.keyboard.press('Control+t');
    await expect(page.getByTestId('tab')).toHaveCount(2);
    await expect(page.locator('.terminal-group.active [data-testid="active-terminal"]')).toBeVisible();
    await type(page, `cd /d "${base}"`);
    await expect(page.getByTestId('status-cwd')).toHaveText(base, { timeout: 5000 });
    await page.keyboard.press('Control+Shift+G');
    await expect(page.getByTestId('git-problem')).toContainText('não é um repositório Git');
    expect(existsSync(join(base, '.git'))).toBe(false);
  } finally {
    await app.close();
    rmSync(userData, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
});

test('trechos: preparar um de dois, descartar com confirmação e diff desatualizado', async () => {
  const text = (a: string, b: string): string => [a, ...Array.from({ length: 20 }, (_, i) => `linha ${i}`), b, ''].join('\n');
  write('t.txt', text('um', 'dois'));
  commitAll(repo, 'texto');
  write('t.txt', text('UM', 'DOIS'));
  app = await launch();
  const { page } = app;
  await openPanel(page);
  await file(page, 'unstaged', 't.txt').click();
  await page.getByRole('button', { name: 'Preparar o trecho 1' }).click();
  await expect(file(page, 'staged', 't.txt')).toBeVisible();
  await expect(page.getByTestId('diff-add')).toHaveCount(1);
  await expect(page.getByTestId('diff-add')).toHaveText(/DOIS/);
  expect(git(repo, 'show', ':t.txt')).toBe(text('UM', 'dois').trim());

  // Descartar o que sobrou: cancelar mantém; confirmar desfaz só esse trecho.
  const discard = page.getByRole('button', { name: 'Descartar o trecho 1' });
  await discard.click();
  await expect(page.getByTestId('dialog')).toContainText('não pode ser recuperado');
  await page.keyboard.press('Escape');
  expect(readFileSync(join(repo, 't.txt'), 'utf8')).toBe(text('UM', 'DOIS'));
  await discard.click();
  await page.getByRole('button', { name: 'Descartar', exact: true }).click();
  await expect(file(page, 'unstaged', 't.txt')).toHaveCount(0);
  expect(readFileSync(join(repo, 't.txt'), 'utf8')).toBe(text('UM', 'dois'));

  await file(page, 'staged', 't.txt').click();
  await page.getByRole('button', { name: 'Desfazer o preparo do trecho 1' }).click();
  await expect(file(page, 'staged', 't.txt')).toHaveCount(0);

  // O arquivo muda e o clique vem antes de o painel reler.
  await file(page, 'unstaged', 't.txt').click();
  const stage = page.getByRole('button', { name: 'Preparar o trecho 1' });
  await expect(stage).toBeVisible();
  const handle = (await stage.elementHandle())!;
  write('t.txt', text('outra coisa', 'dois'));
  await handle.evaluate((el) => (el as HTMLElement).click());
  await expect(page.getByTestId('git-failure')).toContainText('mudou desde');
  await expect(page.getByTestId('diff-add')).toHaveText(/outra coisa/);
  expect(git(repo, 'diff', '--cached')).toBe('');
});

test('corrigir commit e gerenciar branches, tags e remotos', async () => {
  git(base, 'init', '-q', '--bare', 'remoto.git');
  git(repo, 'switch', '-q', '-c', 'velha');
  for (const n of ['x', 'y']) {
    write(`${n}.txt`, n);
    commitAll(repo, `so na velha ${n}`);
  }
  git(repo, 'switch', '-q', 'main');
  app = await launch();
  const { page } = app;
  await openPanel(page);

  // Corrigir: a mensagem atual aparece, o rascunho volta ao desligar.
  await page.getByTestId('git-message').fill('rascunho');
  const amend = page.getByLabel('Corrigir o último');
  await amend.click();
  await expect(page.getByTestId('git-message')).toHaveValue('inicial');
  await amend.click();
  await expect(page.getByTestId('git-message')).toHaveValue('rascunho');
  await amend.click();
  await page.getByTestId('git-message').fill('inicial, corrigido');
  await page.getByTestId('git-commit-button').click();
  await expect(page.getByTestId('dialog')).toContainText('git commit --amend');
  await page.getByRole('button', { name: 'Corrigir', exact: true }).click();
  await expect(commitRow(page, 'inicial, corrigido')).toBeVisible();
  await expect(amend).not.toBeChecked();
  await expect(page.getByTestId('git-message')).toHaveValue('rascunho');
  expect(git(repo, 'log', '-1', '--format=%s')).toBe('inicial, corrigido');

  // Branches.
  await page.getByTitle('Mostrar ou esconder as branches').click();
  const row = (kind: string, name: string) => page.getByTestId(`git-${kind}`).filter({ hasText: name });
  const menu = async (kind: string, name: string, option: string): Promise<void> => {
    await row(kind, name).click({ button: 'right' });
    await page.getByRole('menuitem', { name: option }).click();
  };
  const form = page.getByTestId('git-form');
  await menu('branch', 'velha', 'Renomear…');
  await form.getByLabel('Novo nome da branch').fill('antiga');
  await form.getByRole('button', { name: 'Renomear' }).click();
  await expect(row('branch', 'antiga')).toBeVisible();
  await menu('branch', 'antiga', 'Excluir…');
  // 3: os dois da branch e o "inicial" original, que a correção tirou da main.
  await expect(page.getByTestId('dialog')).toContainText('3 commits só existem nesta branch');
  await page.keyboard.press('Escape');
  await expect(row('branch', 'antiga')).toBeVisible();

  // Remoto e tag.
  await page.getByRole('button', { name: 'Adicionar remoto' }).click();
  await form.getByLabel('Nome do remoto').fill('origin');
  await form.getByLabel('Endereço do remoto').fill(join(base, 'remoto.git'));
  await form.getByRole('button', { name: 'Adicionar' }).click();
  await expect(page.getByTestId('git-remote-name')).toHaveText('origin');
  await commitRow(page, 'inicial, corrigido').click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Criar tag aqui…' }).click();
  await form.getByLabel('Nome da tag').fill('v1');
  await form.getByRole('button', { name: 'Criar' }).click();
  await menu('tag', 'v1', 'Enviar para origin');
  await expect.poll(() => git(join(base, 'remoto.git'), 'tag')).toBe('v1');
  await menu('tag', 'v1', 'Excluir…');
  await page.getByRole('button', { name: 'Excluir', exact: true }).click();
  await expect(row('tag', 'v1')).toHaveCount(0);

  await menu('branch', 'antiga', 'Excluir…');
  await page.getByRole('button', { name: 'Excluir', exact: true }).click();
  await expect(row('branch', 'antiga')).toHaveCount(0);

  // Branch no remoto.
  await page.getByTestId('git-push').click();
  git(repo, 'push', '-q', 'origin', 'main:sobra');
  await expect(row('remote', 'origin/sobra')).toBeVisible({ timeout: 10_000 });
  await menu('remote', 'origin/sobra', 'Excluir no remoto…');
  await page.getByRole('button', { name: 'Excluir no remoto', exact: true }).click();
  await expect(row('remote', 'origin/sobra')).toHaveCount(0, { timeout: 10_000 });
  expect(git(join(base, 'remoto.git'), 'branch', '--list', 'sobra')).toBe('');
});
