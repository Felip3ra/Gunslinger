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
let app: LaunchedApp;

const git = (cwd: string, ...args: string[]): string => execFileSync('git', args, { cwd, env: { ...process.env, ...env }, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const write = (name: string, text: string): void => writeFileSync(join(repo, name), text);
const text = (name: string): string => readFileSync(join(repo, name), 'utf8');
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

const label = (page: Page, name: string) => page.getByTestId('git-ref').filter({ hasText: new RegExp(`^${name}$`) });
const row = (page: Page, subject: string) => page.getByTestId('git-commit').filter({ hasText: subject });
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const choice = (page: Page) => page.getByTestId('git-choice');
const shot = async (page: Page, name: string): Promise<void> => {
  if (process.env['GS_SHOTS']) await page.screenshot({ path: join(process.env['GS_SHOTS'], `${name}.png`) });
};
const conflict = (page: Page, name: string) => page.getByTestId('git-file-conflict').filter({ hasText: name });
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

test('arrastar branches: cancelar, merge, desfazer', async () => {
  git(repo, 'switch', '-q', '-c', 'feat');
  commit('na feat', 'f.txt', 'f\n');
  git(repo, 'switch', '-q', 'main');
  commit('na main', 'm.txt', 'm\n');
  const [main, feat] = [hash('main'), hash('feat')];
  const page = await openPanel();

  await label(page, 'feat').dragTo(label(page, 'main'));
  await expect(page.getByTestId('git-choice-text')).toContainText('Muda main');
  await expect(choice(page)).toContainText('git merge --ff --no-edit feat');
  await expect(button(page, 'Cancelar')).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(choice(page)).toHaveCount(0);
  expect([hash('main'), hash('feat')]).toEqual([main, feat]);

  await label(page, 'feat').dragTo(label(page, 'main'));
  await button(page, 'Fazer merge').click();
  await expect(row(page, "Merge branch 'feat'")).toBeVisible();
  expect(hash('feat')).toBe(feat);

  await page.getByTestId('git-undo').click();
  await button(page, 'Desfazer').click();
  await expect(row(page, "Merge branch 'feat'")).toHaveCount(0);
  await expect(page.getByTestId('git-undo')).toHaveCount(0);
  expect(hash()).toBe(main);
});

test('conflitos: rebase com lados pelo nome, continuar bloqueado, marcadores e abortar merge', async () => {
  commit('b', 'b.txt', 'b\n');
  git(repo, 'switch', '-q', '-c', 'feat');
  write('b.txt', 'b da feat\n');
  commit('na feat', 'a.txt', 'da feat\n');
  git(repo, 'switch', '-q', 'main');
  write('b.txt', 'b da main\n');
  commit('na main', 'a.txt', 'da main\n');
  const main = hash();
  const page = await openPanel();

  await label(page, 'feat').dragTo(label(page, 'main'));
  await button(page, 'Fazer merge').click();
  await expect(page.getByTestId('git-ongoing')).toContainText('Faltam 2 arquivos.');
  await page.getByTestId('git-abort').click();
  await button(page, 'Abortar').click();
  await expect(page.getByTestId('git-ongoing')).toHaveCount(0);
  expect(hash()).toBe(main);
  expect(text('a.txt')).toBe('da main\n');

  // Rebase de feat, que não é a atual: o painel troca antes.
  await label(page, 'feat').dragTo(label(page, 'main'));
  await choice(page).getByLabel('Rebase: refazer feat por cima de main').check();
  await expect(choice(page)).toContainText('o painel troca para feat');
  await button(page, 'Fazer rebase').click();
  await expect(page.getByTestId('git-ongoing')).toContainText('Rebase em andamento (1 de 1)');
  await conflict(page, 'a.txt').getByRole('button', { name: /^Ficar com feat/ }).click();
  await button(page, 'Ficar com esta').click();
  await expect(page.getByTestId('git-ongoing')).toContainText('Falta resolver 1 arquivo.');
  await expect(page.getByTestId('git-continue')).toBeDisabled();
  expect(text('a.txt')).toBe('da feat\n');

  await conflict(page, 'b.txt').getByRole('button', { name: 'b.txt', exact: true }).click();
  await expect(page.getByTestId('diff-add').filter({ hasText: '>>>>>>>' })).toBeVisible();
  const resolved = page.getByRole('button', { name: 'Marcar como resolvido: b.txt' });
  await resolved.click();
  await expect(page.getByTestId('dialog')).toContainText('Ainda há marcadores');
  await page.keyboard.press('Escape');
  await expect(conflict(page, 'b.txt')).toBeVisible();
  write('b.txt', 'b dos dois\n');
  await resolved.click();
  await expect(conflict(page, 'b.txt')).toHaveCount(0);
  await page.getByTestId('git-continue').click();
  await expect(page.getByTestId('git-ongoing')).toHaveCount(0);
  expect(git(repo, 'log', '--format=%s', 'feat')).toBe('na feat\nna main\nb\ninicial');
  await expect(page.getByTestId('git-undo')).toContainText('rebase');
});

test('stash: guardar, retirar, excluir o escolhido e troca de branch bloqueada', async () => {
  git(repo, 'switch', '-q', '-c', 'feat');
  commit('na feat', 'a.txt', 'da feat\n');
  git(repo, 'switch', '-q', 'main');
  write('a.txt', 'local\n');
  write('novo.txt', 'n\n');
  const page = await openPanel();
  await page.getByTitle('Mostrar ou esconder as branches').click();
  const stash = page.getByTestId('git-stash');

  await page.getByTestId('git-stash-button').click();
  await page.getByLabel('Mensagem do stash').fill('meio do caminho');
  await page.getByTestId('git-form').getByRole('button', { name: 'Guardar' }).click();
  await expect(stash).toHaveText('On main: meio do caminho');
  await expect(page.getByTestId('git-stash-row')).toBeVisible();
  await expect.poll(() => git(repo, 'status', '--porcelain')).toBe('');
  await stash.click();
  await expect(page.getByTestId('git-file-commit')).toHaveCount(2);
  await stash.click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Retirar (aplica e tira da lista)' }).click();
  await expect(stash).toHaveCount(0);
  expect(text('a.txt')).toBe('local\n');

  // A troca perderia a alteração: o Git recusa, e o painel oferece guardar.
  await page.getByTestId('git-branch').filter({ hasText: 'feat' }).dblclick();
  await button(page, 'Guardar e tentar de novo').click();
  await expect(page.getByTestId('git-current')).toContainText('feat');
  await expect(stash).toHaveCount(1);

  // Outro stash entra pelo terminal com a confirmação aberta: só o escolhido sai.
  await stash.click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Excluir…' }).click();
  await expect(page.getByTestId('dialog')).toBeVisible();
  write('a.txt', 'por fora\n');
  git(repo, 'stash', 'push', '-q', '-m', 'por fora');
  await button(page, 'Excluir').click();
  // Em lista: por um instante os dois stashes aparecem, e um localizador único desistiria ali.
  await expect(stash).toHaveText(['On feat: por fora']);
  expect(git(repo, 'stash', 'list', '--format=%gs')).toBe('On feat: por fora');
});

test('fechar o terminal ao lado e voltar commits (reset HEAD~N)', async () => {
  commit('dois', 'b.txt', '2\n');
  commit('tres', 'c.txt', '3\n');
  const page = await openPanel();
  const panes = page.locator('.terminal-group.active .terminal-pane');
  await expect(panes).toHaveCount(2);
  await shot(page, 'fechar-antes');

  // O terminal some e o painel Git fica com a aba toda; sem divisão, não há o que fechar.
  await button(page, 'Fechar este terminal').click();
  await expect(panes).toHaveCount(1);
  await expect(page.getByTestId('git-graph')).toBeVisible();
  await expect(page.getByTestId('pane-close')).toHaveCount(0);

  // O terminal embaixo, aberto pela linha de comando, sai do mesmo jeito e pode voltar.
  await page.getByTestId('git-command-line').click();
  await expect(panes).toHaveCount(2);
  await button(page, 'Fechar este terminal').click();
  await expect(panes).toHaveCount(1);

  // No último commit: reset --mixed HEAD~1.
  await menu(page, 'tres', 'Desfazer este commit…');
  await expect(choice(page)).toContainText('Voltar main 1 commit');
  await expect(choice(page).getByRole('radio', { name: 'Manter as mudanças nos arquivos reset --mixed' })).toBeChecked();
  await shot(page, 'desfazer-commit');
  await button(page, 'Levar a branch').click();
  await expect(page.getByTestId('git-file-untracked')).toHaveCount(1);
  expect(git(repo, 'log', '--format=%s')).toBe('dois\ninicial');
  await page.getByTestId('git-undo').click();
  await button(page, 'Desfazer').click();
  await expect(row(page, 'tres')).toBeVisible();

  // Pelo menu Mais: HEAD~N.
  await page.getByTestId('git-more').click();
  await page.getByTestId('git-more-menu').getByRole('menuitem', { name: /Voltar commits/ }).click();
  const form = page.getByTestId('git-form');
  await expect(form).toContainText('dois');
  await form.getByLabel('Quantos commits voltar').fill('3');
  await expect(form.getByRole('alert')).toContainText('Escolha de 1 a 2');
  await form.getByLabel('Quantos commits voltar').fill('2');
  await expect(form).toContainText('inicial');
  await shot(page, 'voltar-commits');
  await page.keyboard.press('Enter');
  await expect(choice(page)).toContainText('Voltar main 2 commits');
  await button(page, 'Levar a branch').click();
  await expect(page.getByTestId('git-file-untracked')).toHaveCount(2);
  expect(git(repo, 'log', '--format=%s')).toBe('inicial');
});

test('levar a branch, reverter vários, copiar e push forçado', async () => {
  const remote = join(base, 'remoto.git');
  git(base, 'init', '-q', '--bare', remote);
  git(repo, 'remote', 'add', 'origin', remote);
  commit('dois', 'b.txt', '2\n');
  commit('tres', 'c.txt', '3\n');
  git(repo, 'push', '-q', '-u', 'origin', 'main');
  const top = hash();
  const page = await openPanel();

  // Nos arquivos (padrão), com aviso de que já está no remoto.
  await menu(page, 'inicial', 'Levar main até aqui…');
  await expect(choice(page).getByRole('radio', { name: 'Manter as mudanças nos arquivos reset --mixed' })).toBeChecked();
  await expect(choice(page)).toContainText('prefira Reverter');
  await expect(page.getByTestId('git-choice-text')).toContainText('2 commits deixam a branch');
  await button(page, 'Levar a branch').click();
  await expect(page.getByTestId('git-file-untracked')).toHaveCount(2);
  expect(hash()).toBe(hash('main'));
  await page.getByTestId('git-undo').click();
  await button(page, 'Desfazer').click();
  await expect(page.getByTestId('git-file-untracked')).toHaveCount(0);
  expect(hash()).toBe(top);

  // Descartar com alteração local: lista o arquivo e guarda antes.
  write('a.txt', 'local\n');
  await expect(page.getByTestId('git-local')).toContainText('1 arquivo');
  await menu(page, 'dois', 'Levar main até aqui…');
  await choice(page).getByLabel('Descartar as mudanças').check();
  await expect(choice(page)).toContainText('a.txt');
  await expect(choice(page).getByLabel('Guardar essas alterações em um stash antes')).toBeChecked();
  await button(page, 'Descartar e levar').click();
  await expect(page.getByTestId('git-local')).toContainText('nenhuma');
  await expect(page.getByTestId('git-stash-row')).toBeVisible();
  // São dois passos: o stash já aparece enquanto a branch ainda está no lugar antigo.
  await expect.poll(() => git(repo, 'log', '--format=%s')).toBe('dois\ninicial');

  // Copiar de volta o que saiu (ainda está em origin/main) e reverter os dois de uma vez.
  await menu(page, 'tres', 'Copiar para main…');
  await button(page, 'Copiar').click();
  await expect(row(page, 'tres')).toHaveCount(2);
  git(repo, 'commit', '-q', '--amend', '-m', 'tres de novo');
  await expect(row(page, 'tres de novo')).toBeVisible();
  await row(page, 'tres de novo').click();
  await row(page, 'dois').click({ modifiers: ['Control'] });
  await menu(page, 'dois', 'Reverter 2 commits…');
  await button(page, 'Reverter').click();
  await expect(row(page, 'Revert "dois"')).toBeVisible();
  expect(git(repo, 'ls-files')).toBe('a.txt');

  // O histórico foi reescrito: push oferece forçar, e recusa se alguém enviou antes.
  const other = join(base, 'outra');
  git(base, 'clone', '-q', remote, other);
  git(other, 'commit', '-q', '--allow-empty', '-m', 'de outra pessoa');
  git(other, 'push', '-q');
  await page.getByTestId('git-push').click();
  await expect(page.getByTestId('dialog')).toContainText('foi reescrito aqui');
  await expect(page.getByTestId('dialog')).toContainText('tres');
  await button(page, 'Forçar push').click();
  await expect(page.getByTestId('git-failure')).toContainText('O remoto mudou desde a última busca');
  expect(git(remote, 'log', '-1', '--format=%s', 'main')).toBe('de outra pessoa');
  await page.getByTestId('git-fetch').click();
  await expect(row(page, 'de outra pessoa')).toBeVisible();
  await page.getByTestId('git-push').click();
  await expect(page.getByTestId('dialog')).toContainText('nunca estiveram nesta branch');
  await button(page, 'Forçar push').click();
  await expect(row(page, 'de outra pessoa')).toHaveCount(0);
  expect(git(remote, 'rev-parse', 'main')).toBe(hash());
});

test('rebase interativo: cancelar, juntar arrastando, renomear e mover pelo teclado', async () => {
  for (const n of ['um', 'dois', 'tres']) commit(n, `${n}.txt`, `${n}\n`);
  const [before, tree] = [hash(), hash('HEAD^{tree}')];
  const page = await openPanel();
  const dialog = page.getByTestId('git-rewrite');
  const card = (name: string) => dialog.getByTestId('git-card').filter({ hasText: name });
  const result = page.getByTestId('git-rewrite-result').getByRole('listitem');

  await menu(page, 'um', 'Reorganizar daqui até main…');
  await expect(dialog.getByTestId('git-card')).toHaveCount(3);
  await expect(button(page, 'Reorganizar')).toBeDisabled();
  await card('tres').dragTo(card('dois'));
  await expect(dialog.getByTestId('git-card')).toHaveCount(2);
  await expect(result.first()).toContainText('dois (2 commits)');
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  expect(hash()).toBe(before);

  await menu(page, 'um', 'Reorganizar daqui até main…');
  await card('tres').dragTo(card('dois'));
  await expect(dialog.getByTestId('git-card')).toHaveCount(2);
  await card('dois').focus();
  await page.keyboard.press('Enter');
  await dialog.getByLabel('Mensagem do commit').fill('dois e três');
  // Esc termina a edição, sem fechar a tela.
  await page.keyboard.press('Escape');
  await expect(card('dois e três')).toBeFocused();
  await page.keyboard.press('Alt+ArrowDown');
  await expect(result.first()).toHaveText('um');
  await button(page, 'Reorganizar').click();
  await expect(row(page, 'dois e três')).toBeVisible();
  expect(git(repo, 'log', '--format=%s')).toBe('um\ndois e três\ninicial');
  expect(hash('HEAD^{tree}')).toBe(tree);
  await page.getByTestId('git-undo').click();
  await button(page, 'Desfazer').click();
  await expect(row(page, 'tres')).toBeVisible();
  expect(hash()).toBe(before);
});

test('investigar: pesquisa, histórico com renomeação, autoria e commit recuperado pelo reflog', async () => {
  commit('Cria cupom', 'cupom.txt', 'linha um\nlinha dois\nlinha tres\n');
  git(repo, 'mv', 'cupom.txt', 'desconto.txt');
  git(repo, 'commit', '-q', '-m', 'Renomeia');
  commit('Muda a segunda', 'desconto.txt', 'linha um\nLINHA DOIS\nlinha tres\n');
  commit('perdido', 'p.txt', 'p\n');
  const lost = hash();
  git(repo, 'reset', '-q', '--hard', 'HEAD~1');
  const page = await openPanel();
  const found = page.getByTestId('git-found');
  await expect(row(page, 'perdido')).toHaveCount(0);

  await page.getByTestId('git-inquire').click();
  await page.getByLabel('Procurar por').selectOption('content');
  await page.getByLabel('Texto a procurar').fill('LINHA DOIS');
  await page.keyboard.press('Enter');
  await expect(found).toHaveCount(1);
  await found.click();
  await expect(page.getByTestId('diff-add')).toHaveText(/LINHA DOIS/);

  await button(page, 'Histórico').click();
  await expect(found).toHaveCount(3);
  await found.filter({ hasText: 'Cria cupom' }).click();
  await expect(page.locator('.git-diff header')).toContainText('cupom.txt');
  await button(page, 'Ver autoria').click();
  const line = page.getByTestId('git-blame-line');
  await expect(line).toHaveCount(3);
  await expect(line.nth(1).getByRole('button')).toHaveAttribute('title', /Muda a segunda/);
  await line.nth(0).getByRole('button').click();
  await expect(page.getByTestId('git-details-message')).toHaveText('Cria cupom');

  await button(page, 'Reflog').click();
  await found.filter({ hasText: 'fora das branches' }).click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Criar branch aqui…' }).click();
  await page.getByTestId('git-form').getByLabel('Nome da branch').fill('recuperada');
  await page.getByTestId('git-form').getByLabel('Trocar para ela').uncheck();
  await page.getByTestId('git-form').getByRole('button', { name: 'Criar' }).click();
  await expect(found.filter({ hasText: 'fora das branches' })).toHaveCount(0);
  await button(page, 'Grafo').click();
  await expect(row(page, 'perdido')).toBeVisible();
  expect(hash('recuperada')).toBe(lost);
});
