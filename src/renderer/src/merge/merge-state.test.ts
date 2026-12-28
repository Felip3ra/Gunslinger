import { redo, undo } from '@codemirror/commands';
import type { EditorState, TransactionSpec } from '@codemirror/state';
import { describe, expect, it } from 'vitest';
import type { MergeConflict, MergePart } from '@shared/git/merge';
import { chooseSpec, createMergeState, mapScroll, mergeRanges, nextConflict, pendingOf, type MergeChoice } from './merge-state';

const A: MergeConflict = { ours: 'a1\n', base: 'a\n', theirs: 'a2\na3\n' };
const B: MergeConflict = { ours: 'b1\n', base: '', theirs: 'b2\n' };
const parts: MergePart[] = ['topo\n', A, 'meio\n', B, 'fim\n'];

let state: EditorState;
const list = [A, B];
const apply = (spec: TransactionSpec): void => void (state = state.update(spec).state);
const pick = (index: number, choice: Exclude<MergeChoice, 'edited'>): void => apply(chooseSpec(state, index, list[index]!, choice));
const type = (at: number, insert: string, to = at): void => apply({ changes: { from: at, to, insert }, userEvent: 'input.type' });
const run = (command: typeof undo): void => void command({ state, dispatch: (tr) => (state = tr.state) });
const doc = (): string => state.doc.toString();
/** O texto e a escolha de cada conflito. */
const view = (): [string, string | null][] => state.field(mergeRanges).map((r) => [state.sliceDoc(r.from, r.to), r.choice]);

const start = (p = parts): void => void (state = createMergeState(p));

describe('escolhas', () => {
  it('começa com a base; aceitar, juntar, trocar e ignorar', () => {
    start();
    expect(doc()).toBe('topo\na\nmeio\nfim\n');
    pick(0, 'theirs');
    pick(1, 'oursFirst');
    expect(doc()).toBe('topo\na2\na3\nmeio\nb1\nb2\nfim\n');
    expect(view()).toEqual([['a2\na3\n', 'theirs'], ['b1\nb2\n', 'oursFirst']]);
    pick(0, 'ours');
    expect(doc()).toBe('topo\na1\nmeio\nb1\nb2\nfim\n');
    pick(1, 'theirsFirst');
    expect(view()[1]).toEqual(['b2\nb1\n', 'theirsFirst']);
    start();
    pick(0, 'ignored');
    expect(doc()).toBe('topo\na\nmeio\nfim\n');
    expect(pendingOf(state.field(mergeRanges))).toBe(1);
  });

  it('desfazer e refazer levam o texto e a escolha juntos', () => {
    start();
    pick(0, 'ignored');
    pick(1, 'ours');
    pick(0, 'theirs');
    run(undo);
    expect(view()).toEqual([['a\n', 'ignored'], ['b1\n', 'ours']]);
    run(undo);
    run(undo);
    expect(view()).toEqual([['a\n', null], ['', null]]);
    run(redo);
    run(redo);
    run(redo);
    expect(view()).toEqual([['a2\na3\n', 'theirs'], ['b1\n', 'ours']]);
  });

  it('conflitos vizinhos e vazios não trocam de lugar', () => {
    start([B, B, B]);
    apply(chooseSpec(state, 1, B, 'ours'));
    apply(chooseSpec(state, 2, B, 'theirs'));
    apply(chooseSpec(state, 0, B, 'theirs'));
    expect(view()).toEqual([['b2\n', 'theirs'], ['b1\n', 'ours'], ['b2\n', 'theirs']]);
  });

  it('último trecho sem quebra no fim', () => {
    start(['a\n', { ours: 'x', base: 'b\n', theirs: 'y' }]);
    apply(chooseSpec(state, 0, { ours: 'x', base: 'b\n', theirs: 'y' }, 'oursFirst'));
    expect(doc()).toBe('a\nx\ny');
    type(doc().length, '!');
    expect(view()).toEqual([['x\ny!', 'edited']]);
  });
});

describe('edição à mão', () => {
  it('dentro do conflito resolve; fora, não', () => {
    start();
    type(0, 'X');
    type(doc().indexOf('meio'), 'Y');
    expect(view()).toEqual([['a\n', null], ['', null]]);
    type(doc().indexOf('a\n') + 1, 'Z');
    type(doc().indexOf('aZ') + 2, 'W');
    expect(view()[0]).toEqual(['aZW\n', 'edited']);
    // As duas letras são um passo só do histórico; o conflito volta a pendente.
    run(undo);
    expect(view()[0]).toEqual(['a\n', null]);
  });

  it('num trecho vazio, linhas entram nele; texto é da linha seguinte', () => {
    start();
    const at = doc().indexOf('fim');
    type(at, 'x');
    expect(view()[1]).toEqual(['', null]);
    run(undo);
    type(at, '\n');
    expect(view()[1]).toEqual(['\n', 'edited']);
    type(at, 'nova');
    expect(view()[1]).toEqual(['nova\n', 'edited']);
    expect(doc()).toContain('meio\nnova\nfim\n');
  });

  it('apagar além do trecho e escolher depois não gruda linhas', () => {
    start();
    // Emenda `topo` com `a`.
    type(4, '', 5);
    expect(doc()).toBe('topoa\nmeio\nfim\n');
    pick(0, 'ours');
    expect(doc()).toBe('topo\na1\nmeio\nfim\n');
    type(0, 'tudo', doc().length);
    expect(doc()).toBe('tudo');
    expect(view().map(([, c]) => c)).toEqual(['edited', 'edited']);
    run(undo);
    expect(view()[0]).toEqual(['\na1\n', 'ours']);
  });
});

it('nextConflict vai aos pendentes e dá a volta', () => {
  start();
  const ranges = (...c: (MergeChoice | null)[]) => c.map((choice) => ({ from: 0, to: 0, choice }));
  expect(nextConflict(ranges('ours', null, 'ours', null), 1, 1)).toBe(3);
  expect(nextConflict(ranges(null, 'ours', null), 0, -1)).toBe(2);
  expect(nextConflict(ranges('ours', 'ours'), 1, 1)).toBe(0);
  expect(nextConflict([], -1, 1)).toBe(-1);
});

it('mapScroll acompanha trecho a trecho', () => {
  expect(mapScroll([0, 100, 200], [0, 50, 250], 50)).toBe(25);
  expect(mapScroll([0, 100, 200], [0, 50, 250], 150)).toBe(150);
  expect(mapScroll([0, 0, 200], [0, 80, 280], 0)).toBe(80);
});

it('rascunho: texto e escolhas voltam; dividido de outro jeito, começa de novo', () => {
  start();
  pick(0, 'theirs');
  const draft = { text: doc(), ranges: state.field(mergeRanges).map((r) => ({ ...r })) };
  state = createMergeState(parts, [], draft);
  expect(view()).toEqual([['a2\na3\n', 'theirs'], ['', null]]);
  state = createMergeState(parts, [], { ...draft, ranges: [] });
  expect(doc()).toBe('topo\na\nmeio\nfim\n');
});
