import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { GitAction } from '@shared/git/actions';
import { fromProcessEnv } from '../env/env-utils';
import { getPlatformAdapter } from '../platform';
import { GitRunner } from './git-runner';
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

describe('GitService: trechos', () => {
  const long = (first: string, last: string, eol = '\n'): string => [first, ...Array.from({ length: 20 }, (_, i) => `linha ${i}`), last, ''].join(eol);
  const hunk = async (type: 'stageHunk' | 'unstageHunk' | 'discardHunk', path: string, index: number, lines?: number[]) => {
    const d = await service.diff(panelId, { kind: 'local', group: type === 'unstageHunk' ? 'staged' : 'unstaged', path }, false);
    if (d.kind !== 'text' || !d.id) throw new Error(`sem trechos: ${JSON.stringify(d)}`);
    return run({ type, path, hunk: index, diffId: d.id, ...(lines ? { lines } : {}) });
  };
  const index = (path: string): Buffer => execFileSync('git', ['show', `:${path}`], { cwd: dir, env: env as NodeJS.ProcessEnv });

  it('prepara, desfaz e descarta um de dois trechos, byte a byte (Windows-1252, CRLF, sem quebra no fim)', async () => {
    const bytes = (a: string, b: string): Buffer => Buffer.from(long(a, b, '\r\n').trimEnd(), 'latin1');
    write('l.txt', bytes('café', 'pão'));
    commitAll(dir, 'a');
    write('l.txt', bytes('chá', 'açaí'));
    expect(await hunk('stageHunk', 'l.txt', 1)).toMatchObject({ ok: true });
    expect(index('l.txt')).toEqual(bytes('café', 'açaí'));
    expect(await hunk('stageHunk', 'l.txt', 0)).toMatchObject({ ok: true });
    expect(index('l.txt')).toEqual(bytes('chá', 'açaí'));
    expect(await hunk('unstageHunk', 'l.txt', 1)).toMatchObject({ ok: true });
    expect(index('l.txt')).toEqual(bytes('chá', 'pão'));
    expect(await hunk('discardHunk', 'l.txt', 0)).toMatchObject({ ok: true });
    expect(readFileSync(join(dir, 'l.txt'))).toEqual(bytes('chá', 'pão'));
  });

  it('arquivo com autocrlf: descartar um trecho mantém os fins de linha', async () => {
    git(dir, 'config', 'core.autocrlf', 'true');
    write('w.txt', long('um', 'dois', '\r\n'));
    commitAll(dir, 'a');
    write('w.txt', long('UM', 'DOIS', '\r\n'));
    expect(await hunk('discardHunk', 'w.txt', 1)).toMatchObject({ ok: true });
    expect(readFileSync(join(dir, 'w.txt'), 'utf8')).toBe(long('UM', 'dois', '\r\n'));
    expect(await hunk('stageHunk', 'w.txt', 0)).toMatchObject({ ok: true });
    expect(index('w.txt').toString()).toBe(long('UM', 'dois'));
  });

  it('conteúdo repetido: o trecho cai na posição certa', async () => {
    const block = 'a\nb\nc\nx\nd\ne\nf\n';
    write('r.txt', block.repeat(6));
    commitAll(dir, 'a');
    const changed = block.repeat(6).split('\n');
    changed.splice(0, 0, ...Array.from({ length: 14 }, (_, i) => `novo ${i}`));
    changed[14 + 7 * 4 + 3] = 'Y';
    write('r.txt', changed.join('\n'));
    expect(await hunk('stageHunk', 'r.txt', 1)).toMatchObject({ ok: true });
    const expected = block.repeat(6).split('\n');
    expected[7 * 4 + 3] = 'Y';
    expect(index('r.txt').toString()).toBe(expected.join('\n'));
  });

  it('diff desatualizado: nada é aplicado', async () => {
    write('a.txt', long('um', 'dois'));
    commitAll(dir, 'a');
    write('a.txt', long('UM', 'DOIS'));
    const d = await service.diff(panelId, { kind: 'local', group: 'unstaged', path: 'a.txt' }, false);
    write('a.txt', long('outra', 'DOIS'));
    expect(await run({ type: 'stageHunk', path: 'a.txt', hunk: 0, diffId: d.kind === 'text' ? d.id! : '' })).toMatchObject({ ok: false, failure: 'stale' });
    expect(index('a.txt').toString()).toBe(long('um', 'dois'));
  });

  it('arquivo novo preparado, arquivo excluído e opções de diff do usuário', async () => {
    git(dir, 'config', 'diff.noprefix', 'true');
    git(dir, 'config', 'apply.whitespace', 'fix');
    write('x.txt', 'um  \n');
    commitAll(dir, 'a');
    write('novo.txt', 'n\n');
    git(dir, 'add', 'novo.txt');
    expect(await hunk('unstageHunk', 'novo.txt', 0)).toMatchObject({ ok: true });
    rmSync(join(dir, 'x.txt'));
    expect(await hunk('discardHunk', 'x.txt', 0)).toMatchObject({ ok: true });
    expect(readFileSync(join(dir, 'x.txt'), 'utf8')).toBe('um  \n');
    rmSync(join(dir, 'x.txt'));
    expect(await hunk('stageHunk', 'x.txt', 0)).toMatchObject({ ok: true });
    expect(await files()).toEqual(['staged:x.txt', 'untracked:novo.txt']);
  });

  it('linhas soltas: prepara, desfaz e descarta só as escolhidas, sem mudar os outros bytes', async () => {
    const bytes = (...l: string[]): Buffer => Buffer.from(l.map((x) => `${x}\r\n`).join(''), 'latin1');
    write('l.txt', bytes('um', 'dois', 'três', 'fim'));
    commitAll(dir, 'a');
    write('l.txt', bytes('um', 'DOIS', 'TRÊS', 'novo', 'fim'));
    // Trecho: 0 um, 1 -dois, 2 -três, 3 +DOIS, 4 +TRÊS, 5 +novo, 6 fim.
    expect(await hunk('stageHunk', 'l.txt', 0, [2, 4])).toMatchObject({ ok: true });
    expect(index('l.txt')).toEqual(bytes('um', 'dois', 'TRÊS', 'fim'));
    // Preparado: 0 um, 1 dois, 2 -três, 3 +TRÊS, 4 fim. Só o acréscimo volta: a remoção continua preparada.
    expect(await hunk('unstageHunk', 'l.txt', 0, [3])).toMatchObject({ ok: true });
    expect(index('l.txt')).toEqual(bytes('um', 'dois', 'fim'));
    git(dir, 'reset', '-q');
    expect(await hunk('discardHunk', 'l.txt', 0, [5])).toMatchObject({ ok: true });
    expect(readFileSync(join(dir, 'l.txt'))).toEqual(bytes('um', 'DOIS', 'TRÊS', 'fim'));
    expect(await hunk('discardHunk', 'l.txt', 0, [1, 3])).toMatchObject({ ok: true });
    expect(readFileSync(join(dir, 'l.txt'))).toEqual(bytes('um', 'dois', 'TRÊS', 'fim'));
  });

  it('linhas soltas ao acaso: preparar todas, uma de cada vez, dá o arquivo inteiro', async () => {
    let seed = 7;
    const random = (n: number): number => (seed = (seed * 48271) % 2147483647) % n;
    for (let round = 0; round < 2; round++) {
      const before = Array.from({ length: 9 }, () => `l${random(5)}`);
      const after = before.flatMap((l) => [[l], [], [`x${random(5)}`], [l, `y${random(5)}`]][random(4)]!);
      write('r.txt', `${before.join('\n')}\n`);
      commitAll(dir, `r${round}`);
      write('r.txt', `${after.join('\n')}\n`);
      for (let guard = 0; guard < 60; guard++) {
        const d = await service.diff(panelId, { kind: 'local', group: 'unstaged', path: 'r.txt' }, false);
        if (d.kind !== 'text' || !d.id) break;
        const at = random(d.hunks.length);
        const changes = d.hunks[at]!.lines.flatMap((l, i) => (l.type === 'add' || l.type === 'del' ? [i] : []));
        expect(await hunk('stageHunk', 'r.txt', at, [changes[random(changes.length)]!])).toMatchObject({ ok: true });
      }
      expect(index('r.txt').toString()).toBe(`${after.join('\n')}\n`);
    }
  }, 60_000);

  it('linhas soltas de arquivo novo, excluído e sem quebra no fim', async () => {
    write('x.txt', 'a\nb\nc\n');
    write('s.txt', 'a\nb');
    commitAll(dir, 'a');
    write('novo.txt', 'um\ndois\n');
    git(dir, 'add', 'novo.txt');
    expect(await hunk('unstageHunk', 'novo.txt', 0, [1])).toMatchObject({ ok: true });
    expect(index('novo.txt').toString()).toBe('um\n');
    rmSync(join(dir, 'x.txt'));
    expect(await hunk('stageHunk', 'x.txt', 0, [1])).toMatchObject({ ok: true });
    expect(index('x.txt').toString()).toBe('a\nc\n');
    // -b (sem quebra), +b, +c: só a última linha não dá para separar.
    write('s.txt', 'a\nb\nc\n');
    const r = await hunk('stageHunk', 's.txt', 0, [4]);
    expect(r).toMatchObject({ ok: false });
    expect(r.output).toContain('fim do arquivo');
    expect(index('s.txt').toString()).toBe('a\nb');
    expect(await hunk('stageHunk', 's.txt', 0)).toMatchObject({ ok: true });
  });

  it('ignorar espaços esconde a mudança e não deixa operar em trechos; imagens vêm dos dois lados', async () => {
    write('e.txt', 'a\n\tb\nc\n');
    write('i.png', Buffer.from([137, 80, 78, 71, 0, 1]));
    commitAll(dir, 'a');
    write('e.txt', 'a\n  b\nC\n');
    write('i.png', Buffer.from([137, 80, 78, 71, 0, 2]));
    const d = await service.diff(panelId, { kind: 'local', group: 'unstaged', path: 'e.txt' }, false, true);
    expect(d).toMatchObject({ kind: 'text', id: null });
    expect(d.kind === 'text' && d.hunks[0]!.lines.filter((l) => l.type === 'del').map((l) => l.text)).toEqual(['c']);
    const url = (last: number): string => `data:image/png;base64,${Buffer.from([137, 80, 78, 71, 0, last]).toString('base64')}`;
    expect(await service.diff(panelId, { kind: 'local', group: 'unstaged', path: 'i.png' }, false)).toEqual({ kind: 'binary', images: { before: url(1), after: url(2) } });
    expect(await service.diff(panelId, { kind: 'commit', hash: git(dir, 'rev-parse', 'HEAD').trim(), path: 'i.png' }, false)).toEqual({ kind: 'binary', images: { before: null, after: url(1) } });
  });

  it('renomeado não tem trechos avulsos', async () => {
    write('a.txt', long('um', 'dois'));
    commitAll(dir, 'a');
    git(dir, 'mv', 'a.txt', 'b.txt');
    write('b.txt', long('um', 'DOIS'));
    git(dir, 'add', '-A');
    expect(await service.diff(panelId, { kind: 'local', group: 'staged', path: 'b.txt' }, false)).toMatchObject({ kind: 'text', id: null });
  });
});

describe('GitService: corrigir o último commit', () => {
  it('só a mensagem, só o conteúdo, commit que mudou e commit já enviado', async () => {
    write('a.txt', 'um\n');
    commitAll(dir, 'errado');
    const head = async (): Promise<string> => (await snap()).status.head!;
    const first = await head();
    const tree = git(dir, 'rev-parse', 'HEAD^{tree}');
    write('b.txt', 'solto\n');
    expect(await service.preview(panelId, { type: 'amend', message: 'x', head: first })).toMatchObject({ pushed: false });
    expect(await run({ type: 'amend', message: 'certo', head: first })).toMatchObject({ ok: true });
    expect((await snap()).commits).toMatchObject([{ subject: 'certo' }]);
    expect(git(dir, 'rev-parse', 'HEAD^{tree}')).toBe(tree);
    expect(await run({ type: 'amend', message: 'de novo', head: first })).toMatchObject({ ok: false, failure: 'stale' });

    await run({ type: 'stage', paths: ['b.txt'] });
    expect(await run({ type: 'amend', message: 'certo', head: await head() })).toMatchObject({ ok: true });
    expect((await service.details(panelId, await head())).files.map((f) => f.path)).toEqual(['a.txt', 'b.txt']);

    git(base, 'init', '-q', '--bare', 'remoto.git');
    git(dir, 'remote', 'add', 'origin', join(base, 'remoto.git'));
    await run({ type: 'push', setUpstream: 'origin' });
    expect(await service.preview(panelId, { type: 'amend', message: 'x', head: await head() })).toMatchObject({ pushed: true });
  });
});

describe('GitService: branches, tags e remotos', () => {
  const bare = (): string => join(base, 'remoto.git');
  beforeEach(() => {
    git(base, 'init', '-q', '--bare', 'remoto.git');
    write('a.txt', 'um\n');
    commitAll(dir, 'a');
  });
  const hashOf = (ref: string): string => git(dir, 'rev-parse', `${ref}^{commit}`).trim();

  it('renomeia e exclui branch, contando os commits que só ela tem', async () => {
    git(dir, 'switch', '-q', '-c', 'velha');
    for (const n of ['b', 'c']) {
      write(`${n}.txt`, n);
      commitAll(dir, n);
    }
    git(dir, 'switch', '-q', 'main');
    expect(await run({ type: 'renameBranch', from: 'velha', to: 'nome ruim' })).toMatchObject({ failure: 'invalid' });
    expect(await run({ type: 'renameBranch', from: 'velha', to: 'nova' })).toMatchObject({ ok: true });
    const hash = hashOf('nova');
    const action = { type: 'deleteBranch' as const, name: 'nova', hash };
    expect(await service.preview(panelId, action)).toMatchObject({ command: 'git branch -D nova', lost: 2 });
    git(dir, 'tag', 'guarda', 'nova~1');
    expect(await service.preview(panelId, action)).toMatchObject({ lost: 1 });
    expect(await run({ ...action, hash: hashOf('main') })).toMatchObject({ failure: 'stale' });
    expect(await run({ type: 'deleteBranch', name: 'main', hash: hashOf('main') })).toMatchObject({ failure: 'invalid' });
    expect(await run(action)).toMatchObject({ ok: true });
    expect((await snap()).refs.map((r) => r.name)).toEqual(expect.not.arrayContaining(['nova']));
  });

  it('tags simples e anotadas: criar, enviar e excluir', async () => {
    git(dir, 'remote', 'add', 'origin', bare());
    git(dir, 'config', 'tag.gpgSign', 'true');
    const start = hashOf('main');
    expect(await run({ type: 'createTag', name: 'v1', start, message: null })).toMatchObject({ ok: true });
    git(dir, 'config', 'tag.gpgSign', 'false');
    expect(await run({ type: 'createTag', name: 'v2', start, message: 'Versão 2\ncom detalhes' })).toMatchObject({ ok: true });
    expect(await run({ type: 'createTag', name: '-d', start, message: null })).toMatchObject({ failure: 'invalid' });
    expect((await snap()).refs.filter((r) => r.kind === 'tag')).toHaveLength(2);
    expect(await run({ type: 'pushTag', name: 'v2', remote: 'origin' })).toMatchObject({ ok: true });
    expect(git(bare(), 'tag')).toBe('v2\n');
    expect(await run({ type: 'deleteTag', name: 'v2', hash: start })).toMatchObject({ ok: true });
    expect(git(dir, 'tag')).toBe('v1\n');
  });

  it('branch remota: exclui só se ninguém enviou nada depois', async () => {
    git(dir, 'remote', 'add', 'origin', bare());
    git(dir, 'push', '-q', 'origin', 'main', 'main:feat/x');
    git(base, 'clone', '-q', '-b', 'feat/x', 'remoto.git', 'outro');
    const seen = hashOf('origin/feat/x');
    writeFileSync(join(base, 'outro', 'z.txt'), 'z');
    commitAll(join(base, 'outro'), 'z');
    git(join(base, 'outro'), 'push', '-q');
    const action = { type: 'deleteRemoteBranch' as const, remote: 'origin', name: 'feat/x', hash: seen };
    expect(await run(action)).toMatchObject({ ok: false, failure: 'rejected' });
    await run({ type: 'fetch' });
    const now = { ...action, hash: hashOf('origin/feat/x') };
    expect(await service.preview(panelId, now)).toMatchObject({ lost: 1 });
    expect(await run(now)).toMatchObject({ ok: true });
    expect(git(bare(), 'branch', '--list', 'feat/x')).toBe('');
  });

  it('remotos: adicionar, renomear, alterar e remover, sem mostrar credenciais', async () => {
    const added = await run({ type: 'addRemote', name: 'origin', url: 'https://ana:tok3n@exemplo.com/r.git' });
    expect(added).toMatchObject({ ok: true, command: 'git remote add origin https://***@exemplo.com/r.git' });
    expect(await service.remotes(panelId)).toEqual([{ name: 'origin', url: 'https://***@exemplo.com/r.git' }]);
    expect(await service.insertable(panelId, { type: 'setRemoteUrl', name: 'origin', url: 'https://ana:tok3n@exemplo.com/r.git' }, 'pwsh')).toBeNull();
    expect(await run({ type: 'renameRemote', from: 'origin', to: 'casa' })).toMatchObject({ ok: true });
    expect(await run({ type: 'setRemoteUrl', name: 'casa', url: 'https://***@exemplo.com/r.git' })).toMatchObject({ failure: 'invalid' });
    expect(await run({ type: 'setRemoteUrl', name: 'casa', url: bare() })).toMatchObject({ ok: true });
    expect(await service.remotes(panelId)).toEqual([{ name: 'casa', url: bare() }]);
    expect(await run({ type: 'removeRemote', name: 'casa' })).toMatchObject({ ok: true });
    expect((await snap()).status.remotes).toEqual([]);
    for (const [name, url] of [['-f', 'x'], ['a b', 'x'], ['ok', '--upload-pack=x']] as const) expect(await run({ type: 'addRemote', name, url })).toMatchObject({ failure: 'invalid' });
  });
});
