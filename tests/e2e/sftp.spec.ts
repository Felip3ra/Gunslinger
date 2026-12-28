import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import type { SftpFixture } from '../../src/main/ssh/testing/sftp-test-server';
import { startTestServer, type TestServer } from '../../src/main/ssh/testing/ssh-test-server';
import { launchApp } from './helpers';

const PASSWORD = 'segredo';
let base: string;
let local: string;
let home: string;
let fx: SftpFixture;
let ssh: TestServer;

test.beforeEach(async () => {
  base = mkdtempSync(join(tmpdir(), 'gunslinger-e2e-sftp-'));
  local = join(base, 'local');
  home = join(base, 'servidor', 'home');
  mkdirSync(local);
  mkdirSync(home, { recursive: true });
  fx = { root: join(base, 'servidor'), modes: new Map(), delayMs: 0, denied: new Set() };
  ssh = await startTestServer({ password: PASSWORD, sftp: fx });
});
test.afterEach(async () => {
  await ssh.close();
  rmSync(base, { recursive: true, force: true, maxRetries: 5 });
});

/** Configuração com um host e, se pedido, um painel SFTP na última sessão. */
function userData(restored = false): string {
  const dir = join(base, 'dados');
  mkdirSync(dir);
  // "Editor" que só registra o arquivo aberto.
  const editor = join(base, 'editor.js');
  writeFileSync(editor, `require('fs').writeFileSync(${JSON.stringify(join(base, 'aberto.txt'))}, process.argv[2])`);
  writeFileSync(
    join(dir, 'settings.json'),
    JSON.stringify({ version: 1, defaultProfile: 'builtin.cmd', ssh: { agent: 'off', keepaliveSec: 0, connectTimeoutSec: 10 }, editor: { command: 'node', args: [editor, '{file}'] } }),
  );
  writeFileSync(join(dir, 'hosts.json'), JSON.stringify({ version: 1, groups: [], hosts: [{ id: 'vm', name: 'homolog', address: '127.0.0.1', port: ssh.port, username: 'deploy', groupId: null, color: null, tags: [] }] }));
  if (restored) {
    const pane = { profileId: null, cwd: null, projectId: null, command: null, hostId: null, sftp: { hostId: 'vm', localPath: local, remotePath: '/home' } };
    writeFileSync(join(dir, 'state.json'), JSON.stringify({ version: 1, sidebar: { visible: true, width: 200 }, recents: [], lastSession: [{ type: 'pane', pane }] }));
  }
  return dir;
}

async function authenticate(page: Page): Promise<void> {
  const prompt = page.getByTestId('ssh-prompt');
  await expect(prompt).toHaveAttribute('data-kind', 'hostKey-new');
  await prompt.getByRole('button', { name: 'Confiar e conectar' }).click();
  await expect(prompt).toHaveAttribute('data-kind', 'password');
  await page.getByTestId('ssh-prompt-input').fill(PASSWORD);
  await prompt.getByRole('button', { name: 'Continuar' }).click();
}
const column = (page: Page, side: 'local' | 'remote') => page.getByTestId(`sftp-${side}`);
const file = (page: Page, side: 'local' | 'remote', name: string) => column(page, side).getByRole('option').filter({ has: page.getByTitle(name, { exact: true }) });
/** O diálogo só aceita teclas e cliques depois que as teclas anteriores são soltas. */
const dialogButton = (page: Page, name: string) => page.getByTestId('dialog').getByRole('button', { name, exact: true });

test('painel restaurado desconectado; copiar pasta, conflito, cancelar, permissões, excluir e editar', async () => {
  test.setTimeout(90_000);
  const data = randomBytes(300_000);
  mkdirSync(join(local, 'app', 'sub'), { recursive: true });
  writeFileSync(join(local, 'app', 'sub', 'a.bin'), data);
  writeFileSync(join(local, 'nota.txt'), 'local');
  writeFileSync(join(home, 'nota.txt'), 'servidor');
  writeFileSync(join(home, '.oculto'), '');
  writeFileSync(join(home, 'deploy.sh'), '#!/bin/sh');
  writeFileSync(join(home, 'appsettings.json'), '{"a":1}');
  const { app, page, close } = await launchApp({ userData: userData(true) });
  try {
    await expect(page.getByTestId('sftp-disconnected')).toContainText('homolog');
    expect(ssh.connections()).toBe(0);
    await page.getByTestId('sftp-disconnected').getByRole('button', { name: 'Conectar' }).click();
    await authenticate(page);
    await expect(file(page, 'remote', 'deploy.sh')).toContainText('rw-r--r--');
    await expect(file(page, 'remote', '.oculto')).toHaveCount(0);
    await page.getByLabel('Mostrar arquivos ocultos').check();
    await expect(file(page, 'remote', '.oculto')).toBeVisible();

    // Pasta por arrastar entre as colunas.
    await file(page, 'local', 'app').dragTo(column(page, 'remote').getByRole('listbox'));
    await expect(file(page, 'remote', 'app')).toBeVisible();
    await expect(page.getByTestId('transfer-row')).toHaveAttribute('data-status', 'done');
    expect(readFileSync(join(home, 'app', 'sub', 'a.bin')).equals(data)).toBe(true);
    // E de volta, com o botão, a partir de dentro da pasta.
    await file(page, 'remote', 'app').dblclick();
    await expect(column(page, 'remote').getByLabel('Caminho (homolog)')).toHaveValue('/home/app');
    await file(page, 'remote', 'sub').click();
    await column(page, 'remote').getByRole('button', { name: 'Baixar', exact: true }).click();
    await expect(file(page, 'local', 'sub')).toBeVisible();
    await expect.poll(() => existsSync(join(local, 'sub', 'a.bin'))).toBe(true);

    // Caminho digitado: erro sem perder a lista.
    const path = column(page, 'remote').getByLabel('Caminho (homolog)');
    await path.fill('/nada');
    await path.press('Enter');
    await expect(column(page, 'remote').getByRole('alert')).toHaveText('Pasta não encontrada');
    await path.fill('/home');
    await path.press('Enter');

    // Conflito.
    await file(page, 'local', 'nota.txt').click();
    await column(page, 'local').getByRole('button', { name: 'Enviar', exact: true }).click();
    await page.getByTestId('sftp-conflict').getByRole('button', { name: 'Manter os dois' }).click();
    await expect(file(page, 'remote', 'nota (1).txt')).toBeVisible();
    expect(readFileSync(join(home, 'nota.txt'), 'utf8')).toBe('servidor');

    // Cancelar: o parcial some.
    fx.delayMs = 60;
    writeFileSync(join(local, 'build.zip'), randomBytes(12_000_000));
    await column(page, 'local').getByRole('button', { name: 'Atualizar (Este computador)' }).click();
    await file(page, 'local', 'build.zip').click();
    await column(page, 'local').getByRole('button', { name: 'Enviar', exact: true }).click();
    await page.getByRole('button', { name: 'Cancelar build.zip' }).click();
    await expect(page.getByTestId('transfer-row').filter({ hasText: 'build.zip' })).toHaveAttribute('data-status', 'cancelled');
    fx.delayMs = 0;
    await expect.poll(() => readdirSync(home).filter((n) => n.startsWith('build'))).toEqual([]);

    // Permissões.
    await file(page, 'remote', 'deploy.sh').click();
    await column(page, 'remote').getByRole('button', { name: 'Permissões' }).click();
    const permissions = page.getByTestId('sftp-permissions');
    await expect(permissions.getByLabel('Valor octal')).toHaveValue('644');
    await permissions.getByLabel('Dono: execução').check();
    await expect(permissions.getByLabel('Valor octal')).toHaveValue('744');
    await permissions.getByRole('button', { name: 'Aplicar' }).click();
    await expect(file(page, 'remote', 'deploy.sh')).toContainText('rwxr--r--');

    // Excluir: remoto com contagem; local vai para a Lixeira.
    await file(page, 'remote', 'app').click();
    await column(page, 'remote').getByRole('button', { name: 'Excluir' }).click();
    await expect(page.getByTestId('dialog')).toContainText('Excluir 3 itens (contando o que há dentro das pastas) do servidor?');
    await dialogButton(page, 'Excluir').click();
    await expect(file(page, 'remote', 'app')).toHaveCount(0);
    expect(existsSync(join(home, 'app'))).toBe(false);
    await app.evaluate(({ shell }) => {
      const g = globalThis as unknown as { __trashed: string[] };
      g.__trashed = [];
      shell.trashItem = async (p) => void g.__trashed.push(p);
    });
    await file(page, 'local', 'nota.txt').click();
    await column(page, 'local').getByRole('button', { name: 'Excluir' }).click();
    await dialogButton(page, 'Mandar para a Lixeira').click();
    await expect.poll(() => app.evaluate(() => (globalThis as unknown as { __trashed: string[] }).__trashed)).toEqual([join(local, 'nota.txt')]);

    // Editar no editor local.
    await file(page, 'remote', 'appsettings.json').click();
    await column(page, 'remote').getByRole('button', { name: 'Editar' }).click();
    await expect.poll(() => existsSync(join(base, 'aberto.txt'))).toBe(true);
    const opened = readFileSync(join(base, 'aberto.txt'), 'utf8').trim();
    writeFileSync(opened, '{"a":22}');
    await expect(page.getByTestId('dialog')).toContainText('Enviar alterações para homolog?');
    expect(readFileSync(join(home, 'appsettings.json'), 'utf8')).toBe('{"a":1}');
    await dialogButton(page, 'Enviar alterações').click();
    await expect.poll(() => readFileSync(join(home, 'appsettings.json'), 'utf8')).toBe('{"a":22}');
  } finally {
    await close();
  }
});

test('SFTP ao lado da aba SSH usa a mesma conexão; ações de terminal não valem nele', async () => {
  writeFileSync(join(home, 'x.txt'), '');
  const { page, close } = await launchApp({ userData: userData() });
  try {
    const host = page.getByTestId('host-row').filter({ hasText: 'homolog' });
    await host.focus();
    await host.press('Enter');
    await authenticate(page);
    await expect(page.getByTestId('statusbar')).toContainText('SSH conectado');
    await page.getByTestId('open-sftp').click();
    await expect(file(page, 'remote', 'x.txt')).toBeVisible();
    await expect(page.getByTestId('ssh-prompt')).toHaveCount(0);
    expect(ssh.connections()).toBe(1);
    await expect(page.getByTestId('tab-panes')).toContainText('2');
    await expect(page.getByTestId('statusbar')).toContainText('SFTP conectado');
    // Arquivo solto do Explorer: o caminho vem do preload, e o main lê o arquivo.
    writeFileSync(join(local, 'solto.txt'), 'veio do explorer');
    await page.evaluate(() => document.body.insertAdjacentHTML('beforeend', '<input type="file" id="solto" hidden>'));
    await page.locator('#solto').setInputFiles(join(local, 'solto.txt'));
    await page.evaluate(() => {
      const dataTransfer = new DataTransfer();
      dataTransfer.items.add(document.querySelector<HTMLInputElement>('#solto')!.files![0]!);
      document.querySelector('[data-testid="sftp-remote"] [role="listbox"]')!.dispatchEvent(new DragEvent('drop', { dataTransfer, bubbles: true, cancelable: true }));
    });
    await expect(file(page, 'remote', 'solto.txt')).toBeVisible();
    expect(readFileSync(join(home, 'solto.txt'), 'utf8')).toBe('veio do explorer');
    if (process.env['GS_SHOT']) await page.screenshot({ path: process.env['GS_SHOT'] });
    await column(page, 'remote').getByRole('listbox').focus();
    await page.keyboard.press('Control+F');
    await expect(page.getByTestId('searchbar')).toHaveCount(0);
    await page.keyboard.press('Control+W');
    await expect(page.getByTestId('sftp-pane')).toHaveCount(0);
    await expect(page.getByTestId('statusbar')).toContainText('SSH conectado');
  } finally {
    await close();
  }
});
