import { join } from 'node:path';
import { expect, it, onTestFinished, vi } from 'vitest';
import { locate, mergeLines } from '@shared/git/merge';
import { GitMerge } from './git-merge';
import { versionAtLeast } from './git-runner';
import { MergeDrafts } from './merge-drafts';
import { MergeMemory } from './merge-memory';
import { TestRepo } from './test-repo';

vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

it('versões sorteadas: o arquivo do Git é sempre reconhecido e cada conflito é achado nos dois lados', async () => {
  const r = await TestRepo.create();
  onTestFinished(() => r.dispose());
  const merge = new GitMerge(r.runner, (id) => r.service.location(id), (key, work) => r.service.exclusive(key, work), new MergeDrafts(join(r.base, 'rascunhos')), new MergeMemory(join(r.base, 'memoria')));
  const commit = (message: string): void => {
    r.git('add', '-A');
    r.git('commit', '-q', '-m', message);
  };
  // Antes do 2.44, o `merge-file` compara de outro jeito e, com linhas repetidas, pode dividir diferente.
  const sameAlgorithm = versionAtLeast((await r.runner.version(r.dir))!, '2.44');
  let seed = 11;
  const rnd = (n: number): number => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) % n;
  const names: string[] = [];
  const texts = Array.from({ length: 60 }, () => {
    const base = Array.from({ length: 6 + rnd(12) }, () => ['{', '}', '', 'a', 'b', '======='][rnd(6)]!);
    const edit = (): string => base.flatMap((l) => [[l], [l], [l], [l], [`n${rnd(5)}`], [], [l, `m${rnd(3)}`]][rnd(7)]!).join('\n') + (rnd(4) ? '\n' : '');
    return [`${base.join('\n')}\n`, edit(), edit()] as const;
  });
  texts.forEach((_, i) => names.push(`f${i}.txt`));
  const all = (v: 0 | 1 | 2): void => texts.forEach((t, i) => r.write(names[i]!, t[v]));
  all(0);
  commit('base');
  r.git('switch', '-q', '-c', 'feat');
  all(2);
  commit('feat');
  r.git('switch', '-q', 'main');
  all(1);
  commit('main');
  try {
    r.git('merge', '-q', 'feat');
  } catch {
    // Conflitos: é o que se quer.
  }
  const open = (await r.snap()).status.files.filter((f) => f.group === 'conflict');
  expect(open.length).toBeGreaterThan(20);
  const check = async (path: string): Promise<void> => {
    const result = await merge.read(r.panelId, path);
    if (!result.ok) throw new Error(result.message);
    const { fresh, current, sources } = result;
    if (sameAlgorithm) expect(current, path).toBeNull();
    for (const side of ['ours', 'theirs'] as const) {
      const lines = mergeLines(sources[side]).map((l) => l.replace(/\n$/, ''));
      const list = fresh.filter((p) => typeof p !== 'string');
      locate(fresh, sources[side], side).forEach((range, i) => expect(lines.slice(range.from, range.to), `${path} ${side} ${i}`).toEqual(mergeLines(list[i]![side]).map((l) => l.replace(/\n$/, ''))));
    }
  };
  const paths = open.map((f) => f.path);
  // Poucos por vez: cada leitura abre alguns processos do Git.
  await Promise.all(Array.from({ length: 4 }, async () => {
    for (let path = paths.pop(); path; path = paths.pop()) await check(path);
  }));
});
