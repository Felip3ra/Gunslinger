import { describe, expect, it } from 'vitest';
import { firstParents } from './ancestors';
import type { GitCommit } from './types';

const commit = (hash: string, ...parents: string[]): GitCommit => ({ hash, parents, author: 'Ana', date: 0, subject: hash });
const names = (list: GitCommit[]): string[] => list.map((c) => c.hash);

describe('firstParents', () => {
  it('segue o primeiro pai, mesmo com a outra branch mais nova na lista', () => {
    const commits = [commit('merge', 'b', 'x'), commit('x', 'a'), commit('b', 'a'), commit('a')];
    expect(names(firstParents(commits, 'merge'))).toEqual(['b', 'a']);
  });
  it('para no primeiro commit e no fim do que foi carregado', () => {
    expect(firstParents([commit('a')], 'a')).toEqual([]);
    expect(names(firstParents([commit('c', 'b'), commit('b', 'a')], 'c'))).toEqual(['b']);
  });
  it('sem commits, não há para onde voltar', () => {
    expect(firstParents([], null)).toEqual([]);
    expect(firstParents([commit('a')], 'outro')).toEqual([]);
  });
});
