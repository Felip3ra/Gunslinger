import { describe, expect, it } from 'vitest';
import { changedWords, pairLines, sideRows } from './diff';
import { hunkPatch } from './patch';
import type { DiffLine } from './types';

const lines = (text: string): DiffLine[] => text.split('|').map((l) => ({ type: ({ '+': 'add', '-': 'del', '\\': 'note' } as const)[l[0] as '+'] ?? 'context', text: l.slice(1), oldLine: null, newLine: null }));

describe('diff lado a lado', () => {
  it('alinha cada linha removida com a que entrou no lugar', () => {
    expect(sideRows(lines(' a|-b|-c|+B| d|+e'))).toEqual([
      { left: 0, right: 0 },
      { left: 1, right: 3 },
      { left: 2, right: null },
      { left: 4, right: 4 },
      { left: null, right: 5 },
    ]);
  });

  it('o aviso de fim de arquivo fica do lado da sua linha', () => {
    expect(sideRows(lines('-a|\\ fim|+a|+b'))).toEqual([
      { left: 0, right: 2 },
      { left: 1, right: 3 },
    ]);
  });

  it('forma pares só dentro do mesmo bloco', () => {
    expect([...pairLines(lines('-a|+A|+B| x|-c'))]).toEqual([
      [0, 1],
      [1, 0],
    ]);
  });
});

describe('palavras alteradas', () => {
  it('destaca só o que mudou', () => {
    const [before, after] = ['const total = soma(a, b);', 'const total = media(a, b);'];
    const words = changedWords(before, after)!;
    expect(words.before.map((r) => before.slice(r.from, r.to))).toEqual(['soma']);
    expect(words.after.map((r) => after.slice(r.from, r.to))).toEqual(['media']);
  });
  it('linhas sem relação ficam sem destaque', () => {
    expect(changedWords('import a from "b";', 'return 42 + resto')).toBeNull();
  });
});

describe('patch de linhas soltas', () => {
  const patch = 'diff --git a/x b/x\nindex 1..2 100644\n--- a/x\n+++ b/x\n@@ -1,3 +1,3 @@\n a\n-b\n+B\n+N\n-c\n';
  it('as não escolhidas viram contexto do lado que o arquivo tem', () => {
    expect(hunkPatch(patch, 0, false, [2])).toBe('diff --git a/x b/x\n--- a/x\n+++ b/x\n@@ -1,3 +1,4 @@\n a\n b\n+B\n c\n');
    expect(hunkPatch(patch, 0, true, [2])).toBe('diff --git a/x b/x\n--- a/x\n+++ b/x\n@@ -1,2 +1,3 @@\n a\n+B\n N\n');
  });
  it('só linhas de contexto: não há o que aplicar', () => {
    expect(hunkPatch(patch, 0, false, [0])).toBeNull();
  });
});
