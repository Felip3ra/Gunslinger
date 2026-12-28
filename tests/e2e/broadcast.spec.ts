import { mkdtempSync, writeFileSync } from 'node:fs';
import { createServer, type AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { startTestServer } from '../../src/main/ssh/testing/ssh-test-server';
import { launchApp } from './helpers';

const command = (over: object): object => ({ id: 'c1', name: 'Atualizar app', command: 'echo saida-{versao}', description: '', category: '', targetProfileId: null, cwd: null, projectId: null, variables: {}, ...over });

function userData(hosts: object[] = [], commands: object[] = []): string {
  const dir = mkdtempSync(join(tmpdir(), 'gunslinger-e2e-transm-'));
  writeFileSync(join(dir, 'settings.json'), JSON.stringify({ version: 1, defaultProfile: 'builtin.cmd', ssh: { agent: 'off', keepaliveSec: 0, connectTimeoutSec: 5 } }));
  writeFileSync(join(dir, 'hosts.json'), JSON.stringify({ version: 1, groups: [], hosts }));
  writeFileSync(join(dir, 'commands.json'), JSON.stringify({ version: 1, commands }));
  return dir;
}

/** Texto de cada painel, na ordem em que foram abertos. */
const texts = (page: Page): Promise<string[]> => page.evaluate(() => (window as unknown as { __gunslingerDebug: { allText(): string[] } }).__gunslingerDebug.allText());
// Sem as quebras: num painel estreito, o texto procurado pode se partir entre duas linhas.
const count = async (page: Page, needle: string): Promise<number> => (await texts(page)).filter((t) => t.replace(/\n/g, '').includes(needle)).length;

async function threePanes(page: Page): Promise<void> {
  for (const n of [1, 2, 3]) {
    if (n > 1) {
      await page.keyboard.press('Control+P');
      await page.keyboard.type('Dividir painel à direita');
      await page.keyboard.press('Enter');
    }
    await expect.poll(async () => (await texts(page)).filter((t) => />\s*$/.test(t)).length).toBe(n);
  }
}

test('digita, interrompe e cola em todos os painéis; painel retirado fica de fora; não volta ao reabrir', async () => {
  const dir = userData();
  const first = await launchApp({ userData: dir });
  const { app, page } = first;
  try {
    await page.keyboard.press('Control+Shift+I');
    await expect(page.getByTestId('broadcast-badge')).toHaveCount(0);
    await threePanes(page);
    await page.keyboard.press('Control+Shift+I');
    await expect(page.getByTestId('broadcast-badge')).toHaveText(['Transmitindo', 'Transmitindo', 'Transmitindo']);
    await expect(page.getByTestId('tab-broadcast')).toBeVisible();

    await page.keyboard.type('echo um-%RANDOM%-fim');
    await page.keyboard.press('Enter');
    await expect.poll(async () => (await texts(page)).filter((t) => /^um-\d+-fim/m.test(t)).length).toBe(3);
    // Tecla morta: o navegador entrega o caractere composto, sem keydown dele.
    await page.keyboard.insertText('rem á');
    await expect.poll(() => count(page, 'rem á')).toBe(3);
    await page.keyboard.press('Escape');
    // Espera a linha sumir: colada ao Esc, a próxima tecla poderia virar Alt+tecla.
    await expect.poll(() => count(page, 'rem á')).toBe(0);

    await page.keyboard.type('ping -n 60 127.0.0.1');
    await page.keyboard.press('Enter');
    await expect.poll(() => count(page, 'TTL=')).toBe(3);
    await page.keyboard.press('Control+C');
    await expect.poll(async () => (await texts(page)).filter((t) => /\^C[\s\S]*>\s*$/.test(t)).length).toBe(3);

    // Retira o primeiro painel pelo selo.
    await page.getByTestId('broadcast-badge').first().click();
    await expect(page.getByTestId('broadcast-badge').first()).toHaveText('Fora da transmissão');
    await page.keyboard.type('echo dois-%OS%');
    await page.keyboard.press('Enter');
    await expect.poll(() => count(page, 'dois-Windows_NT')).toBe(2);
    expect((await texts(page))[0]).not.toContain('dois-');

    // Várias linhas: pergunta, e "só neste painel" não transmite.
    await app.evaluate(({ clipboard }) => clipboard.writeText('echo tres-%OS%\r\necho quatro-%OS%\r\n'));
    await page.keyboard.press('Control+V');
    const dialog = page.getByTestId('dialog');
    await expect(dialog.getByRole('button', { name: 'Colar em 2 painéis' })).toBeVisible();
    expect(await count(page, 'tres-')).toBe(0);
    await dialog.getByRole('button', { name: 'Colar só neste painel' }).click();
    await expect.poll(() => count(page, 'quatro-Windows_NT')).toBe(1);
    await page.keyboard.press('Control+V');
    await dialog.getByRole('button', { name: 'Colar em 2 painéis' }).click();
    await expect.poll(() => count(page, 'quatro-Windows_NT')).toBe(2);

    // Menu da aba.
    await page.getByTestId('tab').click({ button: 'right' });
    await expect(page.getByRole('menuitemcheckbox').first()).toHaveAttribute('aria-checked', 'false');
    await page.keyboard.press('Escape');
    // A sessão é gravada com atraso.
    await page.waitForTimeout(1000);
  } finally {
    await first.close();
  }
  const again = await launchApp({ userData: dir });
  try {
    await expect(again.page.getByTestId('tab-panes')).toContainText('3');
    await expect(again.page.getByTestId('broadcast-badge')).toHaveCount(0);
  } finally {
    await again.close();
  }
});

test('"Executar em…": painéis de abas diferentes e hosts, com aviso do que falhou', async () => {
  const ssh = await startTestServer({ password: 'segredo' });
  const closed = createServer();
  await new Promise<void>((r) => closed.listen(0, '127.0.0.1', r));
  const deadPort = (closed.address() as AddressInfo).port;
  await new Promise((r) => closed.close(r));
  const host = (id: string, port: number): object => ({ id, name: id, address: '127.0.0.1', port, username: 'deploy', groupId: null, color: null, tags: [] });
  const { page, close } = await launchApp({ userData: userData([host('hml-1', ssh.port), host('hml-2', deadPort)], [command({ targetProfileId: 'builtin.powershell' })]) });
  try {
    await expect.poll(async () => (await texts(page)).every((t) => />\s*$/.test(t))).toBe(true);
    await page.getByRole('button', { name: 'Nova aba' }).click();
    await expect.poll(async () => (await texts(page)).filter((t) => />\s*$/.test(t)).length).toBe(2);

    await page.getByTestId('command-row').click({ button: 'right' });
    await page.getByRole('menuitem', { name: 'Executar em…' }).click();
    const dialog = page.getByTestId('run-in-dialog');
    await expect(dialog.getByTestId('run-in-target')).toHaveCount(4);
    for (const i of [0, 1, 2, 3]) await dialog.getByRole('checkbox').nth(i).check();
    await expect(dialog.getByRole('button', { name: 'Executar em 4 alvos' })).toBeDisabled();
    await dialog.getByLabel('versao').fill('2.0');
    await expect(dialog.getByTestId('run-in-preview').first()).toContainText('echo saida-2.0');
    await expect(dialog.getByTestId('run-in-preview').first()).toContainText('o comando foi definido para');
    await dialog.getByRole('button', { name: 'Executar em 4 alvos' }).click();

    const prompt = page.getByTestId('ssh-prompt');
    await expect(prompt).toHaveAttribute('data-kind', 'hostKey-new');
    await prompt.getByRole('button', { name: 'Confiar e conectar' }).click();
    await page.getByTestId('ssh-prompt-input').fill('segredo');
    await prompt.getByRole('button', { name: 'Continuar' }).click();
    await expect.poll(() => ssh.received.join('\n')).toContain('echo saida-2.0');
    await expect.poll(async () => (await texts(page)).slice(0, 2).filter((t) => /^saida-2\.0/m.test(t)).length).toBe(2);
    await expect(page.getByText(/^Não executado em hml-2: /)).toBeVisible();
    await expect(page.getByTestId('tab')).toHaveCount(3);
    expect(ssh.received.filter((l) => l.includes('saida-2.0'))).toHaveLength(1);
  } finally {
    await close();
    await ssh.close();
  }
});
