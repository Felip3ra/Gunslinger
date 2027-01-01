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
const input = args.includes('--body-file') || args.includes('--notes-file') ? fs.readFileSync(0, 'utf8') : '';
fs.appendFileSync(at('calls'), JSON.stringify({ args, input }) + '\\n');
if (fs.existsSync(at('logged-out'))) { console.error('To get started with GitHub CLI, please run:  gh auth login'); process.exit(4); }
const pulls = JSON.parse(fs.readFileSync(at('pulls.json'), 'utf8')), flag = (n) => args[args.indexOf(n) + 1];
if (args[0] === 'run') {
  const again = fs.existsSync(at('again'));
  const job = (databaseId, name, conclusion, step) => ({ databaseId, name, status: 'completed', conclusion, url: 'https://github.com/ana/loja/actions/runs/1/job/' + databaseId, steps: [{ name: step, status: 'completed', conclusion }] });
  if (args[1] === 'list') console.log(JSON.stringify([
    { databaseId: 52612095448, displayTitle: 'Corrige o arredondamento', workflowName: 'CI', headBranch: 'fix/total', event: 'push', status: again ? 'in_progress' : 'completed', conclusion: again ? '' : 'failure', createdAt: '2026-12-01T10:00:00Z', updatedAt: '2026-12-01T10:03:20Z', attempt: again ? 2 : 1, url: 'https://github.com/ana/loja/actions/runs/52612095448' },
    { databaseId: 5, displayTitle: 'inicial', workflowName: 'CI', headBranch: 'main', event: 'push', status: 'completed', conclusion: 'success', createdAt: '2026-12-01T09:00:00Z', updatedAt: '2026-12-01T09:02:00Z', attempt: 1, url: 'https://github.com/ana/loja/actions/runs/5' },
  ].filter((r) => !args.includes('--branch') || r.headBranch === flag('--branch'))));
  if (args.includes('--log-failed')) console.log(['##[group]Run npm test', 'total.test.ts: esperava 10, veio 9.99', '##[error]Process completed with exit code 1.'].map((l) => 'linux\\tRun npm test\\t2026-12-01T10:03:00.0000000Z ' + l).join('\\n'));
  else if (args[1] === 'view') console.log(JSON.stringify({ jobs: [job(101, 'windows', 'success', 'Run npm test'), job(102, 'linux', 'failure', 'Run npm test')] }));
  if (args[1] === 'rerun') fs.writeFileSync(at('again'), '');
  process.exit(0);
}
if (args[0] === 'release') {
  if (args[1] === 'view') {
    if (!fs.existsSync(at('published'))) { console.error('release not found'); process.exit(1); }
    console.log(JSON.stringify({ url: 'https://github.com/ana/loja/releases/tag/' + args[2], isDraft: false }));
  } else {
    fs.writeFileSync(at('published'), '');
    console.log('https://github.com/ana/loja/releases/tag/' + args[2]);
  }
  process.exit(0);
}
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

test('testes do GitHub: ver o que falhou e rodar de novo', async () => {
  const page = await openPanel();
  await more(page, 'Testes do GitHub…');
  const panel = page.getByTestId('git-runs');
  const runs = page.getByTestId('run');
  await expect(panel.getByText('Testes de ana/loja')).toBeVisible();
  await expect(runs).toHaveCount(2);
  await panel.getByRole('checkbox', { name: 'Só main' }).check();
  await expect(runs).toHaveCount(1);
  await panel.getByRole('checkbox', { name: 'Só main' }).uncheck();
  await expect(runs).toHaveCount(2);
  await runs.first().getByRole('button', { name: /Corrige o arredondamento/ }).click();
  await expect(page.getByTestId('run-job')).toHaveCount(2);
  await page.getByTestId('run-job').filter({ hasText: 'linux' }).getByRole('button', { name: 'Ver o que falhou' }).click();
  await expect(page.getByTestId('run-log')).toContainText('esperava 10, veio 9.99');
  await expect(page.getByTestId('run-log')).not.toContainText('##[');
  await shot(page, 'testes-github');
  await page.getByTestId('run-again').click();
  await expect(runs.first()).toContainText('tentativa 2');
  expect(calls().find((c) => c.args[1] === 'rerun')!.args).toEqual(['run', 'rerun', '52612095448', '--failed', '--repo', 'github.com/ana/loja']);
});

test('depois da tag enviada, publica a release no GitHub com as notas', async () => {
  commit('fix: frete', 'frete.txt', 'ok\n');
  const page = await openPanel();
  await more(page, 'Nova release…');
  await expect(page.getByTestId('release-from')).toBeVisible();
  for (const next of ['Versão', 'Notas', 'Conferir']) await page.getByRole('navigation', { name: 'Partes da release' }).getByRole('button', { name: next }).click();
  await page.getByRole('radio', { name: /Criar a tag/ }).check();
  await page.getByTestId('release-remote').selectOption('origin');
  await page.getByTestId('release-start-button').click();
  await expect(page.getByTestId('release-finished')).toContainText('enviada para origin', { timeout: 30_000 });
  // Nada é publicado sem o clique.
  await expect(page.getByTestId('release-publish-page')).toBeVisible();
  expect(calls().some((c) => c.args[0] === 'release' && c.args[1] === 'create')).toBe(false);
  await page.getByTestId('release-publish-page').getByLabel('Título').fill('Loja 1.4.1');
  await shot(page, 'publicar-github');
  await page.getByTestId('release-publish-button').click();
  await expect(page.getByTestId('release-page')).toContainText('A release v1.4.1 está publicada no GitHub.');
  const made = calls().find((c) => c.args[1] === 'create')!;
  expect(made.args).toEqual(['release', 'create', 'v1.4.1', '--verify-tag', '--title', 'Loja 1.4.1', '--notes-file', '-', '--repo', 'github.com/ana/loja']);
  expect(made.input).toContain('Frete');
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
