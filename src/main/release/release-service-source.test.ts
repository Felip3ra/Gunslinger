import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { TestRepo } from '../git/test-repo';
import { ReleaseBench, subjects } from './test-release';

vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

const develop = { kind: 'branch', name: 'develop' } as const;
let t: ReleaseBench;
let repo: TestRepo;
/** `main` com um commit próprio e `develop` com dois que faltam nela. */
beforeEach(async () => {
  t = await ReleaseBench.create();
  repo = t.repo;
  repo.git('switch', '-q', '-c', 'develop');
  repo.commit('feat: pix', 'pix.txt', 'pix\n');
  repo.commit('fix: frete', 'frete.txt', 'ok\n');
  repo.git('switch', '-q', 'main');
  repo.commit('fix: na main', 'main.txt', 'x\n');
});
afterEach(() => repo.dispose());

const from = (source: typeof develop | { kind: 'remote'; name: string } | null = develop) => t.view(repo.dir, null, source);
const cancel = async () => t.service.cancel(repo.dir, null, (await t.run()).merge);

describe('commits de outra branch', () => {
  it('só entram quando pedidos; sem pedir, a develop é sugerida', async () => {
    const alone = await from(null);
    expect(subjects(alone.commits)).toEqual(['fix: na main']);
    expect(alone.hint).toEqual({ ...develop, commits: 2 });
    const v = await from();
    expect(v.commits.map((c) => [c.subject, !!c.incoming])).toEqual([['fix: na main', false], ['feat: pix', true], ['fix: frete', true]]);
    expect(v.hint).toBeNull();
    expect((await from({ kind: 'remote', name: 'origin/nada' })).source).toBeNull();
  });

  it('não repete o que já foi copiado para a main, ajustado ou não, nem o que veio da main', async () => {
    const [frete, pix] = [repo.hash('develop'), repo.hash('develop~1')];
    repo.git('cherry-pick', frete);
    repo.git('cherry-pick', '-x', '--no-commit', pix);
    repo.write('pix.txt', 'pix ajustado\n');
    repo.git('commit', '-qam', `feat: pix ajustado\n\n(cherry picked from commit ${pix})`);
    repo.git('switch', '-q', 'develop');
    repo.git('merge', '-q', '--no-edit', 'main~2');
    repo.commit('feat: novo', 'novo.txt', 'x\n');
    repo.git('switch', '-q', 'main');
    expect(subjects((await from()).commits)).toEqual(['fix: na main', 'fix: frete', 'feat: pix ajustado', 'feat: novo']);
  });

  it('não repete o que uma release parcial já levou', async () => {
    await t.start(['fix: frete'], {}, develop);
    expect(await t.states()).toEqual(['branch:done', 'copy:done', 'version:done', 'tag:pending']);
    await t.publish();
    await t.service.finish(repo.dir, true);
    expect(subjects((await from()).commits)).toEqual(['fix: na main', 'feat: pix']);
  });

  it('sem nenhuma versão, o ponto de partida vale para as duas', async () => {
    const start = repo.hash('v1.4.0');
    repo.git('tag', '-d', 'v1.4.0');
    expect(subjects((await from()).commits)).toEqual(['inicial', 'total', 'fix: na main', 'feat: pix', 'fix: frete']);
    expect(subjects((await t.view(repo.dir, start, develop)).commits)).toEqual(['fix: na main', 'feat: pix', 'fix: frete']);
  });
});

describe('release completa com merge', () => {
  it('junta, grava a versão, marca e envia; alterações locais ficam, e nada volta à lista', async () => {
    const bare = t.addRemote();
    const before = [repo.hash(), repo.hash('develop')];
    repo.write('total.txt', 'mexendo\n');
    const { check, result } = await t.start(null, { remote: 'origin' }, develop);
    expect(check.steps.map((s) => s.kind)).toEqual(['merge', 'version', 'tag', 'push']);
    expect(check.steps[0]!.command).toContain(`git merge --no-ff -m "Merge branch 'develop'" ${before[1]!.slice(0, 8)}`);
    expect(result).toEqual({ ok: true });
    expect(repo.git('rev-list', '--parents', '-n', '1', 'HEAD~1').split(' ').slice(1)).toEqual(before);
    expect(repo.hash('v1.4.1^{commit}')).toBe(repo.hash());
    expect(repo.gitIn(bare, 'rev-parse', 'main')).toBe(repo.hash());
    expect(repo.git('status', '--porcelain')).toBe('M total.txt');
    expect(repo.hash('develop')).toBe(before[1]);
    expect((await t.run()).merge!.undo).toBe('kept');
    await t.service.finish(repo.dir, false);
    expect((await from()).commits).toEqual([]);
  });

  it('versão que só a develop já tem: sem commit da versão, e com o número certo', async () => {
    repo.git('switch', '-q', 'develop');
    repo.commit('sobe versão', 'package.json', repo.text('package.json').replace('1.4.0', '1.5.0'));
    repo.git('switch', '-q', 'main');
    expect((await t.start(null, { version: '1.5.0' }, develop)).result).toEqual({ ok: true });
    expect(repo.text('package.json')).toContain('1.5.0');
    expect(repo.git('log', '-1', '--format=%s', 'v1.5.0')).toBe("Merge branch 'develop'");
  });

  it('alterações locais no caminho, arquivos preparados e commit novo na develop impedem', async () => {
    const v = await from();
    const wanted = t.request(v, null);
    repo.write('pix.txt', 'meu\n');
    expect((await t.service.check(repo.dir, wanted)).problems.join()).toContain('pix.txt: há alterações locais');
    repo.git('clean', '-fq');
    repo.write('total.txt', 'meu\n');
    repo.git('add', 'total.txt');
    expect((await t.service.check(repo.dir, wanted)).problems.join()).toContain('arquivos preparados');
    repo.git('reset', '-q', '--hard');
    const { seen } = await t.service.check(repo.dir, wanted);
    repo.git('branch', '-f', 'develop', 'develop~1');
    expect(await t.service.start(repo.dir, wanted, { ...(await t.view()).draft!, ...wanted } as never, seen)).toMatchObject({ ok: false, changed: true });
    repo.git('branch', '-D', 'develop');
    expect((await t.service.check(repo.dir, wanted)).problems.join()).toContain('develop não existe mais');
  });

  it('cancelar volta a main para antes do merge e mantém as alterações locais', async () => {
    const head = repo.hash();
    repo.write('total.txt', 'mexendo\n');
    await t.start(null, {}, develop);
    expect((await t.run()).merge).toEqual({ head: repo.hash(), undo: 'reset' });
    expect(await cancel()).toEqual({ ok: true });
    expect([repo.hash(), repo.git('status', '--porcelain'), repo.git('tag')]).toEqual([head, 'M total.txt', 'v1.4.0']);
    expect((await t.view()).draft!.source).toEqual(develop);
  });

  it('cancelar não desfaz o que outros commits usam, nem o que mudou depois da pergunta', async () => {
    await t.start(null, {}, develop);
    const { merge } = await t.run();
    const later = repo.commit('fix: depois', 'depois.txt', 'x\n');
    expect(await t.service.cancel(repo.dir, null, merge)).toMatchObject({ ok: false, changed: true });
    expect((await t.run()).merge!.undo).toBe('kept');
    expect(await cancel()).toEqual({ ok: true });
    expect(repo.hash()).toBe(later);
  });
});

describe('conflito no merge', () => {
  beforeEach(() => {
    repo.git('switch', '-q', 'develop');
    repo.commit('feat: dois', 'total.txt', '1\ndois\n3\n4\n5\n');
    repo.git('switch', '-q', 'main');
    repo.commit('fix: dois', 'total.txt', '1\n2!\n3\n4\n5\n');
  });
  const solve = (): void => {
    writeFileSync(join(repo.dir, 'total.txt'), '1\ndois!\n3\n4\n5\n');
    repo.git('add', '-A');
  };

  it('para, e continua depois de resolvido, também ao reabrir o app', async () => {
    expect((await t.start(null, {}, develop)).result).toEqual({ ok: true });
    expect(await t.run()).toMatchObject({ conflict: { subject: 'Juntar develop em main', files: ['total.txt'] }, merge: { undo: 'abort' } });
    t.reopen();
    await t.service.resume(repo.dir, true, null);
    expect(await t.states()).toEqual(['merge:conflict', 'version:pending', 'tag:pending']);
    solve();
    expect(await t.service.resume(repo.dir, true, null)).toEqual({ ok: true });
    expect((await t.run()).finished).toBe(true);
    expect(repo.git('log', '-1', '--format=%B', 'HEAD~1')).toBe("Merge branch 'develop'");
  });

  it('concluído no painel Git, segue; cancelado lá, o merge é feito de novo', async () => {
    await t.start(null, {}, develop);
    repo.git('merge', '--abort');
    await t.service.resume(repo.dir, true, null);
    expect((await t.run()).conflict!.files).toEqual(['total.txt']);
    solve();
    repo.git('commit', '-q', '--no-edit');
    expect((await t.run()).merge!.undo).toBe('reset');
    expect(await t.service.resume(repo.dir, true, null)).toEqual({ ok: true });
    expect(repo.hash('v1.4.1^{commit}')).toBe(repo.hash());
  });

  it('cancelar no meio deixa a main e as alterações locais como estavam', async () => {
    const head = repo.hash();
    repo.write('main.txt', 'mexendo\n');
    await t.start(null, {}, develop);
    expect(await cancel()).toEqual({ ok: true });
    expect([repo.hash(), repo.git('status', '--porcelain')]).toEqual([head, 'M main.txt']);
    expect((await t.view()).run).toBeNull();
  });
});
