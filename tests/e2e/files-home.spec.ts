import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { bufferText, ctrlClickText, launchApp, type LaunchedApp } from './helpers';

const configDir = mkdtempSync(join(tmpdir(), 'gs-git-cfg-'));
const env = { GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: join(configDir, 'config') };
writeFileSync(env.GIT_CONFIG_GLOBAL, '[user]\n\tname = Ana\n\temail = ana@exemplo.com\n[init]\n\tdefaultBranch = main\n[core]\n\tautocrlf = false\n');
test.afterAll(() => rmSync(configDir, { recursive: true, force: true }));

const CODE = 'namespace Loja;\r\n\r\npublic class Pedido\r\n{\r\n    public int Total { get; set; }\r\n    // preço com acento\r\n    public string Nome() => "Pedido";\r\n}\r\n';
let base: string;
let userData: string;
let app: LaunchedApp;

const git = (cwd: string, ...args: string[]): string => execFileSync('git', args, { cwd, env: { ...process.env, ...env }, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const settings = (extra: object = {}): void => writeFileSync(join(userData, 'settings.json'), JSON.stringify({ version: 1, defaultProfile: 'builtin.cmd', ...extra }));
const shot = async (page: Page, name: string): Promise<void> => {
  if (process.env['GS_SHOTS']) await page.screenshot({ path: join(process.env['GS_SHOTS'], `${name}.png`) });
};
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const text = (page: Page) => page.getByTestId('file-editor').locator('.cm-content');
function repo(name: string): string {
  const dir = join(base, name);
  execFileSync('git', ['init', '-q', name], { cwd: base, env: { ...process.env, ...env } });
  writeFileSync(join(dir, 'Pedido.cs'), CODE);
  git(dir, 'add', '-A');
  git(dir, 'commit', '-q', '-m', 'inicial');
  return dir;
}
async function type(page: Page, line: string): Promise<void> {
  await page.locator('[data-testid="active-terminal"] .xterm-helper-textarea').focus();
  await page.keyboard.type(line);
  await page.keyboard.press('Enter');
}
async function start(): Promise<Page> {
  app = await launchApp({ userData, env });
  app.page.setDefaultTimeout(10_000);
  return app.page;
}

test.beforeEach(() => {
  base = realpathSync.native(mkdtempSync(join(tmpdir(), 'gs-files-e2e-')));
  userData = mkdtempSync(join(tmpdir(), 'gunslinger-e2e-'));
  settings();
});
test.afterEach(async () => {
  await app?.close();
  rmSync(base, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
});

test('caminho no terminal abre numa aba, na linha; editar, buscar e salvar', async () => {
  const dir = repo('loja');
  const file = join(dir, 'Pedido.cs');
  const page = await start();
  await type(page, `cd /d "${dir}"`);
  await expect(page.getByTestId('status-git')).toBeVisible();
  await type(page, 'echo Pedido.cs(5,12): error CS0103');
  await expect.poll(() => bufferText(page)).toMatch(/^Pedido\.cs\(5,12\): error/m);
  await ctrlClickText(page, 'Pedido.cs', (l) => l.startsWith('Pedido.cs(5,12)'));
  await expect(page.getByTestId('file-cursor')).toHaveText('Linha 5, coluna 12');
  await expect(text(page)).toContainText('// preço com acento');
  // Cores.
  await expect(text(page).locator('span', { hasText: /^namespace$/ })).toHaveCSS('color', 'rgb(255, 123, 114)');
  await expect(page.getByTestId('file-save')).toBeDisabled();
  await page.keyboard.type('long ');
  await expect(page.getByTestId('file-dirty')).toBeVisible();
  await page.keyboard.press('Control+s');
  await expect(page.getByTestId('file-dirty')).toHaveCount(0);
  expect(readFileSync(file, 'utf8')).toBe(CODE.replace('int Total', 'long int Total'));
  // Busca dentro do arquivo, e não no terminal.
  await page.keyboard.press('Control+f');
  await page.locator('.cm-search [name="search"]').pressSequentially('Pedido');
  await expect(page.locator('.cm-searchMatch')).toHaveCount(2);
  await expect(page.getByTestId('searchbar')).toHaveCount(0);
  await shot(page, 'arquivo');
  await page.locator('.cm-search input[name="replace"]').pressSequentially('Venda');
  await page.getByRole('button', { name: 'substituir todos' }).click();
  await page.keyboard.press('Control+s');
  await expect.poll(() => readFileSync(file, 'utf8')).toContain('public class Venda\r\n');
  await page.keyboard.press('Escape');
  // De novo pelo terminal: a mesma aba.
  await page.getByTestId('tab').first().click();
  await ctrlClickText(page, 'Pedido.cs', (l) => l.startsWith('Pedido.cs(5,12)'));
  await expect(page.getByTestId('tab')).toHaveCount(2);
  await expect(page.getByTestId('file-cursor')).toHaveText('Linha 5, coluna 12');
});

test('aberto pelo painel Git; mudança de fora e fechar sem salvar', async () => {
  const dir = repo('loja');
  const file = join(dir, 'Pedido.cs');
  writeFileSync(file, CODE.replace('Total', 'Soma'));
  const page = await start();
  await type(page, `cd /d "${dir}"`);
  await page.getByTestId('status-git').click();
  await page.getByTestId('git-file-unstaged').click();
  await page.getByTestId('git-open-file').click();
  await expect(text(page)).toContainText('Soma');
  const refocus = (): Promise<unknown> => page.evaluate(() => window.dispatchEvent(new Event('focus')));
  // Sem nada por salvar, o que mudou por fora aparece sozinho.
  writeFileSync(file, CODE.replace('Total', 'Valor'));
  await refocus();
  await expect(text(page)).toContainText('Valor');
  await expect(page.getByTestId('file-dirty')).toHaveCount(0);
  // Com alterações aqui, avisa, e salvar pergunta.
  await text(page).click();
  await page.keyboard.press('Control+Home');
  await page.keyboard.type('// meu ');
  writeFileSync(file, 'de fora\n');
  await refocus();
  await expect(page.getByTestId('file-outdated')).toBeVisible();
  await shot(page, 'arquivo-mudou');
  await page.getByTestId('file-save').click();
  await button(page, 'Cancelar').click();
  expect(readFileSync(file, 'utf8')).toBe('de fora\n');
  await page.getByTestId('file-save').click();
  await button(page, 'Substituir pelo meu').click();
  await expect.poll(() => readFileSync(file, 'utf8')).toMatch(/^\/\/ meu namespace Loja;\r\n/);
  await expect(page.getByTestId('file-outdated')).toHaveCount(0);
  // Fechar com alterações pergunta.
  await text(page).click();
  await page.keyboard.type('x');
  await page.keyboard.press('Control+w');
  await button(page, 'Cancelar').click();
  await expect(page.getByTestId('file-editor')).toBeVisible();
  await page.keyboard.press('Control+w');
  await button(page, 'Não salvar').click();
  await expect(page.getByTestId('file-editor')).toHaveCount(0);
  expect(readFileSync(file, 'utf8')).not.toContain('x//');
  expect(existsSync(file)).toBe(true);
});

test('arquivo binário fica para o editor de fora', async () => {
  const dir = repo('loja');
  writeFileSync(join(dir, 'dados.txt'), Buffer.from([1, 0, 2]));
  const page = await start();
  await type(page, `cd /d "${dir}"`);
  await page.getByTestId('status-git').click();
  await page.getByTestId('git-file-untracked').dblclick();
  await expect(page.getByTestId('file-problem')).toContainText('binário');
  await expect(page.getByTestId('file-problem').getByRole('button', { name: 'Abrir no seu editor' })).toBeVisible();
});

test('tela inicial: repositórios recentes com branch e alterações, abertos com um clique', async () => {
  const [loja, api] = [repo('loja'), repo('api')];
  git(api, 'switch', '-q', '-c', 'develop');
  settings({ session: { restore: false } });
  let page = await start();
  // Sem nenhum recente, começa num terminal.
  await type(page, `cd /d "${loja}"`);
  await expect(page.getByTestId('status-git')).toContainText('main');
  await type(page, `cd /d "${api}"`);
  await expect(page.getByTestId('status-git')).toContainText('develop');
  await expect.poll(() => readFileSync(join(userData, 'state.json'), 'utf8')).toContain('api');
  await app.close();

  writeFileSync(join(loja, 'novo.txt'), 'x');
  page = await start();
  const repos = page.getByTestId('home-repo');
  await expect(repos).toHaveCount(2);
  await expect(repos.nth(0)).toContainText('develop');
  await expect(repos.nth(0)).toContainText('Tudo commitado');
  await expect(repos.nth(1)).toContainText('Alterações sem commit');
  await shot(page, 'inicio');
  await page.getByTestId('home-search').fill('loja');
  await expect(repos).toHaveCount(1);
  await repos.click();
  await expect(page.getByTestId('git-graph')).toBeVisible();
  await expect(page.getByTestId('home-pane')).toHaveCount(0);
  await expect(page.getByTestId('tab')).toHaveCount(1);
  await expect(page.getByTestId('status-cwd')).toHaveText(loja);
  // Pelo botão, a qualquer momento; tirar da lista não toca na pasta.
  await page.getByTestId('open-home').click();
  await expect(repos.nth(0)).toContainText('loja');
  await button(page, 'Tirar api da lista').click();
  await expect(repos).toHaveCount(1);
  expect(existsSync(api)).toBe(true);
});
