import { existsSync, readFileSync, writeFileSync } from 'node:fs';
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

describe('release parcial', () => {
  it('leva só o marcado, sem tocar na branch, nos arquivos e no que está preparado; depois ele não volta à lista', async () => {
    repo.commit('feat: pix', 'pix.txt', 'pix\n');
    repo.commit('fix: frete', 'frete.txt', 'ok\n');
    const head = repo.hash();
    repo.write('total.txt', 'mexendo\n');
    repo.write('novo.txt', 'novo\n');
    repo.git('add', 'novo.txt');
    const before = repo.git('status', '--porcelain');

    const { check, result } = await t.start(['fix: frete']);
    expect(check.partial).toBe(true);
    expect(result).toEqual({ ok: true });
    // Montada, e parada antes da tag para testar.
    expect(await t.states()).toEqual(['branch:done', 'copy:done', 'version:done', 'tag:pending']);
    expect(await t.run()).toMatchObject({ assembled: true, finished: false, folder: { dirty: 0, extra: 0 } });
    expect(existsSync(join(t.folder, 'frete.txt'))).toBe(true);
    expect(existsSync(join(t.folder, 'pix.txt'))).toBe(false);
    expect(readFileSync(join(t.folder, 'package.json'), 'utf8')).toBe('{\r\n  "name": "loja",\r\n  "version": "1.4.1"\r\n}\r\n');
    expect([repo.hash(), repo.git('branch', '--show-current'), repo.git('status', '--porcelain')]).toEqual([head, 'main', before]);

    expect(await t.publish()).toEqual({ ok: true });
    expect((await t.run()).finished).toBe(true);
    expect(repo.hash('v1.4.1^{commit}')).toBe(repo.hash('release/1.4.1'));
    expect(repo.git('tag', '-l', '--format=%(contents)', 'v1.4.1')).toBe('v1.4.1\n\n### Correções\n\n- Frete');
    expect(await t.service.finish(repo.dir, true)).toEqual({ ok: true });
    expect(existsSync(t.folder)).toBe(false);
    const next = await t.view();
    expect(next.last!.tag).toBe('v1.4.1');
    expect(subjects(next.commits)).toEqual(['feat: pix']);
  });

  it('conflito: para, continua depois de resolvido e reconhece a cópia ajustada como lançada', async () => {
    repo.commit('feat: dois', 'total.txt', '1\ndois\n3\n4\n5\n');
    repo.commit('fix: dois', 'total.txt', '1\ndois!\n3\n4\n5\n');
    repo.commit('fix: outro', 'outro.txt', 'x\n');
    expect((await t.start(['fix: dois', 'fix: outro'])).result).toEqual({ ok: true });
    expect(await t.run()).toMatchObject({ conflict: { files: ['total.txt'] }, assembled: false });
    // Ainda sem resolver: continua parado no mesmo lugar, também depois de reabrir o app.
    t.reopen();
    expect(await t.service.resume(repo.dir, false, null)).toEqual({ ok: true });
    expect(await t.states()).toEqual(['branch:done', 'copy:conflict', 'copy:pending', 'version:pending', 'tag:pending']);
    writeFileSync(join(t.folder, 'total.txt'), '1\n2!\n3\n4\n5\n');
    repo.gitIn(t.folder, 'add', '-A');
    // Pedida de dentro da pasta da release, é a mesma.
    expect((await t.view(t.folder)).root).toBe(repo.dir);
    expect(await t.service.resume(t.folder, false, null)).toEqual({ ok: true });
    expect((await t.run()).adjusted).toEqual(['Copiar “fix: dois”']);
    await t.publish();
    await t.service.finish(repo.dir, false);
    expect(subjects((await t.view()).commits)).toEqual(['feat: dois']);
  });

  it('conflito resolvido sem mudar nada e commit pulado no painel', async () => {
    repo.commit('feat: dois', 'total.txt', '1\ndois\n3\n4\n5\n');
    repo.commit('fix: dois', 'total.txt', '1\ndois!\n3\n4\n5\n');
    repo.commit('fix: tres', 'total.txt', '1\ndois?\n3\n4\n5\n');
    await t.start(['fix: dois', 'fix: tres']);
    repo.gitIn(t.folder, 'checkout', '--ours', 'total.txt');
    repo.gitIn(t.folder, 'add', '-A');
    await t.service.resume(repo.dir, false, null);
    expect(await t.states()).toEqual(['branch:done', 'copy:done', 'copy:conflict', 'version:pending', 'tag:pending']);
    repo.gitIn(t.folder, 'cherry-pick', '--skip');
    await t.service.resume(repo.dir, false, null);
    expect(await t.states()).toEqual(['branch:done', 'copy:done', 'copy:skipped', 'version:done', 'tag:pending']);
  });

  it('cancelar no conflito remove a pasta e a branch; recusa se a pasta mudou depois da pergunta', async () => {
    repo.commit('feat: dois', 'total.txt', '1\ndois\n3\n4\n5\n');
    repo.commit('fix: dois', 'total.txt', '1\ndois!\n3\n4\n5\n');
    await t.start(['fix: dois']);
    const seen = (await t.run()).folder!;
    writeFileSync(join(t.folder, 'nota.txt'), 'trabalho');
    expect(await t.service.cancel(repo.dir, seen, null)).toMatchObject({ ok: false, changed: true });
    expect(existsSync(join(t.folder, 'nota.txt'))).toBe(true);
    expect(await t.service.cancel(repo.dir, (await t.run()).folder, null)).toEqual({ ok: true });
    expect(existsSync(t.folder)).toBe(false);
    expect(repo.git('branch', '--format=%(refname:short)')).toBe('main');
    const v = await t.view();
    expect(v.run).toBeNull();
    expect(v.draft).not.toBeNull();
  });

  it('merge inteiro, commit feito na pasta durante o teste, e tag cancelada', async () => {
    repo.git('switch', '-q', '-c', 'pix');
    repo.commit('feat: pix', 'pix.txt', 'x');
    repo.commit('fix: troco', 'troco.txt', 'x');
    repo.git('switch', '-q', 'main');
    repo.commit('docs', 'c.txt', 'x');
    repo.git('merge', '-q', '--no-ff', '-m', 'Merge pix', 'pix');
    await t.start(['Merge pix']);
    expect(existsSync(join(t.folder, 'pix.txt')) && existsSync(join(t.folder, 'troco.txt'))).toBe(true);
    const old = (await t.run()).folder!.head;
    writeFileSync(join(t.folder, 'ajuste.txt'), 'x');
    repo.gitIn(t.folder, 'add', '-A');
    repo.gitIn(t.folder, 'commit', '-q', '-m', 'ajuste');
    expect((await t.run()).folder).toMatchObject({ extra: 1 });
    expect(await t.service.resume(repo.dir, true, old)).toMatchObject({ ok: false, changed: true });
    expect(await t.publish()).toEqual({ ok: true });
    expect(await t.service.cancel(repo.dir, (await t.run()).folder, null)).toEqual({ ok: true });
    expect(repo.git('tag')).toBe('v1.4.0');
  });

  it('sem versão anterior: nasce no primeiro commit', async () => {
    repo.git('tag', '-d', 'v1.4.0');
    repo.commit('fix: frete', 'frete.txt', 'x');
    await t.start(['inicial', 'fix: frete'], { target: 'prepare' });
    expect(existsSync(join(t.folder, 'frete.txt'))).toBe(true);
    expect(existsSync(join(t.folder, 'total.txt'))).toBe(false);
    expect((await t.run()).finished).toBe(true);
    expect(repo.git('tag')).toBe('');
  });

  it('não substitui branch nem pasta que já existem', async () => {
    repo.commit('feat: a', 'a.txt', 'x');
    repo.commit('fix: b', 'b.txt', 'x');
    repo.git('branch', 'release/1.4.1');
    const v = await t.view();
    expect((await t.service.check(repo.dir, t.request(v, ['fix: b']))).problems.join()).toContain('release/1.4.1 já existe');
    const other = t.request(v, ['fix: b'], { version: '1.4.2' });
    repo.gitIn(repo.base, 'init', '-q', 'loja-release-1.4.2');
    const check = await t.service.check(repo.dir, other);
    expect(check.problems.join()).toContain('não está vazia');
    expect(await t.service.start(repo.dir, other, newDraft(v), check.seen)).toMatchObject({ ok: false, changed: true });
    expect(repo.git('branch', '--format=%(refname:short)').split('\n').sort()).toEqual(['main', 'release/1.4.1']);
  });
});
