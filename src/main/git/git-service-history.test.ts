import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { GitAction } from '@shared/git/actions';
import { TestRepo } from './test-repo';

vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

let r: TestRepo;
beforeEach(async () => {
  r = await TestRepo.create();
});
afterEach(() => r.dispose());

const reset = (mode: 'soft' | 'mixed' | 'hard', hash: string): GitAction => ({ type: 'reset', mode, branch: 'main', head: r.hash(), hash });
const undo = async () => {
  const { undo: u } = await r.snap();
  if (!u) throw new Error('sem desfazer');
  return r.run({ type: 'undo', ...u });
};

describe('GitService: juntar branches', () => {
  it('merge com prévia, uma tag de mesmo nome e branch que mudou por fora', async () => {
    r.commit('base', 'a.txt', 'a\n');
    r.git('tag', 'feat');
    r.git('switch', '-q', '-c', 'feat');
    const tip = r.commit('feat 1', 'f.txt', 'f\n');
    r.git('switch', '-q', 'main');
    const main = r.commit('main 1', 'm.txt', 'm\n');
    const action: GitAction = { type: 'merge', into: 'main', intoHash: main, source: { kind: 'branch', name: 'feat' }, hash: tip };
    expect(await r.service.preview(r.panelId, action)).toMatchObject({ command: 'git merge --ff --no-edit feat', compare: { own: 1, other: 1 } });
    expect(await r.run({ ...action, intoHash: tip })).toMatchObject({ failure: 'stale' });
    expect(await r.run(action)).toMatchObject({ ok: true });
    expect(await r.subjects()).toContain('feat 1');
    expect(r.hash('refs/heads/feat')).toBe(tip);
    expect(await undo()).toMatchObject({ ok: true });
    expect(r.hash()).toBe(main);
  });

  it('rebase avisa sobre commits enviados e merges desmontados', async () => {
    r.git('init', '-q', '--bare', join(r.base, 'remoto.git'));
    r.git('remote', 'add', 'origin', join(r.base, 'remoto.git'));
    r.commit('base', 'a.txt', 'a\n');
    r.git('switch', '-q', '-c', 'lado');
    r.commit('lado', 'l.txt', 'l\n');
    r.git('switch', '-q', '-c', 'feat', 'main');
    r.commit('feat 1', 'f.txt', 'f\n');
    r.git('push', '-q', '-u', 'origin', 'feat');
    r.git('merge', '-q', '--no-edit', 'lado');
    r.git('switch', '-q', 'main');
    r.commit('main 1', 'm.txt', 'm\n');
    r.git('switch', '-q', 'feat');
    const action: GitAction = { type: 'rebase', branch: 'feat', branchHash: r.hash(), onto: { kind: 'branch', name: 'main' }, hash: r.hash('main') };
    expect(await r.service.preview(r.panelId, action)).toMatchObject({ compare: { own: 3, other: 1 }, pushed: true, merges: 1 });
    r.write('f.txt', 'local\n');
    expect(await r.run(action)).toMatchObject({ failure: 'dirty' });
    r.git('restore', 'f.txt');
    expect(await r.run(action)).toMatchObject({ ok: true });
  });
});

describe('GitService: reset e desfazer', () => {
  it('nas três formas, com volta exata', async () => {
    const one = r.commit('um', 'a.txt', '1\n');
    const two = r.commit('dois', 'a.txt', '2\n');
    expect(await r.service.preview(r.panelId, reset('mixed', one))).toMatchObject({ pushed: false, leaving: { count: 1, gained: 0, commits: [{ hash: two, subject: 'dois' }] } });
    for (const [mode, expected] of [['soft', ['staged:a.txt']], ['mixed', ['unstaged:a.txt']], ['hard', []]] as const) {
      expect(await r.run(reset(mode, one))).toMatchObject({ ok: true });
      expect(r.hash()).toBe(one);
      expect(await r.files()).toEqual(expected);
      expect(await undo()).toMatchObject({ ok: true });
      expect(r.hash()).toBe(two);
      expect(await r.files()).toEqual([]);
      expect(r.text('a.txt')).toBe('2\n');
      expect((await r.snap()).undo).toBeNull();
    }
  });

  it('descartar lista o que se perde, inclusive um arquivo novo que o commit sobrescreveria', async () => {
    r.write('x.txt', 'antigo\n');
    const one = r.commit('um', 'a.txt', '1\n');
    r.git('rm', '-q', 'x.txt');
    r.commit('dois', 'a.txt', '2\n');
    r.write('a.txt', 'local\n');
    r.write('x.txt', 'novo\n');
    r.write('z.txt', 'fica\n');
    expect(await r.service.preview(r.panelId, reset('hard', one))).toMatchObject({ losing: { files: ['a.txt', 'x.txt'], untracked: true } });
    expect(await r.service.preview(r.panelId, reset('mixed', one))).not.toHaveProperty('losing');
  });

  it('desfazer não passa por cima de alterações nem vale depois de outro commit', async () => {
    const one = r.commit('um', 'a.txt', '1\n');
    r.commit('dois', 'a.txt', '2\n');
    await r.run(reset('hard', one));
    r.write('a.txt', 'local\n');
    expect(await undo()).toMatchObject({ ok: false, failure: 'dirty' });
    expect(r.text('a.txt')).toBe('local\n');
    const { undo: old } = await r.snap();
    r.commit('três', 'a.txt', '3\n');
    expect((await r.snap()).undo).toBeNull();
    expect(await r.run({ type: 'undo', ...old! })).toMatchObject({ failure: 'stale' });
  });

  it('desfazer a correção devolve o que foi acrescentado como preparado', async () => {
    const one = r.commit('um', 'a.txt', '1\n');
    r.write('b.txt', 'b\n');
    r.git('add', 'b.txt');
    expect(await r.run({ type: 'amend', message: 'um e b', head: one })).toMatchObject({ ok: true });
    expect(await undo()).toMatchObject({ ok: true });
    expect(r.hash()).toBe(one);
    expect(await r.files()).toEqual(['staged:b.txt']);
  });
});

describe('GitService: reverter, copiar e push forçado', () => {
  it('reverte vários e copia; um merge exige o pai', async () => {
    r.commit('base', 'a.txt', 'a\n');
    r.git('switch', '-q', '-c', 'feat');
    const f1 = r.commit('f1', 'f1.txt', '1\n');
    const f2 = r.commit('f2', 'f2.txt', '2\n');
    r.git('switch', '-q', 'main');
    expect(await r.run({ type: 'cherryPick', commits: [f1, f2], mainline: null })).toMatchObject({ ok: true });
    expect(await r.subjects()).toEqual(['f2', 'f1', 'base']);
    expect(await r.run({ type: 'revert', commits: [r.hash(), r.hash('HEAD~1')], mainline: null })).toMatchObject({ ok: true });
    expect(r.git('ls-files')).toBe('a.txt');

    r.git('reset', '-q', '--hard', 'HEAD~4');
    r.commit('m', 'm.txt', 'm\n');
    r.git('merge', '-q', '--no-edit', 'feat');
    const merged = r.hash();
    expect(await r.run({ type: 'revert', commits: [merged], mainline: null })).toMatchObject({ failure: 'invalid' });
    expect(await r.run({ type: 'revert', commits: [merged], mainline: 3 })).toMatchObject({ failure: 'invalid' });
    expect(await r.run({ type: 'revert', commits: [merged, f1], mainline: 1 })).toMatchObject({ failure: 'invalid' });
    expect(await r.run({ type: 'revert', commits: [merged], mainline: 1 })).toMatchObject({ ok: true });
    expect(r.git('ls-files')).toBe('a.txt\nm.txt');
  });

  it('push forçado só substitui o que a pessoa viu', async () => {
    const remote = join(r.base, 'remoto.git');
    r.git('init', '-q', '--bare', remote);
    r.git('remote', 'add', 'origin', remote);
    r.commit('um', 'a.txt', '1\n');
    const seen = r.commit('dois', 'b.txt', '2\n');
    r.git('push', '-q', '-u', 'origin', 'main');
    await r.run({ type: 'amend', message: 'dois, melhor', head: seen });
    const force: GitAction = { type: 'pushForce', branch: 'main', remote: 'origin', name: 'main', hash: seen };
    expect(await r.service.preview(r.panelId, force)).toMatchObject({ rewritten: true, leaving: { count: 1, commits: [{ subject: 'dois' }] } });

    const other = join(r.base, 'outra');
    r.gitIn(r.base, 'clone', '-q', remote, other);
    r.gitIn(other, 'commit', '-q', '--allow-empty', '-m', 'de outra pessoa');
    r.gitIn(other, 'push', '-q');
    expect(await r.run(force)).toMatchObject({ ok: false, failure: 'rejected' });
    expect(r.gitIn(remote, 'log', '-1', '--format=%s', 'main')).toBe('de outra pessoa');

    await r.run({ type: 'fetch' });
    const now = r.hash('origin/main');
    expect(await r.run(force)).toMatchObject({ failure: 'stale' });
    expect(await r.service.preview(r.panelId, { ...force, hash: now })).toMatchObject({ rewritten: false, leaving: { count: 2 } });
    expect(await r.run({ ...force, hash: now })).toMatchObject({ ok: true });
    expect(r.gitIn(remote, 'log', '-1', '--format=%s', 'main')).toBe('dois, melhor');
  });
});
