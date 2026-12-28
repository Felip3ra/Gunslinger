import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, sep } from 'node:path';
import { Client } from 'ssh2';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { SftpConflict, SftpEditChange, SftpState, TransferItem } from '@shared/sftp';
import type { SshHandle } from '../ssh/connection-pool';
import type { SftpFixture } from '../ssh/testing/sftp-test-server';
import { startTestServer, type TestServer } from '../ssh/testing/ssh-test-server';
import { LocalFs } from './local-fs';
import { SftpService } from './sftp-service';

const style = sep === '\\' ? 'win32' : 'posix';
const target = { kind: 'host', hostId: 'h' } as const;

let base: string;
let local: string;
let home: string;
let fx: SftpFixture;
let ssh: TestServer;
let service: SftpService;
let states: SftpState[];
let items: Map<string, TransferItem>;
let conflicts: SftpConflict[];
let changes: SftpEditChange[];
let trashed: string[];
let opened: string[];
let released: number;
let panelId: string;

function acquire(): Promise<SshHandle> {
  const client = new Client();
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

beforeEach(async () => {
  base = mkdtempSync(join(tmpdir(), 'gunslinger-sftp-'));
  local = join(base, 'local');
  home = join(base, 'servidor', 'home');
  mkdirSync(local);
  mkdirSync(home, { recursive: true });
  fx = { root: join(base, 'servidor'), modes: new Map(), delayMs: 0, denied: new Set() };
  ssh = await startTestServer({ password: 'x', sftp: fx });
  [states, conflicts, changes, trashed, opened, released] = [[], [], [], [], [], 0];
  items = new Map();
  service = new SftpService({
    acquire,
    hostName: () => 'Homolog',
    local: new LocalFs(style, () => local),
    desktop: { trashItem: async (p) => void trashed.push(p) },
    openEditor: async (f) => (opened.push(f), { ok: true }),
    editRoot: join(base, 'edicao'),
    onState: (s) => states.push(s),
    onTransfers: (list) => list.forEach((i) => items.set(i.id, i)),
    onConflict: (c) => conflicts.push(c),
    onEditChanged: (c) => changes.push(c),
  });
  const res = await service.open(target, null);
  panelId = res.panelId;
  expect(res.home).toBe('/home');
});
afterEach(async () => {
  await service.dispose();
  await ssh.close();
  rmSync(base, { recursive: true, force: true, maxRetries: 5 });
});

const settled = (): Promise<unknown> => expect.poll(() => items.size > 0 && [...items.values()].every((i) => ['done', 'failed', 'cancelled'].includes(i.status)), { timeout: 8000 }).toBe(true);
const names = async (side: 'local' | 'remote', path: string): Promise<string[]> => {
  const r = await service.list(panelId, side, path);
  return r.ok ? r.entries.map((e) => e.name).sort() : [r.error];
};
const only = (): TransferItem => [...items.values()][0]!;

describe('SftpService', () => {
  it('lista com tamanho, permissões e dono; pasta inexistente e sem permissão', async () => {
    writeFileSync(join(home, 'a.txt'), 'abc');
    mkdirSync(join(home, '.config'));
    fx.denied.add('/root');
    const r = await service.list(panelId, 'remote', null);
    expect(r.ok && r.path).toBe('/home');
    expect(r.ok && r.entries.find((e) => e.name === 'a.txt')).toMatchObject({ type: 'file', size: 3, mode: 0o644, owner: 'deploy:www', hidden: false });
    expect(r.ok && r.entries.find((e) => e.name === '.config')).toMatchObject({ type: 'dir', hidden: true });
    expect(await names('remote', '/nada')).toEqual(['Pasta não encontrada']);
    expect(await names('remote', '/root')).toEqual(['Permissão negada']);
    expect(await service.list(panelId, 'local', null)).toMatchObject({ ok: true, path: local });
  });

  it('envia uma pasta inteira e baixa de volta idêntica, sem sobras', async () => {
    const big = randomBytes(700_001);
    mkdirSync(join(local, 'app', 'sub', 'vazia'), { recursive: true });
    writeFileSync(join(local, 'app', 'grande.bin'), big);
    writeFileSync(join(local, 'app', 'sub', 'vazio.txt'), '');
    expect(await service.transfer(panelId, 'upload', [join(local, 'app')], '/home')).toEqual({ queued: 2, skipped: [] });
    await settled();
    expect(readFileSync(join(home, 'app', 'grande.bin')).equals(big)).toBe(true);
    expect(readdirSync(join(home, 'app', 'sub')).sort()).toEqual(['vazia', 'vazio.txt']);
    expect(readdirSync(join(home, 'app')).sort()).toEqual(['grande.bin', 'sub']);
    mkdirSync(join(local, 'volta'));
    items.clear();
    await service.transfer(panelId, 'download', ['/home/app'], join(local, 'volta'));
    await settled();
    expect(readFileSync(join(local, 'volta', 'app', 'grande.bin')).equals(big)).toBe(true);
    expect([...items.values()].every((i) => i.status === 'done')).toBe(true);
  });

  it('conflito: pergunta, substitui preservando o modo, e "manter os dois" não toca no existente', async () => {
    writeFileSync(join(home, 'deploy.sh'), 'antigo');
    fx.modes.set('/home/deploy.sh', 0o755);
    writeFileSync(join(local, 'deploy.sh'), 'novo conteudo');
    const first = service.transfer(panelId, 'upload', [join(local, 'deploy.sh')], '/home');
    await expect.poll(() => conflicts.length).toBe(1);
    expect(readFileSync(join(home, 'deploy.sh'), 'utf8')).toBe('antigo');
    service.answerConflict(conflicts[0]!.conflictId, { choice: 'keepBoth', applyToAll: false });
    await first;
    await settled();
    expect(readFileSync(join(home, 'deploy (1).sh'), 'utf8')).toBe('novo conteudo');
    expect(readFileSync(join(home, 'deploy.sh'), 'utf8')).toBe('antigo');

    items.clear();
    const second = service.transfer(panelId, 'upload', [join(local, 'deploy.sh')], '/home');
    await expect.poll(() => conflicts.length).toBe(2);
    service.answerConflict(conflicts[1]!.conflictId, { choice: 'replace', applyToAll: false });
    await second;
    await settled();
    expect(readFileSync(join(home, 'deploy.sh'), 'utf8')).toBe('novo conteudo');
    expect(readdirSync(home).sort()).toEqual(['deploy (1).sh', 'deploy.sh']);
    expect([...fx.modes].filter(([p]) => p.includes('deploy.sh')).map(([, m]) => m)).toContain(0o755);

    const third = service.transfer(panelId, 'upload', [join(local, 'deploy.sh')], '/home');
    await expect.poll(() => conflicts.length).toBe(3);
    service.answerConflict(conflicts[2]!.conflictId, null);
    expect(await third).toMatchObject({ queued: 0 });
  });

  it('cancelar para a cópia, apaga o parcial e mantém o arquivo que seria substituído', async () => {
    fx.delayMs = 40;
    writeFileSync(join(home, 'build.zip'), 'original');
    writeFileSync(join(local, 'build.zip'), randomBytes(12_000_000));
    const p = service.transfer(panelId, 'upload', [join(local, 'build.zip')], '/home');
    await expect.poll(() => conflicts.length).toBe(1);
    service.answerConflict(conflicts[0]!.conflictId, { choice: 'replace', applyToAll: false });
    await p;
    await expect.poll(() => items.size > 0 && only().done > 0).toBe(true);
    service.cancel(panelId, only().id);
    await settled();
    expect(only().status).toBe('cancelled');
    fx.delayMs = 0;
    await expect.poll(() => readdirSync(home)).toEqual(['build.zip']);
    expect(readFileSync(join(home, 'build.zip'), 'utf8')).toBe('original');
  });

  it('queda no meio: falha, reconecta e retoma de onde parou com o arquivo final idêntico', async () => {
    fx.delayMs = 30;
    const data = randomBytes(9_000_000);
    writeFileSync(join(home, 'dump.sql'), data);
    await service.transfer(panelId, 'download', ['/home/dump.sql'], local);
    await expect.poll(() => items.size > 0 && only().done > 3_000_000, { timeout: 8000 }).toBe(true);
    ssh.dropAll();
    await settled();
    expect(only()).toMatchObject({ status: 'failed', error: 'A conexão com o servidor caiu' });
    expect(states.at(-1)).toMatchObject({ connected: false });
    expect(existsSync(join(local, 'dump.sql'))).toBe(false);
    const partial = statSync(join(local, 'dump.sql.gspart')).size;
    expect(partial).toBeGreaterThan(0);

    await service.open(target, panelId);
    let lowest = Infinity;
    const id = only().id;
    service.retry(panelId, null);
    await expect
      .poll(() => {
        const i = items.get(id)!;
        if (i.status === 'running' && i.done > 0) lowest = Math.min(lowest, i.done);
        return i.status;
      }, { timeout: 8000, interval: 20 })
      .toBe('done');
    expect(lowest).toBeGreaterThan(1_000_000);
    expect(readFileSync(join(local, 'dump.sql')).equals(data)).toBe(true);
  }, 20_000);

  it('retomar com a origem trocada recomeça do zero', async () => {
    fx.delayMs = 30;
    writeFileSync(join(home, 'log'), Buffer.alloc(9_000_000, 'a'));
    await service.transfer(panelId, 'download', ['/home/log'], local);
    await expect.poll(() => items.size > 0 && only().done > 2_000_000, { timeout: 8000 }).toBe(true);
    ssh.dropAll();
    await settled();
    fx.delayMs = 0;
    const other = Buffer.alloc(9_000_000, 'b');
    writeFileSync(join(home, 'log'), other);
    await service.open(target, panelId);
    service.retry(panelId, null);
    await expect.poll(() => only().status, { timeout: 8000 }).toBe('done');
    expect(readFileSync(join(local, 'log')).equals(other)).toBe(true);
  }, 20_000);

  it('criar, renomear, contar, excluir e permissões', async () => {
    expect(await service.mkdir(panelId, 'remote', '/home', 'www')).toEqual({ ok: true });
    expect(await service.mkdir(panelId, 'remote', '/home', 'www')).toEqual({ ok: false, error: 'Já existe um item com esse nome' });
    expect(await service.mkdir(panelId, 'remote', '/home', '../fora')).toEqual({ ok: false, error: 'Nome inválido' });
    mkdirSync(join(home, 'www', 'b'));
    writeFileSync(join(home, 'www', 'b', 'c.sh'), '');
    writeFileSync(join(home, 'x'), '');
    expect(await service.rename(panelId, 'remote', '/home/x', 'www')).toMatchObject({ ok: false });
    expect(await service.rename(panelId, 'remote', '/home/x', 'y')).toEqual({ ok: true });
    expect(await service.count(panelId, 'remote', ['/home/www', '/home/y'])).toBe(4);
    expect(await service.chmod(panelId, ['/home/www'], 0o744, 'files')).toEqual({ ok: true });
    expect([...fx.modes]).toEqual([['/home/www/b/c.sh', 0o744]]);
    expect(await service.delete(panelId, 'remote', ['/home/www'])).toEqual({ ok: true });
    expect(readdirSync(home)).toEqual(['y']);
    expect(await service.delete(panelId, 'remote', ['/'])).toMatchObject({ ok: false });
    writeFileSync(join(local, 'z'), '');
    await service.delete(panelId, 'local', [join(local, 'z')]);
    expect(trashed).toEqual([join(local, 'z')]);
    expect(existsSync(join(local, 'z'))).toBe(true);
    expect(await service.delete(panelId, 'local', ['relativo'])).toMatchObject({ ok: false });
  });

  it('edição remota: avisa a cada gravação, envia com confirmação e detecta conflito', async () => {
    const remote = join(home, 'appsettings.json');
    writeFileSync(remote, '{"a":1}');
    fx.modes.set('/home/appsettings.json', 0o600);
    expect(await service.edit(panelId, '/home/appsettings.json')).toEqual({ ok: true });
    const file = opened[0]!;
    expect(readFileSync(file, 'utf8')).toBe('{"a":1}');
    writeFileSync(file, '{"a":22}');
    await expect.poll(() => changes.length, { timeout: 4000 }).toBe(1);
    expect(changes[0]).toMatchObject({ name: 'appsettings.json', hostName: 'Homolog', conflict: false });
    expect(await service.busy(panelId)).toEqual({ transfers: 0, edits: ['appsettings.json'] });
    expect(await service.resolveEdit(changes[0]!.editId, 'push')).toEqual({ status: 'sent' });
    expect(readFileSync(remote, 'utf8')).toBe('{"a":22}');
    expect((await service.busy(panelId)).edits).toEqual([]);

    writeFileSync(remote, 'mudou no servidor');
    writeFileSync(file, '{"a":333}');
    await expect.poll(() => changes.length, { timeout: 4000 }).toBe(2);
    expect(changes[1]!.conflict).toBe(true);
    expect(await service.resolveEdit(changes[1]!.editId, 'push')).toEqual({ status: 'conflict' });
    expect(await service.resolveEdit(changes[1]!.editId, 'beside')).toEqual({ status: 'downloaded' });
    expect(opened.at(-1)).toMatch(/appsettings\.servidor\.json$/);
    expect(readFileSync(opened.at(-1)!, 'utf8')).toBe('mudou no servidor');
    expect(await service.resolveEdit(changes[1]!.editId, 'overwrite')).toEqual({ status: 'sent' });
    expect(readFileSync(remote, 'utf8')).toBe('{"a":333}');
    await service.close(panelId);
    expect(existsSync(file)).toBe(false);
    expect(released).toBe(1);
  }, 15_000);
});

it('servidor sem SFTP: mensagem clara e a conexão é solta', async () => {
  const plain = await startTestServer({ password: 'x' });
  const old = ssh;
  ssh = plain;
  const before = released;
  await expect(service.open(target, null)).rejects.toThrow('O servidor não oferece SFTP');
  expect(released).toBe(before + 1);
  ssh = old;
  await plain.close();
});
