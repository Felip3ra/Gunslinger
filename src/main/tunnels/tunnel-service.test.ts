import { connect, createServer, type AddressInfo, type Server, type Socket } from 'node:net';
import { Client } from 'ssh2';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { HostsFile, TunnelRule } from '@shared/model';
import type { TunnelState } from '@shared/tunnels';
import type { SshHandle } from '../ssh/connection-pool';
import { startTestServer, type TestServer } from '../ssh/testing/ssh-test-server';
import { TunnelService } from './tunnel-service';

let ssh: TestServer;
let echo: Server;
const echoSockets = new Set<Socket>();
let echoPort: number;
let hosts: HostsFile;
let states: TunnelState[];
let service: TunnelService;
let released: number;
let clients: Client[];

const listen = (server: Server): Promise<number> => new Promise((r) => server.listen(0, '127.0.0.1', () => r((server.address() as AddressInfo).port)));
async function freePort(): Promise<number> {
  const s = createServer();
  const port = await listen(s);
  await new Promise((r) => s.close(r));
  return port;
}

function acquire(): Promise<SshHandle> {
  const client = new Client();
  clients.push(client);
  return new Promise((resolve, reject) => {
    client.on('error', reject);
    client.on('ready', () =>
      resolve({
        client,
        label: 'deploy@teste',
        key: 'host:h',
        onClose: (l) => {
          const f = (): void => l(null);
          client.on('close', f);
          return () => client.off('close', f);
        },
        release: () => {
          released++;
          client.end();
        },
      }),
    );
    client.connect({ host: '127.0.0.1', port: ssh.port, username: 'deploy', password: 'x' });
  });
}

const rule = (over: Partial<TunnelRule> = {}): TunnelRule => ({ id: 't', hostId: 'h', name: 'Eco', kind: 'local', bindAddress: '127.0.0.1', bindPort: 1, targetHost: '127.0.0.1', targetPort: echoPort, autoStart: false, ...over });
const stateOf = (id = 't'): TunnelState | undefined => service.list().find((s) => s.id === id);

async function setup(serverOptions: { allowForwarding?: boolean } = { allowForwarding: true }): Promise<void> {
  ssh = await startTestServer({ password: 'x', ...serverOptions });
  service = new TunnelService({
    acquire,
    hostsFile: () => hosts,
    mutateHosts: async (fn) => {
      hosts = fn(hosts);
      return { ok: true };
    },
    portOwner: async () => ({ name: 'postgres.exe', pid: 4120 }),
    notify: (s) => (states = s),
  });
}

beforeEach(async () => {
  released = 0;
  clients = [];
  states = [];
  hosts = { version: 1, groups: [], hosts: [{ id: 'h', name: 'bastion', address: '127.0.0.1', groupId: null, color: null, tags: [] }], tunnels: [] };
  echoSockets.clear();
  echo = createServer({ allowHalfOpen: true }, (s) => {
    echoSockets.add(s);
    s.on('error', () => undefined);
    s.pipe(s);
  });
  echoPort = await listen(echo);
});
afterEach(async () => {
  service.stopAll();
  for (const c of clients) c.destroy();
  await ssh.close();
  for (const s of echoSockets) s.destroy();
  await new Promise((r) => echo.close(r));
});

/** Envia, fecha o lado de escrita e junta tudo o que voltar. */
function exchange(port: number, data: Buffer | string): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    const s = connect(port, '127.0.0.1', () => s.end(data));
    s.on('data', (c) => chunks.push(c));
    s.on('error', reject);
    s.on('close', () => resolve(Buffer.concat(chunks)));
  });
}
const open = (port: number): Promise<Socket> =>
  new Promise((resolve, reject) => {
    const s = connect(port, '127.0.0.1', () => resolve(s));
    s.on('error', reject);
  });

describe('TunnelService', () => {
  it('local: leva e traz os dados, conta conexões e bytes e desliga fechando tudo', async () => {
    await setup();
    const port = await freePort();
    hosts.tunnels = [rule({ bindPort: port })];
    await service.start('t');
    expect(stateOf()?.status).toBe('active');
    const big = Buffer.alloc(300_000, 'a');
    expect((await exchange(port, big)).equals(big)).toBe(true);
    expect(stateOf()).toMatchObject({ bytesIn: 300_000, bytesOut: 300_000, error: null });

    const held = await open(port);
    await expect.poll(() => stateOf()?.connections).toBe(1);
    expect(service.activeSummary()).toEqual({ tunnels: 1, connections: 1 });
    const closed = new Promise((r) => held.once('close', r));
    service.stop('t');
    await closed;
    expect(released).toBe(1);
    expect(states).toEqual([]);
    await expect(open(port)).rejects.toThrow(/ECONNREFUSED/);
  });

  it('dinâmico: SOCKS5 até o destino', async () => {
    await setup();
    const port = await freePort();
    hosts.tunnels = [rule({ kind: 'dynamic', bindPort: port, targetHost: undefined, targetPort: undefined })];
    await service.start('t');
    const reply = await exchange(port, Buffer.concat([Buffer.from([5, 1, 0, 5, 1, 0, 1, 127, 0, 0, 1, echoPort >> 8, echoPort & 255]), Buffer.from('oi')]));
    expect([...reply.subarray(0, 12)]).toEqual([5, 0, 5, 0, 0, 1, 0, 0, 0, 0, 0, 0]);
    expect(reply.subarray(12).toString()).toBe('oi');
  });

  it('remoto: a porta do servidor chega ao destino desta máquina', async () => {
    await setup();
    const port = await freePort();
    hosts.tunnels = [rule({ kind: 'remote', bindPort: port })];
    await service.start('t');
    expect(stateOf()?.status).toBe('active');
    // Sem fechar a escrita antes da resposta: o servidor do ssh2 fecha o canal inteiro no fim de um dos lados.
    const socket = await open(port);
    const reply = new Promise<string>((r) => socket.once('data', (d) => r(d.toString())));
    socket.write('volta');
    expect(await reply).toBe('volta');
    socket.destroy();
    service.stop('t');
    await expect.poll(() => open(port).then((s) => (s.destroy(), 'aberta'), () => 'fechada')).toBe('fechada');
  });

  it('porta ocupada diz quem usa; religar funciona depois de liberada', async () => {
    await setup();
    const busy = createServer();
    const port = await listen(busy);
    hosts.tunnels = [rule({ bindPort: port })];
    await service.start('t');
    expect(stateOf()).toMatchObject({ status: 'error', error: `A porta ${port} já está em uso por postgres.exe (PID 4120)` });
    expect(released).toBe(1);
    await new Promise((r) => busy.close(r));
    await service.start('t');
    expect(stateOf()?.status).toBe('active');
  });

  it('servidor que proíbe encaminhamento: a regra mostra o motivo e o cliente é fechado', async () => {
    await setup({});
    const port = await freePort();
    hosts.tunnels = [rule({ bindPort: port }), rule({ id: 'r', kind: 'remote', bindPort: port })];
    await service.start('t');
    expect((await exchange(port, 'oi').catch(() => Buffer.alloc(0))).length).toBe(0);
    expect(stateOf()?.error).toBe('O servidor recusou o encaminhamento');
    await service.start('r');
    expect(stateOf('r')).toMatchObject({ status: 'error', error: 'O servidor recusou o encaminhamento' });
  });

  it('queda da conexão leva a regra a erro, mesmo a automática com a aba caindo junto', async () => {
    await setup();
    hosts.tunnels = [rule({ bindPort: await freePort(), autoStart: true })];
    service.sessionConnected('s1', 'h');
    await expect.poll(() => stateOf()?.status).toBe('active');
    clients[0]!.once('close', () => service.sessionEnded('s1'));
    ssh.dropAll();
    await expect.poll(() => stateOf()?.status).toBe('error');
    await new Promise((r) => setImmediate(r));
    expect(stateOf()?.error).toBe('A conexão com o host caiu');
  });

  it('automática: liga com a primeira aba e desliga com a última; a ligada à mão continua', async () => {
    await setup();
    hosts.tunnels = [rule({ bindPort: await freePort(), autoStart: true }), rule({ id: 'm', bindPort: await freePort() })];
    await service.start('m');
    service.sessionConnected('s1', 'h');
    service.sessionConnected('s2', 'h');
    await expect.poll(() => stateOf()?.status).toBe('active');
    service.sessionEnded('s1');
    await new Promise((r) => setTimeout(r, 20));
    expect(stateOf()?.status).toBe('active');
    service.sessionEnded('s2');
    await expect.poll(() => stateOf()).toBeUndefined();
    expect(stateOf('m')?.status).toBe('active');
  });

  it('salvar valida; trocar a rota religa; excluir a regra desliga', async () => {
    await setup();
    const port = await freePort();
    expect(await service.save(rule({ bindAddress: '0.0.0.0', bindPort: port }), false)).toMatchObject({ ok: false });
    expect(await service.save(rule({ hostId: 'x' }), false)).toEqual({ ok: false, error: 'Host não encontrado.' });
    expect(await service.save(rule({ bindPort: port }), false)).toEqual({ ok: true });
    await service.start('t');
    const next = await freePort();
    await service.save(rule({ bindPort: next }), false);
    await expect.poll(() => stateOf()?.status).toBe('active');
    expect((await exchange(next, 'oi')).toString()).toBe('oi');
    await service.delete('t');
    expect(service.list()).toEqual([]);
    expect(hosts.tunnels).toEqual([]);
  });

  it('desligar enquanto conecta solta a conexão', async () => {
    await setup();
    hosts.tunnels = [rule({ bindPort: await freePort() })];
    const starting = service.start('t');
    service.stop('t');
    await starting;
    expect(released).toBe(1);
    expect(service.list()).toEqual([]);
  });
});
