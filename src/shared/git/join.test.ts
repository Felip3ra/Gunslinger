import { describe, expect, it } from 'vitest';
import { layoutGraph } from './graph';
import { joinOptions, joinPicture, resetPicture } from './join';
import { withStashes } from './log';
import type { GitRef } from './types';

const ref = (kind: GitRef['kind'], name: string): GitRef => ({ kind, name, hash: name });

describe('juntar branches', () => {
  it('só uma branch local muda', () => {
    const changes = (a: GitRef, b: GitRef): string[] => joinOptions(a, b).map((o) => `${o.id}:${o.changes}`);
    expect(changes(ref('branch', 'feat'), ref('branch', 'main'))).toEqual(['merge:main', 'rebase:feat', 'rebaseTarget:main']);
    expect(changes(ref('remote', 'origin/main'), ref('branch', 'main'))).toEqual(['merge:main', 'rebaseTarget:main']);
    expect(changes(ref('branch', 'feat'), ref('remote', 'origin/main'))).toEqual(['rebase:feat']);
    expect(changes(ref('remote', 'origin/a'), ref('remote', 'origin/b'))).toEqual([]);
    expect(changes(ref('tag', 'v1'), ref('branch', 'main'))).toEqual([]);
    expect(changes(ref('branch', 'main'), ref('branch', 'main'))).toEqual([]);
  });

  it('desenha merge, avanço simples e rebase', () => {
    const merge = joinPicture('merge', 'main', 1, 'feat', 9).after;
    const last = merge.dots.length - 1;
    expect(merge.dots[last]).toMatchObject({ fresh: true, labels: ['main'] });
    expect(merge.lines.filter(([, to]) => to === last)).toHaveLength(2);
    expect(joinPicture('merge', 'main', 0, 'feat', 2).after.dots.at(-1)).toMatchObject({ lane: 0, labels: ['main', 'feat'] });
    const rebase = joinPicture('rebase', 'feat', 2, 'main', 1).after;
    expect(rebase.dots.filter((d) => d.fresh)).toHaveLength(2);
    expect(rebase.dots.every((d) => d.lane === 0)).toBe(true);
    expect(resetPicture('main', 2, 0).after.dots.map((d) => [!!d.faded, d.labels])).toEqual([[false, ['main']], [true, []], [true, []]]);
  });

  it('stashes entram logo acima do commit em que foram guardados', () => {
    const c = (hash: string, ...parents: string[]) => ({ hash, parents, author: '', date: 0, subject: '' });
    const s = (hash: string, parent: string) => ({ hash, parent, date: 0, subject: '' });
    const rows = withStashes([c('b', 'a'), c('a')], [s('s1', 'a'), s('s2', 'fora')]);
    expect(rows.map((r) => r.hash)).toEqual(['b', 's1', 'a']);
    expect(layoutGraph(rows).map((r) => r.lane)).toEqual([0, 1, 0]);
  });
});
