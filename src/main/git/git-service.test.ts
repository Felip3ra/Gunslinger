import { execFileSync } from 'node:child_process';
import { chmodSync, existsSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { GitAction } from '@shared/git/actions';
import { fromProcessEnv } from '../env/env-utils';
import { getPlatformAdapter } from '../platform';
import { GitRunner, versionAtLeast } from './git-runner';
import { GitService } from './git-service';
import { RepoWatcher } from './repo-watcher';

vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

/** Config própria: a do usuário (assinatura, hooks globais) mudaria o resultado. */
const env = {
  ...fromProcessEnv(process.env),
  GIT_CONFIG_NOSYSTEM: '1',
  GIT_CONFIG_GLOBAL: join(mkdtempSync(join(tmpdir(), 'gs-git-cfg-')), 'config'),
};
writeFileSync(env.GIT_CONFIG_GLOBAL, '[user]\n\tname = Ana\n\temail = ana@exemplo.com\n[init]\n\tdefaultBranch = main\n[core]\n\tautocrlf = false\n');

let base: string;
let dir: string;
let service: GitService;
let panelId: string;
const trashItem = vi.fn(async (_path: string) => undefined);
const onChanged = vi.fn();

const git = (cwd: string, ...args: string[]): string => execFileSync('git', args, { cwd, env: env as NodeJS.ProcessEnv, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
const write = (name: string, text: string | Buffer): void => writeFileSync(join(dir, name), text);
const commitAll = (cwd: string, message: string): void => {
  git(cwd, 'add', '-A');
  git(cwd, 'commit', '-q', '-m', message);
};
const run = (action: GitAction) => service.run(panelId, action);
const snap = () => service.snapshot(panelId, 'all', 200);
const files = async (): Promise<string[]> => (await snap()).status.files.map((f) => `${f.group}:${f.path}`).sort();

const open = async (cwd: string): Promise<string> => {
  const r = await service.open(cwd);
  if (!r.ok) throw new Error(r.problem);
  return r.panelId;
};

beforeEach(async () => {
  base = realpathSync.native(mkdtempSync(join(tmpdir(), 'gs-git-'))); // no macOS, /var é um atalho
  dir = join(base, 'loja');
  git(base, 'init', '-q', 'loja');
  service = new GitService({ git: new GitRunner(getPlatformAdapter(), () => env), watcher: new RepoWatcher(false), desktop: { trashItem }, onChanged });
  trashItem.mockClear();
  onChanged.mockClear();
  panelId = await open(dir);
});
afterEach(() => {
  service.dispose();
  rmSync(base, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
});

describe('GitService: abrir', () => {
  it('fora de um repositório e a partir de uma subpasta', async () => {
    expect(await service.open(base)).toMatchObject({ ok: false, problem: 'notRepo' });
    write('a.txt', 'um\n');
    commitAll(dir, 'a');
    git(dir, 'worktree', 'add', '-q', '../outra');
    const r = await service.open(join(base, 'outra'));
    expect(r).toMatchObject({ ok: true, name: 'outra' });
  });

  it('versão mínima', () => {
    expect([versionAtLeast('2.25.0', '2.25'), versionAtLeast('2.9.5', '2.25'), versionAtLeast('3.0', '2.25')]).toEqual([true, false, true]);
  });
});

describe('GitService: arquivos', () => {
  it('antes do primeiro commit: preparar, desfazer e commit', async () => {
    write('relatório final.txt', 'oi\n');
    expect(await files()).toEqual(['untracked:relatório final.txt']);
    expect(await run({ type: 'stage', paths: ['relatório final.txt'] })).toMatchObject({ ok: true });
    expect(await files()).toEqual(['staged:relatório final.txt']);
    expect(await run({ type: 'unstage', paths: ['relatório final.txt'] })).toMatchObject({ ok: true });
    expect(await files()).toEqual(['untracked:relatório final.txt']);
    expect(existsSync(join(dir, 'relatório final.txt'))).toBe(true);
    expect((await snap()).commits).toEqual([]);

    await run({ type: 'stage', paths: ['relatório final.txt'] });
    expect(await run({ type: 'commit', message: 'Primeiro\n\n# não é comentário' })).toMatchObject({ ok: true });
    const s = await snap();
    expect(s.commits).toMatchObject([{ subject: 'Primeiro', author: 'Ana', parents: [] }]);
    expect((await service.details(panelId, s.commits[0]!.hash)).message).toBe('Primeiro\n\n# não é comentário');
  });

  it('descartar mantém o preparado e só mexe no arquivo pedido', async () => {
    write('a.txt', 'um\n');
    write('b.txt', 'um\n');
    commitAll(dir, 'a');
    write('a.txt', 'dois\n');
    git(dir, 'add', 'a.txt');
    write('a.txt', 'tres\n');
    write('b.txt', 'dois\n');
    expect(await service.preview(panelId, { type: 'discard', paths: ['a.txt'] })).toEqual({ command: 'git restore -- a.txt', permanent: true });
    expect(await run({ type: 'discard', paths: ['a.txt'] })).toMatchObject({ ok: true });
    expect(readFileSync(join(dir, 'a.txt'), 'utf8')).toBe('dois\n');
    expect(await files()).toEqual(['staged:a.txt', 'unstaged:b.txt']);
  });

  it('nomes que parecem opções ou padrões valem só para o próprio arquivo', async () => {
    write('-f', 'x\n');
    write('[ab].txt', 'x\n');
    write('a.txt', 'x\n');
    expect(await run({ type: 'stage', paths: ['-f', '[ab].txt'] })).toMatchObject({ ok: true });
    expect(await files()).toEqual(['staged:-f', 'staged:[ab].txt', 'untracked:a.txt']);
  });

  it('arquivo novo vai para a Lixeira; caminho desconhecido é recusado', async () => {
    write('novo.txt', 'x\n');
    expect(await service.preview(panelId, { type: 'trash', paths: ['novo.txt'] })).toEqual({ command: null, permanent: false });
    expect(await run({ type: 'trash', paths: ['novo.txt'] })).toMatchObject({ ok: true });
    expect(trashItem).toHaveBeenCalledWith(join(dir, 'novo.txt'));
    expect(await run({ type: 'trash', paths: ['../fora.txt'] })).toMatchObject({ ok: false, failure: 'stale' });
    expect(trashItem).toHaveBeenCalledTimes(1);
  });

  it('índice bloqueado por outro programa: avisa e não apaga o bloqueio', async () => {
    write('a.txt', 'x\n');
    write('.git/index.lock', '');
    expect(await run({ type: 'stage', paths: ['a.txt'] })).toMatchObject({ ok: false, failure: 'locked' });
    expect(existsSync(join(dir, '.git', 'index.lock'))).toBe(true);
  });
});

describe('GitService: diff', () => {
  const diff = (group: 'staged' | 'unstaged' | 'untracked', path: string, force = false) => service.diff(panelId, { kind: 'local', group, path }, force);

  it('cada grupo mostra só a sua alteração; novo, binário e Windows-1252', async () => {
    write('a.txt', 'um\n');
    write('latim.txt', Buffer.from('caf\xe9\r\n', 'latin1'));
    commitAll(dir, 'a');
    write('a.txt', 'dois\n');
    git(dir, 'add', 'a.txt');
    write('a.txt', 'tres\n');
    write('latim.txt', Buffer.from('ch\xe1\r\n', 'latin1'));
    write('novo.txt', 'linha\n');
    write('bin.dat', Buffer.from([0, 1, 2, 0]));
    const texts = async (...args: Parameters<typeof diff>): Promise<string[]> => {
      const d = await diff(...args);
      return d.kind === 'text' ? d.hunks.flatMap((h) => h.lines.map((l) => `${l.type}:${l.text}`)) : [d.kind];
    };
    expect(await texts('staged', 'a.txt')).toEqual(['del:um', 'add:dois']);
    expect(await texts('unstaged', 'a.txt')).toEqual(['del:dois', 'add:tres']);
    expect(await texts('unstaged', 'latim.txt')).toEqual(['del:café', 'add:chá']);
    expect(await texts('untracked', 'novo.txt')).toEqual(['add:linha']);
    expect(await texts('untracked', 'bin.dat')).toEqual(['binary']);
  });

  it('não executa programas de diff do repositório', async () => {
    write('a.txt', 'um\n');
    commitAll(dir, 'a');
    git(dir, 'config', 'diff.external', 'echo invadido > marca.txt');
    git(dir, 'config', 'diff.x.textconv', 'echo invadido > marca.txt');
    write('.git/info/attributes', '*.txt diff=x\n');
    write('a.txt', 'dois\n');
    expect((await diff('unstaged', 'a.txt')).kind).toBe('text');
    expect(existsSync(join(dir, 'marca.txt'))).toBe(false);
  });

  it('diff grande só com pedido', async () => {
    write('g.txt', 'x\n'.repeat(6000));
    expect(await diff('untracked', 'g.txt')).toMatchObject({ kind: 'tooLarge', forced: false });
    expect(await diff('untracked', 'g.txt', true)).toMatchObject({ kind: 'text' });
  });

  it('arquivos e diff de um commit com renomeação e de um merge', async () => {
    write('a.txt', '1\n2\n3\n4\n5\n6\n7\n8\n');
    commitAll(dir, 'a');
    git(dir, 'mv', 'a.txt', 'b.txt');
    write('b.txt', '1\n2\n3\n4\n5\n6\n7\nX\n');
    commitAll(dir, 'renomeia');
    const [last] = (await snap()).commits;
    expect((await service.details(panelId, last!.hash)).files).toEqual([{ oldPath: 'a.txt', path: 'b.txt', type: 'renamed' }]);
    const d = await service.diff(panelId, { kind: 'commit', hash: last!.hash, path: 'b.txt' }, false);
    expect(d.kind === 'text' && d.hunks[0]!.lines.filter((l) => l.type !== 'context').map((l) => l.text)).toEqual(['8', 'X']);

    git(dir, 'switch', '-q', '-c', 'feat', 'HEAD~1');
    write('c.txt', 'c\n');
    commitAll(dir, 'c');
    git(dir, 'switch', '-q', 'main');
    git(dir, 'merge', '-q', '--no-edit', 'feat');
    const [merge] = (await snap()).commits;
    expect(merge!.parents).toHaveLength(2);
    expect((await service.details(panelId, merge!.hash)).files).toEqual([{ path: 'c.txt', type: 'added' }]);
  });
});

describe('GitService: commit', () => {
  const hook = (script: string): void => {
    write('.git/hooks/pre-commit', `#!/bin/sh\n${script}\n`);
    chmodSync(join(dir, '.git', 'hooks', 'pre-commit'), 0o755);
  };

  it('só o que está preparado; hook que recusa não cria commit e mostra a saída', async () => {
    write('a.txt', 'a\n');
    write('b.txt', 'b\n');
    await run({ type: 'stage', paths: ['a.txt'] });
    hook('echo "falta o teste"; exit 1');
    const refused = await run({ type: 'commit', message: 'a' });
    expect(refused).toMatchObject({ ok: false, failure: 'git' });
    expect(refused.output).toContain('falta o teste');
    expect((await snap()).commits).toHaveLength(0);
    hook('exit 0');
    expect(await run({ type: 'commit', message: 'a' })).toMatchObject({ ok: true });
    expect(await files()).toEqual(['untracked:b.txt']);
    expect(await run({ type: 'commit', message: 'nada' })).toMatchObject({ ok: false, failure: 'invalid' });
  });

  it('hook lento pode ser cancelado', async () => {
    write('a.txt', 'a\n');
    await run({ type: 'stage', paths: ['a.txt'] });
    hook('sleep 30');
    const pending = run({ type: 'commit', message: 'a' });
    await new Promise((r) => setTimeout(r, 1500));
    expect(service.busyCount()).toBe(1);
    const started = Date.now();
    service.cancel(panelId);
    expect(await pending).toMatchObject({ ok: false, failure: 'cancelled' });
    expect(Date.now() - started).toBeLessThan(15_000);
    expect((await snap()).commits).toHaveLength(0);
  });
});

describe('GitService: branches e remoto', () => {
  let other: string;
  beforeEach(() => {
    git(base, 'init', '-q', '--bare', 'remoto.git');
    write('a.txt', 'um\n');
    commitAll(dir, 'a');
    git(dir, 'remote', 'add', 'origin', join(base, 'remoto.git'));
    other = join(base, 'outro');
  });
  const pushFromOther = (name: string): void => {
    if (!existsSync(other)) git(base, 'clone', '-q', 'remoto.git', 'outro');
    writeFileSync(join(other, name), 'x\n');
    commitAll(other, name);
    git(other, 'push', '-q');
  };

  it('cria a partir de um commit, recusa nomes ruins e não perde alterações na troca', async () => {
    const first = (await snap()).status.head!;
    write('a.txt', 'dois\n');
    commitAll(dir, 'b');
    expect(await run({ type: 'createBranch', name: 'antiga', start: first, checkout: false })).toMatchObject({ ok: true });
    expect((await snap()).refs).toContainEqual({ kind: 'branch', name: 'antiga', hash: first });
    for (const name of ['minha branch', '-f', 'a..b']) expect(await run({ type: 'createBranch', name, start: null, checkout: true })).toMatchObject({ ok: false, failure: 'invalid' });

    write('a.txt', 'não commitado\n');
    expect(await run({ type: 'switch', branch: 'antiga', remote: false })).toMatchObject({ ok: false, failure: 'dirty' });
    expect((await snap()).status.branch).toBe('main');
    expect(readFileSync(join(dir, 'a.txt'), 'utf8')).toBe('não commitado\n');
    expect(await run({ type: 'switch', branch: 'sumiu', remote: false })).toMatchObject({ ok: false, failure: 'stale' });
  });

  it('primeiro push, push recusado, pull que avança e branches divergentes', async () => {
    expect(await run({ type: 'push', setUpstream: 'origin' })).toMatchObject({ ok: true });
    expect((await snap()).status).toMatchObject({ upstream: 'origin/main', ahead: 0, behind: 0 });

    pushFromOther('b.txt');
    expect(await run({ type: 'pull', mode: 'ff' })).toMatchObject({ ok: true });
    expect(existsSync(join(dir, 'b.txt'))).toBe(true);

    pushFromOther('c.txt');
    write('d.txt', 'd\n');
    commitAll(dir, 'd');
    const before = git(base, '--git-dir=remoto.git', 'rev-parse', 'main');
    expect(await run({ type: 'push', setUpstream: null })).toMatchObject({ ok: false, failure: 'rejected' });
    expect(git(base, '--git-dir=remoto.git', 'rev-parse', 'main')).toBe(before);
    expect(await run({ type: 'pull', mode: 'ff' })).toMatchObject({ ok: false, failure: 'diverged' });
    expect((await snap()).status).toMatchObject({ ahead: 1, behind: 1 });
    expect(await run({ type: 'pull', mode: 'rebase' })).toMatchObject({ ok: true });
    expect((await snap()).status).toMatchObject({ ahead: 1, behind: 0 });
  });

  it('branch remota ganha uma local; dois painéis do mesmo repositório usam a mesma fila', async () => {
    await run({ type: 'push', setUpstream: 'origin' });
    git(base, 'clone', '-q', 'remoto.git', 'outro');
    git(other, 'switch', '-q', '-c', 'feat/x');
    git(other, 'push', '-q', '-u', 'origin', 'feat/x');
    expect(await run({ type: 'fetch' })).toMatchObject({ ok: true });
    expect(await run({ type: 'switch', branch: 'origin/feat/x', remote: true })).toMatchObject({ ok: true });
    expect((await snap()).status).toMatchObject({ branch: 'feat/x', upstream: 'origin/feat/x' });

    const second = await open(dir);
    write('p.txt', 'p\n');
    write('q.txt', 'q\n');
    const both = await Promise.all([run({ type: 'stage', paths: ['p.txt'] }), service.run(second, { type: 'stage', paths: ['q.txt'] })]);
    expect(both.map((r) => r.ok)).toEqual([true, true]);
    expect(onChanged).toHaveBeenCalledWith(second);
  });

  it('merge com conflito aparece como operação em andamento', async () => {
    git(dir, 'switch', '-q', '-c', 'feat');
    write('a.txt', 'feat\n');
    commitAll(dir, 'feat');
    git(dir, 'switch', '-q', 'main');
    write('a.txt', 'main\n');
    commitAll(dir, 'main');
    expect(() => git(dir, 'merge', 'feat')).toThrow();
    const { status } = await snap();
    expect(status.ongoing).toBe('merge');
    expect(status.files).toEqual([{ path: 'a.txt', group: 'conflict', type: 'conflict', sides: { ours: true, theirs: true } }]);
  });
});

describe('GitService: comando digitado', () => {
  const typed = (text: string, confirmed = false) => run({ type: 'typed', text, confirmed });
  const risk = async (text: string) => (await service.preview(panelId, { type: 'typed', text, confirmed: false })).risk;
  beforeEach(() => {
    write('a.txt', '1\n');
    commitAll(dir, 'um');
    write('a.txt', '2\n');
    commitAll(dir, 'dois');
  });

  it('executa, mostra a saída e oferece desfazer', async () => {
    expect(await typed('log --format=%s')).toMatchObject({ ok: true, command: 'git log --format=%s', output: 'dois\num' });
    const head = git(dir, 'rev-parse', 'HEAD').trim();
    expect(await typed('git reset --mixed HEAD~1')).toMatchObject({ ok: true });
    expect(git(dir, 'log', '--format=%s').trim()).toBe('um');
    expect(readFileSync(join(dir, 'a.txt'), 'utf8')).toBe('2\n');
    expect((await snap()).undo).toMatchObject({ of: 'reset', mode: 'mixed', to: head });
  });
  it('não executa sem confirmação o que apaga algo', async () => {
    write('a.txt', 'mexendo\n');
    for (const text of ['reset --hard', 'checkout a.txt', 'checkout .', 'restore a.txt']) {
      expect(await risk(text), text).toBeTruthy();
      expect(await typed(text), text).toMatchObject({ ok: false, failure: 'invalid' });
    }
    expect(readFileSync(join(dir, 'a.txt'), 'utf8')).toBe('mexendo\n');
    expect(await typed('checkout a.txt', true)).toMatchObject({ ok: true });
    expect(readFileSync(join(dir, 'a.txt'), 'utf8')).toBe('2\n');
  });
  it('trocar de branch com checkout não pede confirmação', async () => {
    git(dir, 'branch', 'pix');
    expect(await risk('checkout pix')).toBeUndefined();
    expect(await typed('checkout pix')).toMatchObject({ ok: true });
  });
  it('recusa o que é do terminal e devolve o erro do Git', async () => {
    expect(await typed('rebase -i HEAD~1')).toMatchObject({ ok: false, failure: 'invalid' });
    expect(await typed('status & echo oi')).toMatchObject({ ok: false, failure: 'invalid' });
    expect(await typed('show nao-existe')).toMatchObject({ ok: false, failure: 'git', output: expect.stringContaining('nao-existe') });
  });
  it('corta uma saída grande demais', async () => {
    write('grande.txt', 'x'.repeat(300_000));
    commitAll(dir, 'grande');
    const r = await typed('show HEAD:grande.txt');
    expect(r).toMatchObject({ ok: true });
    expect(r.output.length).toBeLessThan(201_000);
    write('enorme.txt', 'x'.repeat(17 * 1024 * 1024));
    commitAll(dir, 'enorme');
    expect(await typed('show HEAD:enorme.txt')).toMatchObject({ ok: true, output: expect.stringContaining('cortado aqui') });
  });
});
