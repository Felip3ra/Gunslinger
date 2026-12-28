import { chmodSync, existsSync, rmSync, writeFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ReleaseBench } from './test-release';

vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

let t: ReleaseBench;
let bare: string;
const PULL = { base: 'main', title: 'Versão 1.4.1', body: 'notas' };
const target = { target: 'pull' as const, remote: 'origin', pull: PULL };

beforeEach(async () => {
  t = await ReleaseBench.create();
  bare = t.addRemote();
  t.repo.commit('fix: frete', 'frete.txt', 'ok\n');
  t.repo.commit('feat: cupom', 'cupom.txt', 'ok\n');
});
afterEach(() => t.repo.dispose());

/** O merge na página do serviço, com squash: um commit que ninguém tem aqui. */
function squash(branch = 'release/1.4.1'): string {
  const { repo } = t;
  const tree = repo.gitIn(bare, 'rev-parse', `${branch}^{tree}`).trim();
  const hash = repo.gitIn(bare, '-c', 'user.name=Ana', '-c', 'user.email=ana@exemplo.com', 'commit-tree', tree, '-p', 'main', '-m', 'Versão 1.4.1').trim();
  repo.gitIn(bare, 'update-ref', 'refs/heads/main', hash);
  t.pulls.pull = { ...t.pulls.pull, state: 'merged', merged: hash };
  return hash;
}

describe('release por pull request', () => {
  it('monta em uma branch própria, espera o merge e cria a tag no commit que ficou no destino', async () => {
    const { repo } = t;
    const before = repo.git('rev-parse', 'main').trim();
    const { check, result } = await t.start(null, target);
    expect(result).toEqual({ ok: true });
    expect(check.steps.map((s) => [s.kind, s.remote])).toEqual([['branch', false], ['version', false], ['send', true], ['pull', true], ['wait', true], ['tag', true], ['push', true]]);
    expect(t.pulls.opened).toEqual([{ remote: 'origin', sourceRemote: 'origin', source: 'release/1.4.1', target: 'main', title: PULL.title, body: PULL.body, draft: false }]);
    let run = await t.run();
    expect(run.pull).toMatchObject({ id: 7, checks: '1 rodando' });
    expect(run.steps.at(-3)!.state).toBe('waiting');
    // Nada sai na branch da pessoa, e ainda não há tag.
    expect(repo.git('rev-parse', 'main').trim()).toBe(before);
    expect(repo.git('tag', '-l', 'v1.4.1').trim()).toBe('');

    t.reopen();
    expect(await t.service.resume(repo.dir, true, null)).toEqual({ ok: true });
    expect((await t.run()).finished).toBe(false);

    const merged = squash();
    // Mesmo com a pasta da release já removida.
    repo.git('worktree', 'remove', '--force', t.folder);
    expect(await t.service.resume(repo.dir, true, null)).toEqual({ ok: true });
    run = await t.run();
    expect(run.finished).toBe(true);
    expect(repo.gitIn(bare, 'rev-parse', 'v1.4.1^{commit}').trim()).toBe(merged);
    expect(repo.git('tag', '-l', '--format=%(contents)', 'v1.4.1')).toContain('Frete');
    expect(await t.service.finish(repo.dir, false)).toEqual({ ok: true });
  });

  it('fechado sem merge: para e explica', async () => {
    await t.start(null, target);
    t.pulls.pull = { ...t.pulls.pull, state: 'closed' };
    expect(await t.service.resume(t.repo.dir, true, null)).toMatchObject({ ok: false, message: expect.stringContaining('fechado sem merge') });
    const run = await t.run();
    expect(await t.service.cancel(t.repo.dir, { head: run.folder!.head, dirty: 0 }, run.merge)).toEqual({ ok: true });
    expect(existsSync(t.folder)).toBe(false);
    expect(t.repo.git('branch', '--list', 'release/1.4.1').trim()).toBe('');
  });

  it('parcial: para antes de sair do computador', async () => {
    const { check } = await t.start(['fix: frete'], target);
    expect(check.partial).toBe(true);
    expect(t.pulls.opened).toEqual([]);
    expect(await t.publish()).toEqual({ ok: true });
    expect(t.pulls.opened).toHaveLength(1);
  });

  it('confere o destino e o acesso ao serviço antes', async () => {
    const v = await t.view();
    const check = (pull: Partial<typeof PULL>, files = ['package.json']) => t.service.check(t.repo.dir, t.request(v, null, { ...target, files, pull: { ...PULL, ...pull } }));
    expect((await check({ base: 'sumiu' })).problems).toEqual([expect.stringContaining('sumiu não existe em origin')]);
    expect((await check({ title: ' ' })).problems).toEqual(['Escreva o título.']);
    t.pulls.down = 'Falta o gh.';
    expect((await check({})).problems).toEqual(['Falta o gh.']);
    t.pulls.down = null;
    t.repo.git('push', '-q', 'origin', 'main');
    expect((await check({}, [])).problems).toEqual([expect.stringContaining('já tem tudo')]);
  });

  it('branch protegida: o que foi montado passa a ir por pull request', async () => {
    const { repo } = t;
    const hook = `${bare}/hooks/update`;
    writeFileSync(hook, '#!/bin/sh\n[ "$1" = refs/heads/main ] && { echo "GH006: Protected branch update failed" >&2; exit 1; }\nexit 0\n');
    chmodSync(hook, 0o755);
    const { result } = await t.start(null, { remote: 'origin' });
    expect(result).toMatchObject({ ok: false, message: expect.stringContaining('protegida') });
    expect(await t.run()).toMatchObject({ protectedBranch: true });
    expect(await t.service.toPull(repo.dir, PULL)).toEqual({ ok: true });
    const run = await t.run();
    expect(run).toMatchObject({ branch: 'release/1.4.1', pull: { id: 7, from: 'main' }, protectedBranch: false });
    // A tag era do commit de antes do merge.
    expect(repo.git('tag', '-l', 'v1.4.1').trim()).toBe('');
    rmSync(hook);
    const merged = squash();
    expect(await t.service.resume(repo.dir, true, null)).toEqual({ ok: true });
    expect(repo.gitIn(bare, 'rev-parse', 'v1.4.1^{commit}').trim()).toBe(merged);
  });

  it('parcial recusada: usa a branch que já existe e mantém a ordem das etapas', async () => {
    writeFileSync(`${bare}/hooks/update`, '#!/bin/sh\n[ "$1" = refs/tags/v1.4.1 ] && { echo "GH013: Repository rule violations found" >&2; exit 1; }\nexit 0\n');
    chmodSync(`${bare}/hooks/update`, 0o755);
    await t.start(['fix: frete'], { remote: 'origin' });
    expect(await t.publish()).toMatchObject({ ok: false });
    expect(await t.service.toPull(t.repo.dir, PULL)).toEqual({ ok: true });
    expect(await t.states()).toEqual(['branch:done', 'copy:done', 'version:done', 'send:done', 'pull:done', 'wait:waiting', 'tag:pending', 'push:pending']);
  });
});
