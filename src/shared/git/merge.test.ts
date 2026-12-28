import { describe, expect, it } from 'vitest';
import { diffRuns, hasMarkers, isUntouched, joinText, locate, markerSize, mergeLines, parseMergeFile, parseWorking, sameLineChanged, wordDiff, type MergeSources } from './merge';

const src = (ours: string, base: string, theirs: string): MergeSources => ({ ours, base, theirs });
const mark = (c: string): string => c.repeat(15);
const file = (...lines: string[]): string => lines.map((l) => `${l}\n`).join('');

describe('diffRuns', () => {
  const apply = (a: string[], b: string[], max?: number): string[] => {
    const out: string[] = [];
    let at = 0;
    for (const r of diffRuns(a, b, max)) {
      out.push(...a.slice(at, r.aFrom), ...b.slice(r.bFrom, r.bTo));
      at = r.aTo;
    }
    return [...out, ...a.slice(at)];
  };
  it('as diferenças levam de um texto ao outro, com e sem limite', () => {
    let seed = 7;
    const rnd = (n: number): number => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) % n;
    for (let i = 0; i < 400; i++) {
      const list = (): string[] => Array.from({ length: rnd(14) }, () => 'abcd'[rnd(4)]!);
      const [a, b] = [list(), list()];
      expect(apply(a, b)).toEqual(b);
      expect(apply(a, b, 2)).toEqual(b);
    }
  });
  it('é mínima e vem separada por trecho', () => {
    expect(diffRuns([...'abcde'], [...'abXde'])).toEqual([{ aFrom: 2, aTo: 3, bFrom: 2, bTo: 3 }]);
    expect(diffRuns([...'abcdef'], [...'Xabcdf'])).toEqual([
      { aFrom: 0, aTo: 0, bFrom: 0, bTo: 1 },
      { aFrom: 4, aTo: 5, bFrom: 5, bTo: 5 },
    ]);
  });
});

describe('parseMergeFile', () => {
  it('separa o que já foi juntado dos conflitos e tira as pontas iguais', () => {
    const s = src(file('a', 'x', '1', 'z'), file('a', 'b', 'z'), file('a', 'x', '2', 'z'));
    const out = file('a', mark('<'), 'x', '1', mark('|'), 'b', mark('='), 'x', '2', mark('>'), 'z');
    expect(parseMergeFile(out, 15, s)).toEqual([file('a', 'x'), { ours: '1\n', base: 'b\n', theirs: '2\n' }, 'z\n']);
  });
  it('arquivo que não termina em quebra continua assim', () => {
    const s = src('a\n1', 'a\nb\n', 'a\n2');
    const out = file('a', mark('<'), '1', mark('|'), 'b', mark('='), '2', mark('>'));
    expect(parseMergeFile(out, 15, s)).toEqual(['a\n', { ours: '1', base: 'b\n', theirs: '2' }]);
    expect(joinText('1', '2')).toBe('1\n2');
    expect(joinText('1', '')).toBe('1');
  });
  it('a marca é maior que qualquer linha parecida do arquivo', () => {
    expect(markerSize(src('', '', ''))).toBe(15);
    expect(markerSize(src(`${'='.repeat(40)}\n`, '', ''))).toBe(41);
  });
});

describe('parseWorking', () => {
  const s = src(file('t', 'ours', 'm', 'o2', 'f'), file('t', 'base', 'm', 'b2', 'f'), file('t', 'theirs', 'm', 't2', 'f'));
  const left = file('t', '<<<<<<< main', 'ours', '=======', 'theirs', '>>>>>>> feat', 'm', '<<<<<<< main', 'o2', '=======', 't2', '>>>>>>> feat', 'f');
  const fresh = ['t\n', { ours: 'ours\n', base: 'base\n', theirs: 'theirs\n' }, 'm\n', { ours: 'o2\n', base: 'b2\n', theirs: 't2\n' }, 'f\n'];

  it('reconhece o que o Git deixou, com a base que o arquivo não traz', () => {
    const working = parseWorking(left, s, 7);
    expect(working).toEqual(fresh);
    expect(isUntouched(working, fresh)).toBe(true);
  });
  it('metade resolvida: só a outra continua em conflito', () => {
    const working = parseWorking(file('t', 'à mão', 'm', '<<<<<<< main', 'o2', '=======', 't2', '>>>>>>> feat', 'f'), s, 7);
    expect(working).toEqual([file('t', 'à mão', 'm'), { ours: 'o2\n', base: 'b2\n', theirs: 't2\n' }, 'f\n']);
    expect(isUntouched(working, fresh)).toBe(false);
  });
  it('marcas e sublinhados que são conteúdo não contam', () => {
    const doc = src(file('<<<<<<< exemplo', 'Meu', '=======', 'x'), file('<<<<<<< exemplo', 'Título', '=======', 'x'), file('<<<<<<< exemplo', 'Dele', '=======', 'x'));
    const text = file('<<<<<<< exemplo', '<<<<<<< main', 'Meu', '=======', '=======', 'Dele', '=======', '>>>>>>> feat', 'x');
    const working = parseWorking(text, doc, 7);
    expect(working).toEqual([file('<<<<<<< exemplo'), { ours: 'Meu\n', base: 'Título\n', theirs: 'Dele\n' }, file('=======', 'x')]);
    expect(hasMarkers(text, doc)).toBe(true);
    expect(hasMarkers(doc.ours, doc)).toBe(false);
  });
  it('marca incompleta fica como texto', () => {
    const broken = file('t', '<<<<<<< main', 'ours', 'm');
    expect(parseWorking(broken, s, 7)).toEqual([broken]);
    expect(hasMarkers(broken, s)).toBe(true);
  });
});

describe('locate', () => {
  it('acha o conflito certo entre linhas repetidas', () => {
    // `theirs` acrescentou um `}` antes do conflito; em `ours`, o conflito é o segundo `x`.
    const ours = file('x', '}', 'y', 'x', '}');
    const parts = [file('novo', 'x', '}', 'y'), { ours: 'x\n', base: 'b\n', theirs: 'z\n' }, '}\n'];
    expect(locate(parts, ours, 'ours')).toEqual([{ from: 3, to: 4 }]);
  });
  it('lado que excluiu as linhas: posição vazia no lugar delas', () => {
    const parts = ['a\n', { ours: '', base: 'b\n', theirs: 'c\n' }, 'd\n'];
    expect(locate(parts, file('a', 'd'), 'ours')).toEqual([{ from: 1, to: 1 }]);
    expect(mergeLines('a\nb')).toEqual(['a\n', 'b']);
  });
});

it('wordDiff aponta só as palavras diferentes', () => {
  expect(wordDiff('var frete = Frete;', 'var frete = Pix;')).toEqual({ ours: [{ from: 12, to: 17 }], theirs: [{ from: 12, to: 15 }] });
});

it('sameLineChanged separa linha mudada pelos dois de acréscimos', () => {
  expect(sameLineChanged({ ours: '1\n', base: 'b\n', theirs: '2\n' })).toBe(true);
  expect(sameLineChanged({ ours: 'x\n', base: '', theirs: 'y\n' })).toBe(false);
});
