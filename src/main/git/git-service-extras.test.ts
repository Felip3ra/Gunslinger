import { mkdirSync, utimesSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TestRepo } from './test-repo';

vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

let r: TestRepo;
beforeEach(async () => {
  r = await TestRepo.create();
});
afterEach(() => r.dispose());

describe('comparar', () => {
  it('desde que se separaram ou por inteiro, com renomeação e commits de cada lado', async () => {
    const text = Array.from({ length: 20 }, (_, i) => `linha ${i}\n`).join('');
    const base = r.commit('base', 'a.txt', text);
    r.git('switch', '-q', '-c', 'feat');
    r.git('mv', 'a.txt', 'b.txt');
    const feat = r.commit('feat', 'b.txt', `${text}fim\n`);
    r.git('switch', '-q', 'main');
    const main = r.commit('main', 'm.txt', 'm\n');
    const c = await r.inquiry.compare(r.panelId, main, feat, false);
    expect(c).toEqual({ ok: true, base, unrelated: false, truncated: false, onlyFrom: 1, onlyTo: 1, files: [{ path: 'b.txt', oldPath: 'a.txt', type: 'renamed' }] });
    const direct = await r.inquiry.compare(r.panelId, main, feat, true);
    expect(direct).toMatchObject({ base: main });
    expect(direct.ok && direct.files.map((f) => `${f.type} ${f.path}`).sort()).toEqual(['deleted m.txt', 'renamed b.txt']);
    const d = await r.service.diff(r.panelId, { kind: 'compare', from: base, to: feat, path: 'b.txt', oldPath: 'a.txt' }, false);
    expect(d.kind === 'text' && d.hunks.flatMap((h) => h.lines.filter((l) => l.type !== 'context').map((l) => l.text))).toEqual(['fim']);
    const found = await r.inquiry.query(r.panelId, { kind: 'between', from: main, to: feat });
    expect(found.ok && found.found.map((f) => f.subject)).toEqual(['feat']);
  });

  it('históricos sem commit em comum', async () => {
    const main = r.commit('base', 'a.txt', 'a\n');
    r.git('switch', '-q', '--orphan', 'outra');
    const other = r.commit('outra', 'o.txt', 'o\n');
    expect(await r.inquiry.compare(r.panelId, main, other, false)).toMatchObject({ ok: true, unrelated: true, base: main, onlyFrom: 1, onlyTo: 1 });
  });
});

describe('ignorar arquivo e coautores', () => {
  it('acrescenta ao .gitignore, sem repetir, e avisa quando outra regra vence', async () => {
    r.commit('a', '.gitignore', 'dist\n!*.log');
    mkdirSync(join(r.dir, 'tmp [1]'));
    r.write('tmp [1]/x.txt', 'x');
    r.write('b.cache', 'b');
    r.write('c.log', 'c');
    expect(await r.run({ type: 'ignore', path: 'tmp [1]/x.txt', rule: 'folder' })).toMatchObject({ ok: true });
    expect(await r.run({ type: 'ignore', path: 'b.cache', rule: 'extension' })).toMatchObject({ ok: true });
    expect(r.text('.gitignore')).toBe('dist\n!*.log\n/tmp \\[1\\]/\n*.cache\n');
    expect(await r.files()).toEqual(['unstaged:.gitignore', 'untracked:c.log']);
    expect(await r.run({ type: 'ignore', path: 'b.cache', rule: 'extension' })).toMatchObject({ failure: 'stale' });
    expect(await r.run({ type: 'ignore', path: '.gitignore', rule: 'file' })).toMatchObject({ failure: 'stale' });
  });

  it('lista quem fez commits, menos a própria pessoa', async () => {
    r.commit('a', 'a.txt', 'a');
    r.git('commit', '-q', '--allow-empty', '-m', 'b', '--author', 'Léo <leo@exemplo.com>');
    expect(await r.service.authors(r.panelId)).toEqual([{ name: 'Léo', email: 'leo@exemplo.com' }]);
  });
});

describe('busca automática', () => {
  const remote = async (): Promise<string> => {
    r.commit('base', 'a.txt', 'a\n');
    r.git('init', '-q', '--bare', join(r.base, 'remoto.git'));
    r.git('remote', 'add', 'origin', join(r.base, 'remoto.git'));
    r.git('push', '-q', '-u', 'origin', 'main');
    const other = join(r.base, 'outro');
    r.gitIn(r.base, 'clone', '-q', join(r.base, 'remoto.git'), other);
    return other;
  };
  const push = (other: string): void => {
    r.gitIn(other, 'commit', '-q', '--allow-empty', '-m', 'novo');
    r.gitIn(other, 'push', '-q');
  };
  const old = (): void => utimesSync(join(r.dir, '.git', 'FETCH_HEAD'), new Date(0), new Date(0));

  it('só busca ligada e fora do intervalo, e conta os commits novos', async () => {
    const other = await remote();
    push(other);
    await r.service.autoFetch();
    expect(r.fetched).toEqual([]);
    r.fetchMinutes = 10;
    await r.service.autoFetch();
    expect(r.fetched).toMatchObject([{ error: null, news: { count: 1, upstream: 'origin/main' } }]);
    push(other);
    // Buscado há pouco: espera o intervalo.
    await r.service.autoFetch();
    expect(r.fetched).toHaveLength(1);
    expect((await r.snap()).status.behind).toBe(1);
  });

  it('falha é informada; a operação da pessoa passa na frente', async () => {
    const other = await remote();
    r.fetchMinutes = 10;
    r.git('remote', 'set-url', 'origin', join(r.base, 'nada.git'));
    await r.service.autoFetch();
    expect(r.fetched[0]!.error).toBeTruthy();
    expect(r.fetched[0]!.news).toBeNull();

    r.git('remote', 'set-url', 'origin', join(r.base, 'remoto.git'));
    push(other);
    const again = await r.service.open(r.dir); // mesmo repositório: a última tentativa continua valendo
    expect(again.ok).toBe(true);
    r.git('fetch', '-q');
    old();
    const results = await Promise.all([r.service.autoFetch(), r.run({ type: 'createBranch', name: 'x', start: null, checkout: false })]);
    expect(results[1]).toMatchObject({ ok: true });
  });
});
