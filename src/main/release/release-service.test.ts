import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { newDraft } from '@shared/release/selection';
import type { TestRepo } from '../git/test-repo';
import { ReleaseBench, subjects } from './test-release';

vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

let t: ReleaseBench;
let repo: TestRepo;
beforeEach(async () => {
  t = await ReleaseBench.create();
  repo = t.repo;
});
afterEach(() => repo.dispose());

describe('commits ainda não lançados', () => {
  it('sem commits, com operação em andamento e sem tag nenhuma', async () => {
    repo.git('tag', '-d', 'v1.4.0');
    const v = await t.view();
    expect(v.last).toBeNull();
    expect(subjects(v.commits)).toEqual(['inicial', 'total']);
    expect(subjects((await t.view(repo.dir, v.commits[0]!.hash)).commits)).toEqual(['total']);
    repo.git('checkout', '-q', '--orphan', 'vazia');
    expect(await t.service.view(repo.dir, null)).toMatchObject({ ok: false, message: expect.stringContaining('ainda não tem commits') });
  });

  it('merge vira um item com os commits dele, e os arquivos incluem espaço e acento', async () => {
    repo.git('switch', '-q', '-c', 'pix');
    repo.commit('feat: pix', 'é um.txt', 'x');
    repo.commit('fix: troco', 'b.txt', 'x');
    repo.git('switch', '-q', 'main');
    repo.commit('docs', 'c.txt', 'x');
    repo.git('merge', '-q', '--no-ff', '-m', 'Merge pix', 'pix');
    const v = await t.view();
    expect(subjects(v.commits)).toEqual(['docs', 'Merge pix']);
    expect(subjects(v.commits[1]!.children!)).toEqual(['feat: pix', 'fix: troco']);
    expect(v.commits[1]!.files.sort()).toEqual(['b.txt', 'é um.txt']);
  });
});

describe('release completa', () => {
  it('commit da versão só com o arquivo dela, tag e envio juntos', async () => {
    const bare = t.addRemote();
    repo.commit('fix: frete', 'frete.txt', 'x');
    repo.write('total.txt', 'mexendo\n');
    repo.git('add', 'total.txt');
    const { check, result } = await t.start(null, { remote: 'origin' });
    expect(check.partial).toBe(false);
    expect(check.warnings.join()).toContain('1 arquivo com alterações locais');
    expect(result).toEqual({ ok: true });
    expect(repo.git('show', '--name-only', '--format=%s', 'HEAD')).toBe('Versão 1.4.1\n\npackage.json');
    expect(repo.git('status', '--porcelain')).toBe('M  total.txt');
    expect(repo.gitIn(bare, 'rev-parse', 'main', 'v1.4.1^{commit}').split('\n')).toEqual([repo.hash(), repo.hash()]);
    expect(await t.service.cancel(repo.dir, null, null)).toMatchObject({ ok: false, message: expect.stringContaining('já foi enviada') });
  });

  it('envio recusado: nada chega, e depois do pull continua sem refazer a tag', async () => {
    const bare = t.addRemote();
    const other = join(repo.base, 'outro');
    repo.gitIn(repo.base, 'clone', '-q', bare, other);
    writeFileSync(join(other, 'dela.txt'), 'x');
    repo.gitIn(other, 'add', '-A');
    repo.gitIn(other, 'commit', '-q', '-m', 'dela');
    repo.gitIn(other, 'push', '-q');
    repo.commit('fix: frete', 'frete.txt', 'x');
    const { result } = await t.start(null, { remote: 'origin' });
    expect(result).toMatchObject({ ok: false, changed: false, message: expect.stringContaining('Faça Pull') });
    expect(await t.states()).toEqual(['version:done', 'tag:done', 'push:failed']);
    expect(repo.gitIn(bare, 'tag')).toBe('v1.4.0');
    const tag = repo.git('rev-parse', 'v1.4.1');
    repo.git('pull', '-q', '--no-rebase', '--no-edit');
    t.reopen();
    expect(await t.service.resume(repo.dir, true, null)).toEqual({ ok: true });
    expect(repo.git('rev-parse', 'v1.4.1')).toBe(tag);
    expect(repo.gitIn(bare, 'rev-parse', 'v1.4.1', 'main').split('\n')).toEqual([tag, repo.hash()]);
  });

  it('servidor sem envio conjunto: a branch vai antes da tag, e a tag não vai se ela for recusada', async () => {
    const bare = t.addRemote();
    repo.gitIn(bare, 'config', 'receive.advertiseAtomic', 'false');
    const hook = join(bare, 'hooks', 'update');
    writeFileSync(hook, '#!/bin/sh\n[ "$1" = refs/heads/main ] && { echo "TF402455: Pushes to this branch are not permitted" >&2; exit 1; }\nexit 0\n', { mode: 0o755 });
    repo.commit('fix: frete', 'frete.txt', 'x');
    expect((await t.start(null, { remote: 'origin' })).result).toMatchObject({ ok: false, message: expect.stringContaining('protegida') });
    expect(repo.gitIn(bare, 'tag')).toBe('v1.4.0');
    writeFileSync(hook, '#!/bin/sh\nexit 0\n', { mode: 0o755 });
    expect(await t.service.resume(repo.dir, true, null)).toEqual({ ok: true });
    expect(repo.gitIn(bare, 'rev-parse', 'main', 'v1.4.1^{commit}').split('\n')).toEqual([repo.hash(), repo.hash()]);
  });

  it('commit novo durante a conferência: nada é executado', async () => {
    repo.commit('fix: frete', 'frete.txt', 'x');
    const v = await t.view();
    const wanted = t.request(v, null);
    const { seen } = await t.service.check(repo.dir, wanted);
    repo.commit('fix: depois', 'depois.txt', 'x');
    expect(await t.service.start(repo.dir, wanted, newDraft(v), seen)).toMatchObject({ ok: false, changed: true });
    expect(repo.git('tag')).toBe('v1.4.0');
    expect((await t.view()).run).toBeNull();
  });

  it('gancho que recusa o commit da versão: o arquivo volta ao que era', async () => {
    repo.commit('fix: frete', 'frete.txt', 'x');
    writeFileSync(join(repo.dir, '.git', 'hooks', 'pre-commit'), '#!/bin/sh\necho "lint falhou" >&2\nexit 1\n', { mode: 0o755 });
    expect((await t.start(null)).result).toMatchObject({ ok: false, message: expect.stringContaining('lint falhou') });
    expect(repo.git('status', '--porcelain')).toBe('');
    expect(repo.text('package.json')).toContain('1.4.0');
  });

  it('tag no remoto, arquivo da versão alterado e só preparar', async () => {
    const bare = t.addRemote();
    repo.commit('fix: frete', 'frete.txt', 'x');
    repo.gitIn(bare, 'tag', 'v1.4.1');
    const v = await t.view();
    expect((await t.service.check(repo.dir, t.request(v, null, { remote: 'origin' }))).problems.join()).toContain('já existe em origin');
    repo.write('package.json', repo.text('package.json').replace('loja', 'loja2'));
    expect((await t.service.check(repo.dir, t.request(v, null))).problems.join()).toContain('package.json');
    repo.git('checkout', 'package.json');
    await t.start(null, { target: 'prepare', version: '1.5.0', remote: 'origin' });
    expect((await t.run()).finished).toBe(true);
    expect(repo.git('tag')).toBe('v1.4.0');
    expect(repo.gitIn(bare, 'rev-parse', 'main')).not.toBe(repo.hash());
    expect(await t.service.saveNotes(repo.dir, '1.5.0', '# oi')).toBe(true);
    expect(readFileSync(join(repo.base, 'notas.md'), 'utf8')).toBe('# oi\n');
  });
});

describe('montagem salva', () => {
  it('volta depois de reabrir; arquivo inválido nunca é substituído', async () => {
    const v = await t.view();
    await t.service.saveDraft(repo.dir, { ...newDraft(v), intro: 'Olá' });
    t.reopen();
    expect((await t.view()).draft!.intro).toBe('Olá');
    const file = join(repo.base, 'dados', 'releases.json');
    writeFileSync(file, '{ quebrado');
    t.reopen();
    expect((await t.view()).draft).toBeNull();
    await expect(t.service.saveDraft(repo.dir, newDraft(v))).rejects.toThrow('não será substituído');
    expect(readFileSync(file, 'utf8')).toBe('{ quebrado');
  });
});
