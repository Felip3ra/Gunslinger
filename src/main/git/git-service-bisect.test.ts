import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TestRepo } from './test-repo';

vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

let r: TestRepo;
beforeEach(async () => {
  r = await TestRepo.create();
});
afterEach(() => r.dispose());

describe('bisect', () => {
  const history = (n: number): string[] => Array.from({ length: n }, (_, i) => r.commit(`c${i}`, 'v.txt', `${i}\n`));

  it('encontra o commit, destaca o culpado e volta à branch', async () => {
    const all = history(10);
    expect((await r.snap()).bisect).toBeNull();
    r.write('v.txt', 'local\n');
    expect(await r.run({ type: 'bisectStart', bad: all[9]!, good: all[0]! })).toMatchObject({ failure: 'dirty' });
    r.git('restore', '.');
    expect(await r.run({ type: 'bisectStart', bad: all[9]!, good: all[9]! })).toMatchObject({ failure: 'invalid' });
    expect(await r.run({ type: 'bisectStart', bad: all[9]!, good: all[0]! })).toMatchObject({ ok: true });
    let snap = await r.snap();
    expect(snap.bisect).toMatchObject({ start: 'main', bad: all[9], good: [all[0]], count: 9, culprit: null });
    expect((await r.service.snapshot(r.panelId, 'head', 50)).commits[0]!.hash).toBe(all[9]);
    expect(await r.run({ type: 'reset', mode: 'hard', branch: 'main', head: all[9]!, hash: all[0]! })).toMatchObject({ failure: 'invalid' });
    for (let i = 0; i < 5 && !snap.bisect!.culprit; i++) {
      const at = Number(r.text('v.txt'));
      const before = snap.bisect!.count;
      expect(await r.run({ type: 'bisectMark', as: at >= 6 ? 'bad' : 'good', hash: snap.status.head! })).toMatchObject({ ok: true });
      snap = await r.snap();
      expect(snap.bisect!.count).toBeLessThan(before);
    }
    expect(snap.bisect).toMatchObject({ culprit: all[6], count: 1, remaining: [all[6]] });
    expect(await r.run({ type: 'bisectReset' })).toMatchObject({ ok: true });
    snap = await r.snap();
    expect(snap).toMatchObject({ bisect: null, status: { branch: 'main', head: all[9] } });
    expect(await r.run({ type: 'bisectReset' })).toMatchObject({ failure: 'stale' });
  });

  it('commits pulados, até não dar para saber', async () => {
    const all = history(4);
    await r.run({ type: 'bisectStart', bad: all[3]!, good: all[0]! });
    for (let i = 0; i < 2; i++) expect(await r.run({ type: 'bisectMark', as: 'skip', hash: r.hash() })).toMatchObject({ ok: true });
    expect((await r.snap()).bisect).toMatchObject({ culprit: null, unclear: true });
  });

  it('termos próprios, iniciados no terminal', async () => {
    const all = history(5);
    r.git('bisect', 'start', '--term-old', 'rapido', '--term-new', 'lento');
    expect((await r.snap()).bisect).toMatchObject({ bad: null, good: [], count: 0 });
    expect(await r.run({ type: 'bisectMark', as: 'bad', hash: all[4]! })).toMatchObject({ ok: true, command: expect.stringContaining('bisect lento') });
    expect(await r.run({ type: 'bisectMark', as: 'good', hash: all[0]! })).toMatchObject({ ok: true });
    expect((await r.snap()).bisect).toMatchObject({ bad: all[4], good: [all[0]], count: 4 });
    await r.run({ type: 'bisectMark', as: 'good', hash: all[3]! });
    expect((await r.snap()).bisect).toMatchObject({ culprit: all[4], count: 1 });
  });
});

describe('limpeza', () => {
  it('lista novos e ignorados com tamanho; só o escolhido vai para a Lixeira', async () => {
    r.commit('um', '.gitignore', '.env\nbuild/\n');
    r.write('.env', 'SEGREDO=1');
    r.write('[novo] é.txt', '12345');
    mkdirSync(join(r.dir, 'build', 'x'), { recursive: true });
    writeFileSync(join(r.dir, 'build', 'x', 'a.o'), '1234567');
    r.gitIn(r.dir, 'init', '-q', 'outro');
    r.gitIn(r.dir, 'init', '-q', 'build/dentro');
    const list = await r.service.cleanList(r.panelId, false);
    expect(list).toMatchObject({ permanent: false, truncated: false, items: [{ path: '[novo] é.txt', ignored: false, bytes: 5 }] });
    const { items } = await r.service.cleanList(r.panelId, true);
    expect(items.map((i) => [i.path, i.ignored, i.repo])).toEqual([['[novo] é.txt', false, false], ['.env', true, false], ['build/', true, true]]);
    expect(items[2]!.bytes).toBeGreaterThanOrEqual(7);

    expect(await r.run({ type: 'clean', paths: ['.gitignore'] })).toMatchObject({ failure: 'stale' });
    expect(await r.run({ type: 'clean', paths: ['outro'] })).toMatchObject({ failure: 'stale' });
    expect(await r.run({ type: 'clean', paths: ['[novo] é.txt', 'build/'] })).toMatchObject({ ok: true });
    expect(r.trashed).toEqual([join(r.dir, '[novo] é.txt'), join(r.dir, 'build')]);
    expect(existsSync(join(r.dir, '.env'))).toBe(true);
  });
});
