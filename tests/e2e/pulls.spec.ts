import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { launchApp, type LaunchedApp } from './helpers';

let base: string;
let repo: string;
let bare: string;
let userData: string;
let app: LaunchedApp | undefined;
let env: Record<string, string>;

const git = (cwd: string, ...args: string[]): string => execFileSync('git', args, { cwd, env: { ...process.env, ...env }, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const commit = (message: string, name: string, content: string): void => {
  writeFileSync(join(repo, name), content);
  git(repo, 'add', '-A');
  git(repo, 'commit', '-q', '-m', message);
};
const shot = async (page: Page, name: string): Promise<void> => {
  if (process.env['GS_SHOTS']) await page.screenshot({ path: join(process.env['GS_SHOTS'], `${name}.png`) });
};
const calls = (): { args: string[]; input: string }[] => (existsSync(join(base, 'calls')) ? readFileSync(join(base, 'calls'), 'utf8').trim().split('\n').map((l) => JSON.parse(l)) : []);

/** `gh` falso: guarda as chamadas e responde com o que está em `pulls.json`. */
const GH = `const fs = require('fs'), path = require('path');
const at = (n) => path.join(__dirname, n), args = process.argv.slice(2);
const input = args.includes('--body-file') ? fs.readFileSync(0, 'utf8') : '';
fs.appendFileSync(at('calls'), JSON.stringify({ args, input }) + '\\n');
if (fs.existsSync(at('logged-out'))) { console.error('To get started with GitHub CLI, please run:  gh auth login'); process.exit(4); }
const pulls = JSON.parse(fs.readFileSync(at('pulls.json'), 'utf8')), flag = (n) => args[args.indexOf(n) + 1];
if (args[1] === 'list') console.log(JSON.stringify(args.includes('--head') ? pulls.filter((p) => p.headRefName === flag('--head') && p.baseRefName === flag('--base')) : pulls));
if (args[1] === 'view') console.log(JSON.stringify(pulls.find((p) => p.number === Number(args[2]))));
if (args[1] === 'create') {
  const number = 40 + pulls.length, url = 'https://github.com/ana/loja/pull/' + number;
  pulls.unshift({ number, title: flag('--title'), url, author: { login: 'ana' }, headRefName: flag('--head'), baseRefName: flag('--base'), isDraft: args.includes('--draft'), state: 'OPEN', createdAt: '2026-12-01T10:00:00Z', statusCheckRollup: [] });
  fs.writeFileSync(at('pulls.json'), JSON.stringify(pulls));
  console.log(url);
}
`;

test.beforeEach(() => {
  base = realpathSync.native(mkdtempSync(join(tmpdir(), 'gs-pulls-e2e-')));
  userData = mkdtempSync(join(tmpdir(), 'gunslinger-e2e-'));
  writeFileSync(join(userData, 'settings.json'), JSON.stringify({ version: 1, defaultProfile: 'builtin.cmd' }));
  const path = `${base};${process.env['PATH'] ?? process.env['Path'] ?? ''}`;
  env = { GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: join(base, 'config'), PATH: path, Path: path };
  // O endereço é do GitHub, mas os envios vão para uma pasta, e nada sai para a rede.
  writeFileSync(join(base, 'config'), '[user]\n\tname = Ana\n\temail = ana@exemplo.com\n[init]\n\tdefaultBranch = main\n[core]\n\tautocrlf = false\n[http]\n\tproxy = http://127.0.0.1:9\n');
  writeFileSync(join(base, 'gh.js'), GH);
  writeFileSync(join(base, 'gh.cmd'), '@node "%~dp0gh.js" %*\r\n');
  const check = (name: string, conclusion: string) => ({ __typename: 'CheckRun', workflowName: 'CI', name, status: 'COMPLETED', conclusion, detailsUrl: 'https://github.com/ana/loja/actions' });
  writeFileSync(join(base, 'pulls.json'), JSON.stringify([{ number: 12, title: 'Corrige o arredondamento', url: 'https://github.com/ana/loja/pull/12', author: { login: 'bia' }, headRefName: 'fix/total', baseRefName: 'main', isDraft: false, state: 'OPEN', reviewDecision: 'REVIEW_REQUIRED', createdAt: '2026-12-01T10:00:00Z', statusCheckRollup: [check('windows', 'SUCCESS'), check('linux', 'FAILURE')] }]));
  repo = join(base, 'loja');
  bare = join(base, 'remoto.git');
  git(base, 'init', '-q', '--bare', bare);
  git(base, 'init', '-q', 'loja');
  commit('inicial', 'package.json', '{\n  "name": "loja",\n  "version": "1.4.0"\n}\n');
  git(repo, 'tag', 'v1.4.0');
  git(repo, 'remote', 'add', 'origin', bare);
  git(repo, 'push', '-q', '-u', 'origin', 'main');
  git(repo, 'remote', 'set-url', 'origin', 'https://github.com/ana/loja.git');
  git(repo, 'remote', 'set-url', '--push', 'origin', bare);
});
test.afterEach(async () => {
  await app?.close();
  app = undefined;
  for (const dir of [base, userData]) rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
});

async function openPanel(): Promise<Page> {
  app = await launchApp({ userData, env });
  const { page } = app;
  page.setDefaultTimeout(15_000);
  await page.locator('[data-testid="active-terminal"] .xterm-helper-textarea').focus();
  await page.keyboard.type(`cd /d "${repo}"`);
  await page.keyboard.press('Enter');
  await page.getByTestId('status-git').click();
  await expect(page.getByTestId('git-graph')).toBeVisible({ timeout: 15_000 });
  return page;
}
async function more(page: Page, name: string): Promise<void> {
  await page.locator('[data-testid="git-more"]:visible').click();
  await page.getByRole('menuitem', { name }).click();
}

test('lista com os testes e abre um pull request da branch, enviando-a antes', async () => {
  git(repo, 'switch', '-q', '-c', 'feat/frete-gratis');
  commit('feat: frete grátis', 'frete.txt', 'ok\n');
  commit('test: frete', 'teste.txt', 'ok\n');
  const page = await openPanel();
  await more(page, 'Pull requests…');
  const panel = page.getByTestId('git-pulls');
  await expect(panel.getByText('Pull requests de ana/loja')).toBeVisible();
  const row = panel.getByTestId('pull').filter({ hasText: 'Corrige o arredondamento' });
  await expect(row).toContainText('esperando revisão');
  await row.getByRole('button', { name: /Corrige/ }).click();
  await expect(row.getByTestId('pull-checks').getByRole('listitem')).toHaveText([/windows/, /linux/]);
  await expect(row.getByTestId('pull-checks').getByRole('img', { name: 'falhou' })).toHaveCount(1);
  await shot(page, 'pulls-lista');

  await panel.getByRole('button', { name: 'Novo', exact: true }).click();
  const form = page.getByTestId('pull-form');
  await expect(form.getByLabel('Título')).toHaveValue('Frete gratis');
  await expect(form.getByLabel('Descrição')).toHaveValue('- feat: frete grátis\n- test: frete');
  await form.getByLabel('Título').fill('Frete grátis');
  await shot(page, 'pulls-novo');
  await form.getByRole('button', { name: 'Enviar feat/frete-gratis e abrir' }).click();
  await expect(form).toBeHidden();
  await expect(panel.getByTestId('pull').filter({ hasText: 'Frete grátis' })).toBeVisible();
  expect(git(bare, 'rev-parse', 'feat/frete-gratis')).toBe(git(repo, 'rev-parse', 'HEAD'));
  const create = calls().find((c) => c.args[1] === 'create')!;
  expect(create.args).toEqual(expect.arrayContaining(['--head', 'feat/frete-gratis', '--base', 'main', '--title', 'Frete grátis', '--repo', 'github.com/ana/loja']));
  expect(create.input).toBe('- feat: frete grátis\n- test: frete');

  // De novo: já existe.
  await panel.getByRole('button', { name: 'Novo', exact: true }).click();
  await expect(form.getByRole('alert')).toContainText('Já existe um pull request aberto');
  await page.keyboard.press('Escape');
  await expect(form).toBeHidden();
});

test('sem login, diz o que rodar', async () => {
  writeFileSync(join(base, 'logged-out'), '');
  const page = await openPanel();
  await more(page, 'Pull requests…');
  await expect(page.getByTestId('pulls-failure')).toContainText('gh auth login');
  rmSync(join(base, 'logged-out'));
  await page.getByTestId('git-pulls').getByRole('button', { name: 'Ler de novo' }).click();
  await expect(page.getByTestId('pull')).toHaveCount(1);
});

test('a release vai por pull request e espera o merge', async () => {
  commit('fix: frete', 'frete.txt', 'ok\n');
  const page = await openPanel();
  await more(page, 'Nova release…');
  await expect(page.getByTestId('release-from')).toBeVisible();
  for (const next of ['Versão', 'Notas', 'Conferir']) await page.getByRole('navigation', { name: 'Partes da release' }).getByRole('button', { name: next }).click();
  const win = page.getByTestId('release');
  await win.getByRole('radio', { name: /Abrir um pull request/ }).check();
  await expect(page.getByTestId('release-pull').getByLabel('Título')).toHaveValue('Versão 1.4.1');
  await expect(page.getByTestId('release-pull').getByLabel('Branch de destino')).toHaveValue('main');
  await expect(page.getByTestId('release-remote-steps').getByRole('listitem')).toHaveCount(5);
  await shot(page, 'release-pull');
  await page.getByTestId('release-start-button').click();
  await expect(page.getByTestId('release-waiting')).toContainText('Ainda sem merge', { timeout: 30_000 });
  await shot(page, 'release-espera');
  expect(git(bare, 'show', 'release/1.4.1:package.json')).toContain('1.4.1');
  expect(calls().find((c) => c.args[1] === 'create')!.input).toContain('Frete');
  expect(git(repo, 'tag', '-l', 'v1.4.1')).toBe('');
  await win.getByRole('button', { name: 'Conferir o merge e continuar' }).click();
  await expect(page.getByTestId('release-waiting')).toContainText('Ainda sem merge');
});
