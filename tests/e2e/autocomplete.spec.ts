import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { launchApp } from './helpers';

const hasGitBash = existsSync('C:\\Program Files\\Git\\bin\\bash.exe');

function project(): string {
  const dir = mkdtempSync(join(tmpdir(), 'gunslinger-auto-'));
  writeFileSync(join(dir, 'package.json'), JSON.stringify({ name: 'loja', scripts: { dev: 'vite', build: 'tsc', teste: 'vitest' } }));
  writeFileSync(join(dir, 'pnpm-lock.yaml'), '');
  mkdirSync(join(dir, 'src'));
  mkdirSync(join(dir, 'scripts'));
  const git = (...args: string[]): void => void execFileSync('git', ['-C', dir, '-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { stdio: 'ignore' });
  git('init', '-b', 'main');
  git('commit', '--allow-empty', '-m', 'x');
  git('branch', 'feature/pedidos');
  return dir;
}

function userData(cwd: string, profileId: string): string {
  const dir = mkdtempSync(join(tmpdir(), 'gunslinger-e2e-'));
  writeFileSync(join(dir, 'settings.json'), JSON.stringify({ version: 1, defaultProfile: profileId }));
  writeFileSync(
    join(dir, 'projects.json'),
    JSON.stringify({ version: 1, projects: [{ id: 'p', name: 'Loja', rootPath: cwd, defaultProfileId: null, types: { dotnet: false, node: true }, variables: {}, node: { packageManagerOverrides: {} } }] }),
  );
  writeFileSync(
    join(dir, 'commands.json'),
    JSON.stringify({ version: 1, commands: [{ id: 'c', name: 'Saudar', description: '', category: '', command: 'echo ola-{nome}', targetProfileId: null, cwd: null, projectId: null, variables: { nome: { options: [] } } }] }),
  );
  const pane = { profileId, cwd, projectId: 'p', command: null, hostId: null };
  const at = Date.now();
  writeFileSync(
    join(dir, 'state.json'),
    JSON.stringify({
      version: 1,
      sidebar: { visible: false, width: 260 },
      recents: [],
      detectedProfiles: [],
      lastSession: [{ type: 'pane', pane }],
      commandHistory: [{ command: 'echo do-historico aceito', cwd, at, exitCode: 0, count: 3 }],
    }),
  );
  return dir;
}

const bufferText = (page: Page): Promise<string> =>
  page.evaluate(() => (globalThis as unknown as { __gunslingerDebug: { bufferText(): string } }).__gunslingerDebug.bufferText());
const lastLine = async (page: Page): Promise<string> => (await bufferText(page)).trimEnd().split('\n').at(-1)!;

async function ready(page: Page, prompt: RegExp): Promise<void> {
  await expect.poll(() => bufferText(page), { timeout: 20_000 }).toMatch(prompt);
  await page.locator('[data-testid="active-terminal"] .xterm-helper-textarea').focus();
}

test('Git Bash: continuação inline, lista do projeto, branches, caminhos e variáveis', async () => {
  test.skip(!hasGitBash, 'sem Git Bash');
  const dir = project();
  const { page, close } = await launchApp({ userData: userData(dir, 'builtin.gitbash') });
  const inline = page.getByTestId('suggestion-inline');
  const list = page.getByTestId('suggestion-list');
  const clear = async (): Promise<void> => {
    await page.keyboard.press('Escape');
    // Colado ao Esc, o terminal pode ler Alt+Ctrl+C: repete até o prompt voltar limpo.
    await expect(async () => {
      await page.keyboard.press('Control+C');
      await expect.poll(() => lastLine(page), { timeout: 1000 }).toMatch(/\$$/);
    }).toPass({ timeout: 10_000 });
  };
  try {
    await ready(page, /\$\s*$/);
    // Histórico: aceita por partes, sem executar.
    await page.keyboard.type('echo do');
    await expect(inline).toHaveText('-historico aceito');
    await page.keyboard.press('Control+ArrowRight');
    await expect.poll(() => lastLine(page)).toMatch(/\$ echo do-historico$/);
    await expect(inline).toHaveText(' aceito');
    await page.keyboard.press('ArrowRight');
    await expect.poll(() => lastLine(page)).toMatch(/\$ echo do-historico aceito$/);
    await expect(inline).toHaveCount(0);
    expect((await bufferText(page)).match(/^do-historico/gm)).toBeNull();
    await clear();

    // Cursor no meio: some a continuação e → volta a ser do shell.
    await page.keyboard.type('echo do');
    await expect(inline).toBeVisible();
    await page.keyboard.press('ArrowLeft');
    await expect(inline).toHaveCount(0);
    await page.keyboard.press('ArrowRight');
    await expect(inline).toBeVisible();
    expect(await lastLine(page)).toMatch(/\$ echo do$/);
    await clear();

    // Lista com os scripts do projeto.
    await page.keyboard.type('pnpm ');
    await page.keyboard.press('Control+Space');
    for (const text of ['pnpm dev', 'pnpm build', 'pnpm teste']) await expect(list.getByRole('option').filter({ hasText: text }).filter({ hasText: 'Projeto' })).toBeVisible();
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('Enter');
    await expect(list).toHaveCount(0);
    await expect.poll(() => lastLine(page)).toMatch(/\$ pnpm build$/);
    await clear();

    await page.keyboard.type('git switch fe');
    await expect(inline).toHaveText('ature/pedidos');
    await clear();

    await page.keyboard.type('cd s');
    await page.keyboard.press('Control+Space');
    await expect(list.getByRole('option')).toHaveCount(2);
    await expect(list).toContainText('src/');
    await expect(list).toContainText('Arquivo');
    await clear();

    // Comando salvo com variável: pede o valor e insere sem executar.
    await page.keyboard.type('echo ola');
    await page.keyboard.press('Control+Space');
    await list.getByRole('option').filter({ hasText: 'Saudar' }).click();
    await expect(page.locator('#var-nome')).toBeFocused();
    await page.keyboard.type('mundo');
    await page.keyboard.press('Enter');
    await expect.poll(() => lastLine(page)).toMatch(/\$ echo ola-mundo$/);
    expect((await bufferText(page)).match(/^ola-mundo/gm)).toBeNull();
    await clear();

    // Tab sem a lista é do shell (completa o arquivo).
    await page.keyboard.type('cat pack');
    await page.keyboard.press('Tab');
    await expect.poll(() => lastLine(page)).toMatch(/\$ cat package\.json$/);
    await clear();

    // Tela cheia: nada aparece.
    await page.keyboard.type('vim -u NONE');
    await page.keyboard.press('Enter');
    await expect.poll(() => bufferText(page)).toMatch(/^~/m);
    await page.keyboard.type('iecho do');
    await expect.poll(() => bufferText(page)).toContain('echo do');
    await page.waitForTimeout(200);
    await expect(inline).toHaveCount(0);
    await page.keyboard.press('Escape');
    await page.keyboard.type(':q!');
    await page.keyboard.press('Enter');
  } finally {
    await close();
  }
});

for (const [profileId, prompt, inlineOn] of [['builtin.powershell', />\s*$/, false], ['builtin.cmd', />\s*$/, true]] as const) {
  test(`${profileId}: inline ${inlineOn ? 'ligada' : 'desligada'} e lista por Ctrl+Space`, async () => {
    const dir = project();
    const { page, close } = await launchApp({ userData: userData(dir, profileId) });
    try {
      await ready(page, prompt);
      await page.keyboard.type('git st');
      if (inlineOn) await expect(page.getByTestId('suggestion-inline')).toHaveText('ash');
      else {
        await expect.poll(() => lastLine(page)).toMatch(/git st$/);
        await page.waitForTimeout(200);
        await expect(page.getByTestId('suggestion-inline')).toHaveCount(0);
      }
      await page.keyboard.press('Control+Space');
      const list = page.getByTestId('suggestion-list');
      await list.getByRole('option').filter({ hasText: 'git status' }).click();
      await expect.poll(() => lastLine(page)).toMatch(/>\s?git status$/);
      await page.keyboard.press('Enter');
      await expect.poll(() => bufferText(page)).toContain('On branch main');
    } finally {
      await close();
    }
  });
}
