import { readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { GitAction } from '@shared/git/actions';
import type { MergeReadResult } from '@shared/git/merge';
import { GitMerge } from './git-merge';
import { MergeDrafts } from './merge-drafts';
import { MergeMemory } from './merge-memory';
import { TestRepo } from './test-repo';

vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

let r: TestRepo;
beforeEach(async () => {
  r = await TestRepo.create();
});
afterEach(() => r.dispose());

const merge = (into: string, name: string): GitAction => ({ type: 'merge', into, intoHash: r.hash(into), source: { kind: 'branch', name }, hash: r.hash(name) });
const preview = (action: GitAction) => r.service.preview(r.panelId, action);

/** a, b e c mudam dos dois lados; d sai na `feat`; e só muda nela. */
function diverge(): void {
  for (const f of ['a.txt', 'b é.txt', 'c.txt', 'd.txt', 'e.txt']) r.write(f, '1\n2\n3\n');
  r.git('add', '-A');
  r.git('commit', '-qm', 'base');
  r.git('switch', '-q', '-c', 'feat');
  for (const f of ['a.txt', 'b é.txt', 'c.txt', 'e.txt']) r.write(f, '1\nfeat\n3\n');
  r.git('rm', '-q', 'd.txt');
  r.git('commit', '-qam', 'na feat');
  r.git('switch', '-q', 'main');
  for (const f of ['a.txt', 'b é.txt', 'c.txt', 'd.txt']) r.write(f, '1\nmain\n3\n');
  r.git('commit', '-qam', 'na main');
}

describe('aviso antes de juntar', () => {
  it('diz os mesmos arquivos em que o merge para, sem mudar nada', async () => {
    diverge();
    const head = r.hash('main');
    const { conflicts } = await preview(merge('main', 'feat'));
    expect(await r.files()).toEqual([]);
    expect(r.hash('main')).toBe(head);
    expect(await preview({ type: 'rebase', branch: 'main', branchHash: head, onto: { kind: 'branch', name: 'feat' }, hash: r.hash('feat') })).toMatchObject({ conflicts });
    expect(await r.run(merge('main', 'feat'))).toMatchObject({ failure: 'conflict' });
    const stopped = (await r.snap()).status.files.filter((f) => f.group === 'conflict').map((f) => f.path);
    expect([...conflicts!].sort()).toEqual([...stopped].sort());
    expect(stopped).toHaveLength(4);
  });

  it('sem conflito ou só avançando, a lista vem vazia; no pull, compara com o remoto', async () => {
    r.commit('base', 'a.txt', '1\n');
    r.git('switch', '-q', '-c', 'feat');
    r.commit('b', 'b.txt', '1\n');
    expect((await preview(merge('main', 'feat'))).conflicts).toEqual([]);
    r.git('switch', '-q', 'main');
    r.commit('c', 'c.txt', '1\n');
    expect((await preview(merge('main', 'feat'))).conflicts).toEqual([]);
    expect((await preview({ type: 'pull', mode: 'merge' })).conflicts).toBeNull();
    r.git('update-ref', 'refs/remotes/origin/main', 'feat');
    r.git('remote', 'add', 'origin', r.base);
    r.git('config', 'branch.main.remote', 'origin');
    r.git('config', 'branch.main.merge', 'refs/heads/main');
    r.commit('b daqui', 'b.txt', '2\n');
    expect((await preview({ type: 'pull', mode: 'merge' })).conflicts).toEqual(['b.txt']);
  });
});

it('fica com um lado em vários arquivos, e só nos que têm esse lado', async () => {
  diverge();
  await r.run(merge('main', 'feat'));
  expect(await r.run({ type: 'takeSides', side: 'theirs', paths: ['a.txt', 'd.txt'] })).toMatchObject({ ok: false, failure: 'stale' });
  expect(await r.run({ type: 'takeSides', side: 'theirs', paths: ['a.txt', 'b é.txt'] })).toMatchObject({ ok: true });
  expect(r.git('show', ':a.txt')).toBe(r.git('show', 'feat:a.txt'));
  expect(r.git('show', ':b é.txt')).toBe(r.git('show', 'feat:b é.txt'));
  expect((await r.snap()).status.files.filter((f) => f.group === 'conflict').map((f) => f.path).sort()).toEqual(['c.txt', 'd.txt']);
});

describe('soluções anteriores', () => {
  type Read = Extract<MergeReadResult, { ok: true }>;
  const conflict = { ours: 'main\n', base: '2\n', theirs: 'feat\n' };
  const dir = (): string => join(r.base, 'memoria');
  const editor = (): GitMerge => new GitMerge(r.runner, (id) => r.service.location(id), (key, work) => r.service.exclusive(key, work), new MergeDrafts(join(r.base, 'rascunhos')), new MergeMemory(dir()));
  const read = async (): Promise<Read> => (await editor().read(r.panelId, 'a.txt')) as Read;

  it('ao voltar o conflito, também com os lados trocados, a solução vem junto', async () => {
    diverge();
    await r.run(merge('main', 'feat'));
    const found = await read();
    expect(found.remembered).toEqual([]);
    expect(await editor().save(r.panelId, { path: 'a.txt', id: found.id, format: found.format, text: '1\nos dois\n3\n', solutions: [{ ...conflict, text: 'os dois\n' }] })).toMatchObject({ ok: true });
    r.git('merge', '--abort');
    await r.run(merge('main', 'feat'));
    expect((await read()).remembered).toEqual([{ ...conflict, text: 'os dois\n' }]);
    r.git('merge', '--abort');
    r.git('switch', '-q', 'feat');
    await r.run(merge('feat', 'main'));
    expect((await read()).remembered).toEqual([{ ours: 'feat\n', base: '2\n', theirs: 'main\n', text: 'os dois\n' }]);
  });

  it('guarda a mais nova, esquece as antigas e não depende de um arquivo estragado', async () => {
    const memory = new MergeMemory(dir());
    const day = 24 * 60 * 60_000;
    await Promise.all([memory.learn('repo', [{ ...conflict, text: 'um' }], 0), memory.learn('repo', [{ ...conflict, text: 'dois' }], day)]);
    expect(await memory.find('repo', [conflict])).toEqual([{ ...conflict, text: 'dois' }]);
    expect(await memory.find('outro', [conflict])).toEqual([]);
    await memory.learn('repo', [{ ...conflict, base: 'x', text: 'novo' }], 200 * day);
    expect(await memory.find('repo', [conflict])).toEqual([]);
    writeFileSync(join(dir(), readdirSync(dir())[0]!), '{');
    expect(await memory.find('repo', [conflict])).toEqual([]);
  });
});
