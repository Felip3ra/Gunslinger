import { mkdtempSync, writeFileSync } from 'node:fs';
import { createServer as createHttp, type Server as HttpServer } from 'node:http';
import { connect, createServer, type AddressInfo, type Server } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test, type ElectronApplication, type Page } from '@playwright/test';
import { startTestServer, type TestServer } from '../../src/main/ssh/testing/ssh-test-server';
import { launchApp } from './helpers';

const PASSWORD = 'segredo';
const listen = (s: Server | HttpServer): Promise<number> => new Promise((r) => s.listen(0, '127.0.0.1', () => r((s.address() as AddressInfo).port)));
async function freePort(): Promise<number> {
  const s = createServer();
  const port = await listen(s);
  await new Promise((r) => s.close(r));
  return port;
}

let ssh: TestServer;
let web: HttpServer;
let webPort: number;
test.beforeEach(async () => {
  ssh = await startTestServer({ password: PASSWORD, allowForwarding: true });
  web = createHttp((_req, res) => res.end('pagina interna'));
  webPort = await listen(web);
});
test.afterEach(async () => {
  await ssh.close();
  web.closeAllConnections();
  await new Promise((r) => web.close(r));
});

function userData(tunnels: object[]): string {
  const dir = mkdtempSync(join(tmpdir(), 'gunslinger-e2e-tunel-'));
  writeFileSync(join(dir, 'settings.json'), JSON.stringify({ version: 1, defaultProfile: 'builtin.cmd', ssh: { agent: 'off', keepaliveSec: 0, connectTimeoutSec: 10 } }));
  writeFileSync(
    join(dir, 'hosts.json'),
    JSON.stringify({ version: 1, groups: [], hosts: [{ id: 'vm', name: 'bastion', address: '127.0.0.1', port: ssh.port, username: 'deploy', groupId: null, color: null, tags: [] }], tunnels }),
  );
  return dir;
}
const rule = (over: object): object => ({ id: 'web', hostId: 'vm', name: 'Intranet', kind: 'local', bindAddress: '127.0.0.1', bindPort: 1, targetHost: '127.0.0.1', targetPort: webPort, autoStart: false, ...over });

async function authenticate(page: Page): Promise<void> {
  const prompt = page.getByTestId('ssh-prompt');
  await expect(prompt).toHaveAttribute('data-kind', 'hostKey-new');
  await prompt.getByRole('button', { name: 'Confiar e conectar' }).click();
  await expect(prompt).toHaveAttribute('data-kind', 'password');
  await page.getByTestId('ssh-prompt-input').fill(PASSWORD);
  await prompt.getByRole('button', { name: 'Continuar' }).click();
}
const row = (page: Page, name: string) => page.getByTestId('tunnel-row').filter({ hasText: name });

function socks(port: number): Promise<string> {
  return new Promise((resolve, reject) => {
    let step = 0;
    let text = '';
    const s = connect(port, '127.0.0.1', () => s.write(Buffer.from([5, 1, 0])));
    s.on('error', reject);
    s.on('data', (d) => {
      if (step === 0) {
        step = 1;
        s.write(Buffer.from([5, 1, 0, 1, 127, 0, 0, 1, webPort >> 8, webPort & 255]));
      } else if (step === 1) {
        step = 2;
        s.write('GET / HTTP/1.1\r\nHost: x\r\n\r\n');
      } else {
        text += d.toString();
        if (text.includes('pagina interna')) {
          s.destroy();
          resolve(text);
        }
      }
    });
  });
}

/** Responde às perguntas nativas e guarda o texto delas. */
async function captureDialogs(app: ElectronApplication, response: number): Promise<() => Promise<string[]>> {
  await app.evaluate(({ dialog }, r) => {
    const g = globalThis as unknown as { __asked: string[] };
    g.__asked = [];
    dialog.showMessageBox = (async (...args: unknown[]) => {
      g.__asked.push((args.at(-1) as { message: string }).message);
      return { response: r, checkboxChecked: false };
    }) as never;
  }, response);
  return () => app.evaluate(() => (globalThis as unknown as { __asked: string[] }).__asked);
}

test('criar e ligar um túnel sem aba SSH; SOCKS; pergunta ao sair', async () => {
  const [port, socksPort] = [await freePort(), await freePort()];
  const { app, page, close } = await launchApp({ userData: userData([rule({ id: 's', name: 'Proxy', kind: 'dynamic', bindPort: socksPort, targetHost: undefined, targetPort: undefined })]) });
  try {
    await page.getByRole('button', { name: 'Túneis SSH' }).click();
    await page.getByRole('button', { name: 'Novo túnel em bastion' }).click();
    const form = page.getByTestId('tunnel-form');
    await form.getByLabel('Nome do túnel').fill('Intranet');
    await form.getByLabel('Porta de escuta').fill(String(socksPort));
    await form.getByLabel('Endereço de destino').fill('127.0.0.1');
    await form.getByLabel('Porta de destino').fill(String(webPort));
    await form.getByRole('button', { name: 'Salvar' }).click();
    await expect(form.getByRole('alert')).toHaveText(`Já existe uma regra escutando em 127.0.0.1:${socksPort}`);
    await form.getByLabel('Porta de escuta').fill(String(port));
    await form.getByRole('button', { name: 'Salvar' }).click();
    await expect(form).toHaveCount(0);
    await expect(row(page, 'Intranet')).toContainText('Parado');

    await row(page, 'Intranet').getByRole('button', { name: 'Ligar' }).click();
    await authenticate(page);
    await expect(row(page, 'Intranet')).toContainText('Ativo');
    expect(await (await fetch(`http://127.0.0.1:${port}/`)).text()).toBe('pagina interna');
    // A segunda regra usa a mesma conexão: nada é perguntado.
    await row(page, 'Proxy').getByRole('button', { name: 'Ligar' }).click();
    await expect(row(page, 'Proxy')).toContainText('Ativo');
    expect(await socks(socksPort)).toContain('pagina interna');
    await page.getByRole('button', { name: 'Fechar túneis' }).click();
    await expect(page.getByTestId('status-tunnels')).toContainText('2 túneis');
    await expect(page.getByTestId('tab')).toHaveCount(1);

    // Pela paleta.
    await page.keyboard.press('Control+P');
    await page.keyboard.type('Desligar túnel: Proxy');
    await page.keyboard.press('Enter');
    await expect(page.getByTestId('status-tunnels')).toContainText('1 túnel');

    const held = connect(port, '127.0.0.1');
    held.on('error', () => undefined);
    await page.getByTestId('status-tunnels').click();
    // fetch pode manter a conexão dele aberta: confere só que há conexões e a mesma quantidade na pergunta.
    await expect(row(page, 'Intranet')).toContainText(/[1-9] conex/);
    const asked = await captureDialogs(app, 1);
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.close());
    await expect.poll(asked).toHaveLength(1);
    expect((await asked())[0]).toMatch(/^1 túnel ativo \(\d+ conex(ão|ões)\) será desligado\. Sair mesmo assim\?$/);
    await expect(page.getByTestId('app-root')).toBeVisible();
    held.destroy();
  } finally {
    await close();
  }
});

test('porta ocupada mostra o dono; expor na rede pede confirmação', async () => {
  const busy = createServer();
  const port = await listen(busy);
  const { page, close } = await launchApp({ userData: userData([rule({ bindPort: port })]) });
  try {
    await page.getByRole('button', { name: 'Túneis SSH' }).click();
    await row(page, 'Intranet').getByRole('button', { name: 'Ligar' }).click();
    await authenticate(page);
    await expect(row(page, 'Intranet')).toContainText(new RegExp(`A porta ${port} já está em uso por \\S+ \\(PID ${process.pid}\\)`));

    await page.getByRole('button', { name: 'Editar túnel Intranet' }).click();
    const form = page.getByTestId('tunnel-form');
    await form.getByLabel('Endereço de escuta').fill('0.0.0.0');
    await form.getByRole('button', { name: 'Salvar' }).click();
    await expect(page.getByText('Outras máquinas da sua rede')).toBeVisible();
    await page.getByRole('button', { name: 'Expor na rede' }).click();
    await expect(form).toHaveCount(0);
    await expect(row(page, 'Intranet')).toContainText('visível na rede');
  } finally {
    await close();
    await new Promise((r) => busy.close(r));
  }
});

test('túnel automático liga com a aba do host e desliga ao fechá-la', async () => {
  const port = await freePort();
  const { page, close } = await launchApp({ userData: userData([rule({ bindPort: port, autoStart: true })]) });
  try {
    const host = page.getByTestId('host-row').filter({ hasText: 'bastion' });
    await host.focus();
    await host.press('Enter');
    await authenticate(page);
    await expect(page.getByTestId('status-tunnels')).toContainText('1 túnel');
    expect(await (await fetch(`http://127.0.0.1:${port}/`)).text()).toBe('pagina interna');
    await page.keyboard.press('Control+W');
    await expect(page.getByTestId('tab')).toHaveCount(1);
    await expect(page.getByTestId('status-tunnels')).toHaveCount(0);
  } finally {
    await close();
  }
});
