import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { TestRepo } from '../git/test-repo';
import { ReleaseBench, subjects } from './test-release';

vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

const develop = { kind: 'branch', name: 'develop' } as const;
let t: ReleaseBench;
let repo: TestRepo;
/** `develop` aberta, com alteração local; `main` tem um commit próprio. */
beforeEach(async () => {
  t = await ReleaseBench.create();
  repo = t.repo;
  repo.commit('fix: na main', 'main.txt', 'x\n');
  repo.git('switch', '-q', '-c', 'develop', 'v1.4.0');
  repo.commit('feat: pix', 'pix.txt', 'pix\n');
  repo.write('total.txt', 'mexendo\n');
});
afterEach(() => repo.dispose());

const cancel = async () => {
  const run = await t.run();
  return t.service.cancel(repo.dir, run.folder && { head: run.folder.head, dirty: run.folder.dirty }, run.merge);
};
/** A branch aberta e a alteração local não mudaram. */
const untouched = (): void => {
  expect(repo.git('branch', '--show-current').trim()).toBe('develop');
  expect(repo.git('status', '--porcelain').trim()).toBe('M total.txt');
};

describe('branch escolhida para a release', () => {
  it('sem escolher, vale a aberta; escolhida, a lista e a sugestão são as dela', async () => {
    const open = await t.view(repo.dir, null, null, null);
    expect([open.branch, open.current, open.branches]).toEqual(['develop', 'develop', ['develop', 'main']]);
    expect(subjects(open.commits)).toEqual(['feat: pix']);
    const v = await t.view(repo.dir, null, null, 'main');
    expect([v.branch, v.current, v.head]).toEqual(['main', 'develop', repo.hash('main')]);
    expect(subjects(v.commits)).toEqual(['fix: na main']);
    expect(v.files).toEqual([{ path: 'package.json', version: '1.4.0' }]);
    expect(v.hint).toEqual({ ...develop, commits: 1 });
    expect((await t.view(repo.dir, null, null, 'sumiu')).branch).toBe('develop');
  });

  it('lança a main com a develop sem sair dela; concluir remove a pasta', async () => {
    const { check } = await t.start(null, {}, develop, 'main');
    expect(check.path).toBe(t.folder);
    expect(await t.states()).toEqual(['branch:done', 'merge:done', 'version:done', 'tag:done']);
    untouched();
    expect(repo.hash('v1.4.1^{commit}')).toBe(repo.hash('main'));
    expect(repo.git('show', 'main:package.json')).toContain('1.4.1');
    expect(repo.git('show', 'main:pix.txt')).toContain('pix');
    expect((await t.run()).folder).toMatchObject({ dirty: 0, extra: 0 });
    expect(await t.service.finish(repo.dir, true)).toEqual({ ok: true });
    expect(existsSync(t.folder)).toBe(false);
    untouched();
  });

  it('cancelar desfaz o merge e a versão na main, e remove a pasta sem apagar a branch', async () => {
    const before = repo.hash('main');
    await t.start(null, {}, develop, 'main');
    expect((await t.run()).merge?.undo).toBe('reset');
    expect(await cancel()).toEqual({ ok: true });
    expect(repo.hash('main')).toBe(before);
    expect(repo.git('tag').trim()).toBe('v1.4.0');
    expect(existsSync(t.folder)).toBe(false);
    untouched();
    // A montagem volta com a branch escolhida.
    expect((await t.view()).branch).toBe('main');
  });

  it('conflito para na pasta separada; resolver continua e cancelar volta a main', async () => {
    repo.commit('feat: outro main.txt', 'main.txt', 'y\n');
    repo.write('total.txt', 'mexendo\n');
    const before = repo.hash('main');
    await t.start(null, {}, develop, 'main');
    expect((await t.run()).conflict?.files).toEqual(['main.txt']);
    expect(await cancel()).toEqual({ ok: true });
    expect(repo.hash('main')).toBe(before);
    expect(existsSync(t.folder)).toBe(false);
    await t.start(null, {}, develop, 'main');
    repo.gitIn(t.folder, 'checkout', '--theirs', 'main.txt');
    repo.gitIn(t.folder, 'add', 'main.txt');
    t.reopen();
    expect(await t.service.resume(repo.dir, false, null)).toEqual({ ok: true });
    expect(await t.states()).toEqual(['branch:done', 'merge:done', 'version:done', 'tag:done']);
  });

  it('a página no GitHub só depois de enviar a tag', async () => {
    const page = { title: 'Loja 1.4.1', draft: true, prerelease: false };
    await t.start(null, {}, develop, 'main');
    expect((await t.service.publish(repo.dir, page)).ok).toBe(false);
    expect(t.pulls.published).toEqual([]);
  });

  it('a página no GitHub leva a tag enviada e as notas', async () => {
    const page = { title: 'Loja 1.4.1', draft: true, prerelease: false };
    t.addRemote();
    await t.start(null, { remote: 'origin' }, develop, 'main');
    expect((await t.service.publish(repo.dir, page)).ok).toBe(true);
    expect(t.pulls.published).toEqual([{ ...page, tag: 'v1.4.1', body: (await t.run()).notes }]);
  });

  it('só a tag não precisa de pasta', async () => {
    const { check } = await t.start(null, { files: [] }, null, 'main');
    expect(check.path).toBe(repo.dir);
    expect(await t.states()).toEqual(['tag:done']);
    expect(repo.hash('v1.4.1^{commit}')).toBe(repo.hash('main'));
    untouched();
  });

  it('parcial parte da última versão com os commits da escolhida', async () => {
    const main = repo.hash('main');
    await t.start(['feat: pix'], {}, develop, 'main');
    expect(await t.states()).toEqual(['branch:done', 'copy:done', 'version:done', 'tag:pending']);
    expect(repo.hash('main')).toBe(main);
    untouched();
  });

  it('envia a escolhida com a tag', async () => {
    const bare = t.addRemote();
    const { result } = await t.start(null, { remote: 'origin' }, develop, 'main');
    expect(result).toEqual({ ok: true });
    expect(repo.gitIn(bare, 'rev-parse', 'main').trim()).toBe(repo.hash('main'));
    expect(repo.gitIn(bare, 'rev-parse', 'v1.4.1^{commit}').trim()).toBe(repo.hash('main'));
  });

  it('não começa se ela está aberta em outra pasta, sumiu ou a aberta mudou depois da conferência', async () => {
    const v = await t.view(repo.dir, null, null, 'main');
    const wanted = t.request(v, null);
    const { seen } = await t.service.check(repo.dir, wanted);
    expect((await t.service.check(repo.dir, { ...wanted, branch: 'sumiu' })).problems).toContain('A branch sumiu não existe mais.');
    repo.git('checkout', '-q', '--', 'total.txt');
    repo.git('switch', '-q', 'main');
    const draft = { branch: 'main', start: null, source: null, opened: [], selected: [], left: [], version: null, files: null, intro: '', notes: [], target: 'tag' as const, remote: null, pull: { base: null, title: null, body: null } };
    expect(await t.service.start(repo.dir, wanted, draft, seen)).toMatchObject({ ok: false, changed: true });
    repo.git('switch', '-q', 'develop');
    const other = join(repo.base, 'outra');
    repo.git('worktree', 'add', '-q', other, 'main');
    expect((await t.service.check(repo.dir, wanted)).problems.join()).toContain('main está aberta em');
  });
});
