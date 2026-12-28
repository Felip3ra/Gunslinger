import { existsSync } from 'node:fs';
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

const merge = (into: string, name: string): GitAction => ({ type: 'merge', into, intoHash: r.hash(into), source: { kind: 'branch', name }, hash: r.hash(name) });

describe('GitService: stash', () => {
  it('guarda, lista com conteúdo e retira; com nada a guardar, explica', async () => {
    const base = r.commit('um', 'a.txt', '1\n');
    expect(await r.run({ type: 'stashPush', message: '', untracked: false })).toMatchObject({ failure: 'invalid' });
    r.write('novo é.txt', 'n\n');
    expect(await r.run({ type: 'stashPush', message: '', untracked: false })).toMatchObject({ failure: 'invalid', output: expect.stringContaining('novos') });
    r.write('a.txt', '2\n');
    expect(await r.run({ type: 'stashPush', message: '-x "meio" feito', untracked: true })).toMatchObject({ ok: true });
    expect(await r.files()).toEqual([]);

    const [stash] = (await r.snap()).stashes;
    expect(stash).toMatchObject({ parent: base, subject: 'On main: -x "meio" feito' });
    const details = await r.service.details(r.panelId, stash!.hash);
    expect(details).toMatchObject({ stash: true, parents: [base] });
    expect(details.files.map((f) => f.path)).toEqual(['a.txt', 'novo é.txt']);
    const fresh = details.files[1]!;
    expect(await r.service.diff(r.panelId, { kind: 'commit', hash: fresh.commit!, path: fresh.path }, false)).toMatchObject({ kind: 'text' });

    expect(await r.run({ type: 'stashPop', hash: stash!.hash })).toMatchObject({ ok: true });
    expect(await r.files()).toEqual(['unstaged:a.txt', 'untracked:novo é.txt']);
    expect((await r.snap()).stashes).toEqual([]);
  });

  it('age no stash escolhido mesmo se a lista mudou por fora', async () => {
    r.commit('um', 'a.txt', '1\n');
    r.write('a.txt', 'velho\n');
    await r.run({ type: 'stashPush', message: 'velho', untracked: false });
    const [chosen] = (await r.snap()).stashes;
    r.write('a.txt', 'por fora\n');
    r.git('stash', 'push', '-q', '-m', 'por fora');
    expect(await r.service.preview(r.panelId, { type: 'stashDrop', hash: chosen!.hash })).toMatchObject({ command: 'git stash drop "stash@{1}"' });
    expect(await r.run({ type: 'stashDrop', hash: chosen!.hash })).toMatchObject({ ok: true });
    expect((await r.snap()).stashes.map((s) => s.subject)).toEqual(['On main: por fora']);
    expect(await r.run({ type: 'stashDrop', hash: chosen!.hash })).toMatchObject({ failure: 'stale' });
    expect((await r.snap()).stashes).toHaveLength(1);
  });

  it('retirar com conflito mantém o stash', async () => {
    r.commit('um', 'a.txt', '1\n');
    r.write('a.txt', 'guardado\n');
    await r.run({ type: 'stashPush', message: '', untracked: false });
    r.commit('dois', 'a.txt', 'outro\n');
    const [stash] = (await r.snap()).stashes;
    expect(await r.run({ type: 'stashPop', hash: stash!.hash })).toMatchObject({ ok: false, failure: 'conflict' });
    const snap = await r.snap();
    expect(snap.stashes).toHaveLength(1);
    expect(snap.status).toMatchObject({ ongoing: null, files: [{ path: 'a.txt', group: 'conflict' }] });
    expect(await r.run({ type: 'takeSide', path: 'a.txt', side: 'theirs', remove: false })).toMatchObject({ ok: true });
    expect(r.text('a.txt')).toBe('guardado\n');
  });

  it('troca bloqueada por alterações locais é reconhecida', async () => {
    r.commit('um', 'a.txt', '1\n');
    r.git('switch', '-q', '-c', 'feat');
    r.commit('dois', 'a.txt', '2\n');
    r.write('a.txt', 'local\n');
    expect(await r.run({ type: 'switch', branch: 'main', remote: false })).toMatchObject({ failure: 'dirty' });
    expect(r.text('a.txt')).toBe('local\n');
  });
});

/** `main` e `feat` mudam a.txt e b.txt; `feat` exclui c.txt, que `main` alterou. */
function diverge(): void {
  r.write('b.txt', 'b\n');
  r.write('c.txt', 'c\n');
  r.commit('base', 'a.txt', 'a\n');
  r.git('switch', '-q', '-c', 'feat');
  r.git('rm', '-q', 'c.txt');
  r.write('b.txt', 'b feat\n');
  r.commit('na feat', 'a.txt', 'a feat\n');
  r.git('switch', '-q', 'main');
  r.write('b.txt', 'b main\n');
  r.write('c.txt', 'c main\n');
  r.commit('na main', 'a.txt', 'a main\n');
}

describe('GitService: conflitos', () => {
  it('merge: lados com nome, exclusão contra alteração, marcadores, continuar e desfazer', async () => {
    diverge();
    const before = r.hash();
    expect(await r.run(merge('main', 'feat'))).toMatchObject({ ok: false, failure: 'conflict' });
    let snap = await r.snap();
    expect(snap).toMatchObject({ sides: { ours: 'main', theirs: 'feat' }, undo: null, status: { ongoing: 'merge' } });
    expect(snap.status.files.find((f) => f.path === 'c.txt')).toMatchObject({ sides: { ours: true, theirs: false } });

    expect(JSON.stringify(await r.service.diff(r.panelId, { kind: 'local', group: 'conflict', path: 'a.txt' }, false))).toContain('>>>>>>>');
    expect(await r.run({ type: 'continueOp', op: 'merge' })).toMatchObject({ failure: 'invalid' });
    expect(await r.run({ type: 'takeSide', path: 'c.txt', side: 'theirs', remove: false })).toMatchObject({ failure: 'stale' });
    expect(await r.run({ type: 'takeSide', path: 'c.txt', side: 'theirs', remove: true })).toMatchObject({ ok: true });
    expect(existsSync(join(r.dir, 'c.txt'))).toBe(false);
    expect(await r.run({ type: 'takeSide', path: 'a.txt', side: 'theirs', remove: false })).toMatchObject({ ok: true });
    expect(r.text('a.txt')).toBe('a feat\n');

    expect(await r.service.preview(r.panelId, { type: 'markResolved', paths: ['b.txt'] })).toMatchObject({ markers: ['b.txt'] });
    r.write('b.txt', 'b junto\n');
    expect(await r.service.preview(r.panelId, { type: 'markResolved', paths: ['b.txt'] })).toMatchObject({ markers: [] });
    expect(await r.run({ type: 'markResolved', paths: ['b.txt'] })).toMatchObject({ ok: true });
    expect(await r.run({ type: 'continueOp', op: 'merge' })).toMatchObject({ ok: true });
    expect(r.git('log', '-1', '--format=%B')).toBe("Merge branch 'feat'");

    snap = await r.snap();
    expect(snap.undo).toMatchObject({ of: 'merge', to: before });
    expect(await r.run({ type: 'undo', ...snap.undo! })).toMatchObject({ ok: true });
    expect(r.hash()).toBe(before);
  });

  it('abortar um merge volta ao commit anterior', async () => {
    diverge();
    const before = r.hash();
    await r.run(merge('main', 'feat'));
    expect(await r.run({ type: 'abortOp', op: 'rebase' })).toMatchObject({ failure: 'stale' });
    expect(await r.run({ type: 'abortOp', op: 'merge' })).toMatchObject({ ok: true });
    expect(await r.snap()).toMatchObject({ status: { ongoing: null, files: [], head: before }, undo: null });
  });

  it('rebase: os lados são trocados no Git, mas o nome é de quem escreveu; desfazer volta', async () => {
    diverge();
    r.git('switch', '-q', 'feat');
    const before = r.hash();
    expect(await r.run({ type: 'rebase', branch: 'feat', branchHash: before, onto: { kind: 'branch', name: 'main' }, hash: r.hash('main') })).toMatchObject({ failure: 'conflict' });
    const snap = await r.snap();
    expect(snap.status).toMatchObject({ ongoing: 'rebase', branch: null });
    expect(snap.sides).toEqual({ ours: 'main', theirs: `feat (${before.slice(0, 8)} na feat)`, step: '1 de 1' });
    for (const path of ['a.txt', 'b.txt']) expect(await r.run({ type: 'takeSide', path, side: 'theirs', remove: false })).toMatchObject({ ok: true });
    expect(await r.run({ type: 'takeSide', path: 'c.txt', side: 'theirs', remove: true })).toMatchObject({ ok: true });
    expect(r.text('a.txt')).toBe('a feat\n');
    expect(await r.run({ type: 'continueOp', op: 'rebase' })).toMatchObject({ ok: true });
    expect(await r.subjects()).toEqual(['na feat', 'na main', 'base']);

    const { undo } = await r.snap();
    expect(undo).toMatchObject({ of: 'rebase', branch: 'feat', to: before });
    expect(await r.run({ type: 'undo', ...undo! })).toMatchObject({ ok: true });
    expect(r.hash()).toBe(before);
  });

  it('cherry-pick e revert com conflito: nomes, pular e desfazer desde o começo', async () => {
    diverge();
    const before = r.hash();
    const feat = r.hash('feat');
    expect(await r.run({ type: 'cherryPick', commits: [feat], mainline: null })).toMatchObject({ failure: 'conflict' });
    expect(await r.snap()).toMatchObject({ status: { ongoing: 'cherryPick' }, sides: { ours: 'main', theirs: `${feat.slice(0, 8)} na feat` } });
    expect(await r.run({ type: 'skipOp', op: 'cherryPick' })).toMatchObject({ ok: true });
    expect(await r.snap()).toMatchObject({ status: { ongoing: null, head: before }, undo: null });

    // Dois commits: o primeiro entra, o segundo conflita; desfazer volta ao início dos dois.
    const old = r.hash('HEAD~1');
    r.commit('d', 'd.txt', 'd\n');
    const start = r.commit('a de novo', 'a.txt', 'a 3\n');
    expect(await r.run({ type: 'revert', commits: [r.hash('HEAD~1'), r.hash('HEAD~2')], mainline: null })).toMatchObject({ failure: 'conflict' });
    expect((await r.snap()).sides!.theirs).toBe(`sem ${before.slice(0, 8)} na main`);
    for (const path of (await r.snap()).status.files.filter((f) => f.group === 'conflict').map((f) => f.path)) await r.run({ type: 'takeSide', path, side: 'ours', remove: false });
    expect(await r.run({ type: 'continueOp', op: 'revert' })).toMatchObject({ ok: true });
    const { undo } = await r.snap();
    expect(undo).toMatchObject({ of: 'revert', to: start });
    expect(old).not.toBe(start);
  });
});
