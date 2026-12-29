import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { launchApp, type LaunchedApp } from './helpers';

const configDir = mkdtempSync(join(tmpdir(), 'gs-git-cfg-'));
const env = { GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: join(configDir, 'config') };
writeFileSync(env.GIT_CONFIG_GLOBAL, '[user]\n\tname = Ana\n\temail = ana@exemplo.com\n[init]\n\tdefaultBranch = main\n[core]\n\tautocrlf = false\n');
test.afterAll(() => rmSync(configDir, { recursive: true, force: true }));

let base: string;
let repo: string;
let app: LaunchedApp;

const git = (...args: string[]): string => execFileSync('git', args, { cwd: repo, env: { ...process.env, ...env }, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const text = (): string => readFileSync(join(repo, 'Total.cs'), 'utf8');
const commit = (message: string, content: string): void => {
  writeFileSync(join(repo, 'Total.cs'), content);
  git('add', '-A');
  git('commit', '-q', '-m', message);
};

/** 60 linhas com CRLF; `changes` troca a linha pelo número (de 1). */
const file = (changes: Record<number, string> = {}): string => Array.from({ length: 60 }, (_, i) => `${changes[i + 1] ?? `linha ${i + 1};`}\r\n`).join('');

test.beforeEach(() => {
  base = realpathSync.native(mkdtempSync(join(tmpdir(), 'gs-git-e2e-')));
  repo = join(base, 'loja');
  execFileSync('git', ['init', '-q', 'loja'], { cwd: base, env: { ...process.env, ...env } });
  commit('inicial', file());
  git('switch', '-q', '-c', 'pix');
  commit('pix', file({ 5: 'var frete = Pix ? 0 : Frete;', 20: 'pix 20', 40: 'pix 40', 55: 'pix 55', 30: 'só no pix' }));
  git('switch', '-q', 'main');
  commit('arredonda', file({ 5: 'var frete = Arredonda(Frete);', 20: 'main 20', 40: 'main 40', 55: 'main 55' }));
});
test.afterEach(async () => {
  await app?.close();
  rmSync(base, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
});

const resize = (width: number, height: number): Promise<void> => app.app.evaluate(({ BrowserWindow }, size) => BrowserWindow.getAllWindows()[0]!.setSize(size.width, size.height), { width, height });

async function openPanel(userData = mkdtempSync(join(tmpdir(), 'gunslinger-e2e-'))): Promise<Page> {
  writeFileSync(join(userData, 'settings.json'), JSON.stringify({ version: 1, defaultProfile: 'builtin.cmd' }));
  app = await launchApp({ userData, env });
  const { page } = app;
  page.setDefaultTimeout(10_000);
  await page.locator('[data-testid="active-terminal"] .xterm-helper-textarea').focus();
  await page.keyboard.type(`cd /d "${repo}"`);
  await page.keyboard.press('Enter');
  await page.getByTestId('status-git').click();
  await expect(page.getByTestId('git-graph')).toBeVisible();
  await resize(1750, 900);
  return page;
}

const conflicted = (...args: string[]): void => expect(() => git(...args)).toThrow();
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const resolver = (page: Page) => button(page, 'Resolver: Total.cs');
const result = (page: Page) => page.getByTestId('merge-result');
const left = (page: Page) => page.getByTestId('merge-left');

test('merge: os dois lados, os tipos de escolha, desfazer, editar e concluir', async () => {
  conflicted('merge', '-q', 'pix');
  const before = text();
  const page = await openPanel();
  await resolver(page).click();
  // Aba própria, com a largura toda, ao lado da aba do Git.
  await expect(page.getByTestId('tab')).toHaveCount(2);
  await expect(page.getByTestId('tab').nth(1)).toContainText('Conflito: Total.cs');
  await expect(page.getByTestId('tab').nth(1)).toHaveAttribute('aria-selected', 'true');
  await expect(left(page)).toHaveText('Faltam 4 conflitos');
  await expect(page.getByTestId('merge-ours')).toContainText('Arredonda(Frete)');
  await expect(page.getByTestId('merge-theirs')).toContainText('Pix ? 0 : Frete');
  await expect(result(page)).toContainText('linha 5;');
  await expect(page.getByTestId('merge-finish')).toBeDisabled();
  const errors: string[] = [];
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  if (process.env['SHOT']) await page.screenshot({ path: `${process.env['SHOT']}-1.png` });

  // Pelo botão no próprio lado; o foco continua nele.
  const inPane = button(page, 'Conflito 1: aceitar pix');
  await inPane.click();
  await expect(inPane).toBeFocused();
  await expect(inPane).toHaveAttribute('aria-pressed', 'true');
  await expect(result(page)).toContainText('Pix ? 0 : Frete');
  await expect(left(page)).toHaveText('Faltam 3 conflitos');

  // Próximo pelo teclado: os três textos vão juntos.
  await page.keyboard.press('F8');
  await expect(page.getByTestId('merge-bar')).toContainText('Conflito 2 de 4');
  for (const id of ['merge-ours', 'merge-theirs', 'merge-result']) await expect(page.getByTestId(id).getByText('20', { exact: false }).last()).toBeInViewport();
  await button(page, 'Os dois, main primeiro').click();
  await expect(page.getByTestId('merge-status')).toContainText('mesma linha');
  if (process.env['SHOT']) await page.screenshot({ path: `${process.env['SHOT']}-2.png` });

  await page.getByTestId('merge-result').locator('.cm-content').press('Control+z');
  await expect(left(page)).toHaveText('Faltam 3 conflitos');
  await button(page, 'Os dois, pix primeiro').click();
  await button(page, 'Próximo conflito').click();
  await expect(page.getByTestId('merge-bar')).toContainText('Conflito 3 de 4');
  await button(page, 'Ignorar').click();
  await button(page, 'Próximo conflito').click();
  // O cursor já está no conflito: digitar resolve.
  await page.keyboard.type('à mão // ');
  await expect(page.getByTestId('merge-status')).toHaveText('✓ Editado à mão');
  await expect(left(page)).toHaveText('Nenhum conflito pendente');
  expect(text()).toBe(before);

  // Ir à aba do Git e pedir de novo volta para a mesma aba.
  await page.getByTestId('tab').first().click();
  await resolver(page).click();
  await expect(page.getByTestId('tab')).toHaveCount(2);
  await expect(left(page)).toBeVisible();
  // Fechar a aba e abrir de novo mantém tudo.
  await button(page, 'Voltar ao Git').click();
  await expect(page.getByTestId('tab')).toHaveCount(1);
  await expect(page.getByTestId('git-graph')).toBeVisible();
  await resolver(page).click();
  await expect(left(page)).toHaveText('Nenhum conflito pendente');
  expect(text()).toBe(before);
  await page.getByTestId('merge-finish').click();
  await expect(page.getByTestId('merge-editor')).toHaveCount(0);
  const expected = file({ 5: 'var frete = Pix ? 0 : Frete;', 20: 'pix 20\r\nmain 20', 30: 'só no pix', 55: 'à mão // linha 55;' });
  expect(text()).toBe(expected);
  await expect(page.getByTestId('git-ongoing')).toContainText('Nenhum conflito pendente');
  await page.getByTestId('git-continue').click();
  await expect(page.getByTestId('git-commit').filter({ hasText: "Merge branch 'pix'" })).toBeVisible();
  expect(errors).toEqual([]);
});

test('rebase com os lados certos, rolagem conjunta e painel estreito', async () => {
  git('switch', '-q', 'pix');
  conflicted('rebase', '-q', 'main');
  const page = await openPanel();
  await resolver(page).click();
  await expect(page.getByTestId('merge-ours')).toContainText('Arredonda(Frete)');
  await expect(page.getByTestId('merge-theirs')).toContainText('Pix ? 0 : Frete');
  await expect(page.locator('.merge-side.ours h3')).toHaveText('main');
  await expect(page.locator('.merge-side.theirs h3')).toHaveText(/^pix \(/);

  const top = (id: string): Promise<number> => page.getByTestId(id).locator('.cm-scroller').evaluate((el) => el.scrollTop);
  await page.waitForTimeout(300);
  await page.getByTestId('merge-ours').hover();
  await page.mouse.wheel(0, 500);
  await expect.poll(() => top('merge-ours')).toBeGreaterThan(300);
  const at = await top('merge-ours');
  await expect.poll(async () => Math.abs((await top('merge-theirs')) - at)).toBeLessThan(40);
  await expect.poll(async () => Math.abs((await top('merge-result')) - at)).toBeLessThan(40);

  // Estreito: a aba do conflito dividida com um terminal.
  await page.keyboard.press('Alt+Shift+=');
  await expect(page.locator('.terminal-group.active .terminal-pane')).toHaveCount(2);
  await resize(1100, 700);
  await expect(page.getByTestId('merge-theirs')).toBeHidden();
  await page.locator('.merge-switch').getByRole('button', { name: /^pix/ }).click();
  await expect(page.getByTestId('merge-theirs')).toBeVisible();
  await expect(page.getByTestId('merge-ours')).toBeHidden();
  await expect.poll(async () => Math.abs((await top('merge-theirs')) - (await top('merge-result')))).toBeLessThan(40);
  if (process.env['SHOT']) await page.screenshot({ path: `${process.env['SHOT']}-3.png` });
});

test('mudança por fora: não sobrescreve, mantém o resultado e continua do arquivo', async () => {
  conflicted('merge', '-q', 'pix');
  const page = await openPanel();
  await resolver(page).click();
  for (let i = 1; i <= 4; i++) {
    await button(page, 'Aceitar main').click();
    await page.keyboard.press('F8');
  }
  await expect(left(page)).toHaveText('Nenhum conflito pendente');
  const outside = text().replace(/<{7}[^>]*?Arredonda[^>]*>{7} pix\r\n/, 'resolvido fora\r\n');
  writeFileSync(join(repo, 'Total.cs'), outside);
  await page.getByTestId('merge-finish').click();
  await expect(page.getByTestId('merge-problem')).toContainText('mudou por fora');
  expect(text()).toBe(outside);
  await expect(result(page)).toContainText('Arredonda(Frete)');

  await button(page, 'Ler de novo…').click();
  await button(page, 'Cancelar').click();
  await expect(left(page)).toHaveText('Nenhum conflito pendente');
  await button(page, 'Ler de novo…').click();
  await button(page, 'Descartar e ler de novo').click();
  await expect(page.getByTestId('merge-ask')).toContainText('Restam 3 de 4');
  await button(page, 'Continuar do arquivo').click();
  await expect(left(page)).toHaveText('Faltam 3 conflitos');
  await expect(result(page)).toContainText('resolvido fora');

  // Fechar o painel Git fecha o conflito junto e guarda o que foi feito, sem perguntar.
  await button(page, 'Aceitar pix').click();
  await page.getByTestId('tab').first().click();
  await page.getByTestId('git-graph').focus();
  await page.keyboard.press('Control+w');
  await expect(page.getByTestId('merge-editor')).toHaveCount(0);
  await expect(page.getByTestId('tab')).toHaveCount(1);
  await page.getByTestId('status-git').click();
  await resolver(page).click();
  await expect(left(page)).toHaveText('Faltam 2 conflitos');
  await expect(result(page)).toContainText('Conflito 1: ✓ pix');
  expect(text()).toBe(outside);
});

test('rascunho depois de fechar o app, texto de antes, cores e refazer', async () => {
  conflicted('merge', '-q', 'pix');
  const before = text();
  const userData = mkdtempSync(join(tmpdir(), 'gunslinger-e2e-'));
  try {
    let page = await openPanel(userData);
    await resolver(page).click();
    await expect(page.getByTestId('merge-base')).toBeHidden();
    await button(page, 'Mostrar antes').click();
    await expect(page.getByTestId('merge-base')).toContainText('linha 5;');
    // `var` é palavra-chave de C#.
    await expect.poll(() => page.getByTestId('merge-ours').getByText('var', { exact: true }).first().evaluate((el) => getComputedStyle(el).color)).toBe('rgb(255, 123, 114)');
    if (process.env['SHOT']) await page.screenshot({ path: `${process.env['SHOT']}-4.png` });
    await button(page, 'Aceitar pix').click();
    await page.keyboard.press('F8');
    await page.keyboard.type('// rascunho ');
    await expect(left(page)).toHaveText('Faltam 2 conflitos');
    await page.waitForTimeout(1500); // a sessão e o rascunho são gravados depois de uma pausa
    await app.close();
    expect(text()).toBe(before);

    app = await launchApp({ userData, env });
    page = app.page;
    page.setDefaultTimeout(10_000);
    await expect(page.getByTestId('git-graph')).toBeVisible({ timeout: 15_000 });
    await resize(1750, 900);
    await resolver(page).click();
    await expect(left(page)).toHaveText('Faltam 2 conflitos');
    await expect(result(page)).toContainText('// rascunho linha 20;');
    await button(page, 'Aceitar main').click();
    await button(page, 'Próximo conflito').click();
    await button(page, 'Aceitar main').click();
    await page.getByTestId('merge-finish').click();
    await expect(page.getByTestId('merge-editor')).toHaveCount(0);
    expect(text()).toBe(file({ 5: 'var frete = Pix ? 0 : Frete;', 20: '// rascunho linha 20;', 30: 'só no pix', 40: 'main 40', 55: 'main 55' }));

    // Refazer: cancelar não muda; confirmar volta aos dois lados, sem o rascunho.
    const solved = text();
    await page.getByTestId('git-resolved').locator('summary').click();
    await button(page, 'Refazer: Total.cs').click();
    await expect(page.getByTestId('dialog')).toContainText('git checkout --merge');
    await button(page, 'Cancelar').click();
    expect(text()).toBe(solved);
    await button(page, 'Refazer: Total.cs').click();
    await button(page, 'Descartar e refazer').click();
    await resolver(page).click();
    await expect(left(page)).toHaveText('Faltam 4 conflitos');

    // O conflito mudou com um rascunho guardado: ele não é aplicado, mas dá para copiar.
    await button(page, 'Aceitar pix').click();
    await page.waitForTimeout(600);
    await page.keyboard.press('Control+w');
    await expect(page.getByTestId('merge-editor')).toHaveCount(0);
    // O foco voltou ao Git: fecha também o painel.
    await expect(page.getByTestId('git-graph')).toBeFocused();
    await page.keyboard.press('Control+w');
    await expect(page.getByTestId('git-pane')).toHaveCount(0);
    git('merge', '--abort');
    conflicted('merge', '-q', 'pix');
    writeFileSync(join(repo, 'Total.cs'), text().replace('linha 1;', 'linha um;'));
    await page.getByTestId('status-git').click();
    await resolver(page).click();
    await expect(page.getByTestId('merge-old')).toContainText('rascunho');
    await expect(page.getByTestId('merge-ask')).toBeVisible();
    if (process.env['SHOT']) await page.screenshot({ path: `${process.env['SHOT']}-5.png` });
  } finally {
    await app.close();
    rmSync(userData, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
});
