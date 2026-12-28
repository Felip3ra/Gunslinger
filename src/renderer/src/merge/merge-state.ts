import { history, invertedEffects, isolateHistory } from '@codemirror/commands';
import { EditorState, StateEffect, StateField, type ChangeDesc, type Extension, type Transaction, type TransactionSpec } from '@codemirror/state';
import type { MergeSolution } from '@shared/git/assist';
import { joinText, type MergeChoice, type MergeConflict, type MergeDraft, type MergePart, type MergeRange } from '@shared/git/merge';

/** O resultado de um merge: o texto e o que foi decidido em cada conflito. Sem tela, para testar. */

export type { MergeChoice, MergeRange };

const choose = StateEffect.define<{ index: number; choice: MergeChoice; to: number }>();
/** Desfazer e refazer devolvem as faixas junto com o texto. */
const restore = StateEffect.define<{ ranges: readonly MergeRange[]; order: number }>();
let order = 0;

function follow(ranges: readonly MergeRange[], tr: Transaction): readonly MergeRange[] {
  const { changes, state, startState } = tr;
  const end = startState.doc.length;
  return ranges.map((r) => {
    let edited = false;
    // Vazia: só linhas inteiras entram nela; o resto é o começo da linha seguinte.
    let opens = r.to === end;
    changes.iterChanges((fromA, toA, _fromB, _toB, inserted) => {
      const lines = inserted.lines > 1 && inserted.line(inserted.lines).length === 0;
      if (r.from === r.to && fromA === r.from && toA === r.from && lines) opens = true;
      if (fromA < r.to && toA > r.from) edited = true;
      else if (fromA === toA && inserted.length > 0 && (fromA === r.from ? r.from < r.to || opens : fromA === r.to && opens)) edited = true;
    });
    const from = changes.mapPos(r.from, -1);
    const to = Math.max(from, changes.mapPos(r.to, opens ? 1 : -1));
    if (!edited && from === r.from && to === r.to) return r;
    return { from: Math.min(from, state.doc.length), to: Math.min(to, state.doc.length), choice: edited ? 'edited' : r.choice };
  });
}

/** As outras faixas depois de uma escolha: as de antes ficam antes do texto novo, e as de depois, depois. */
function shift(r: MergeRange, changes: ChangeDesc, after: boolean): MergeRange {
  const side = after ? 1 : -1;
  return { ...r, from: changes.mapPos(r.from, side), to: changes.mapPos(r.to, side) };
}

export const mergeRanges = StateField.define<readonly MergeRange[]>({
  create: () => [],
  update(ranges, tr) {
    // Edições agrupadas no histórico guardam um estado cada: vale o mais antigo.
    const saved = tr.effects.filter((e) => e.is(restore)).map((e) => e.value as { ranges: readonly MergeRange[]; order: number });
    if (saved.length > 0) return saved.reduce((a, b) => (a.order <= b.order ? a : b)).ranges;
    for (const e of tr.effects) {
      if (!e.is(choose)) continue;
      const { index, choice, to } = e.value;
      return ranges.map((r, i) => (i === index ? { from: r.from, to, choice } : shift(r, tr.changes, i > index)));
    }
    return tr.docChanged ? follow(ranges, tr) : ranges;
  },
});

/** Texto inicial (a base em cada conflito) e onde os conflitos ficam nele, ou o que um rascunho guardou. */
export function createMergeState(parts: readonly MergePart[], extensions: Extension = [], draft: Pick<MergeDraft, 'text' | 'ranges'> | null = null): EditorState {
  let doc = '';
  const ranges: MergeRange[] = [];
  for (const p of parts) {
    const from = doc.length;
    doc += typeof p === 'string' ? p : p.base;
    if (typeof p !== 'string') ranges.push({ from, to: doc.length, choice: null });
  }
  // De outra versão do app, os conflitos poderiam ter sido divididos de outro jeito.
  const kept = draft?.ranges.length === ranges.length ? draft : null;
  return EditorState.create({
    doc: kept?.text ?? doc,
    extensions: [
      mergeRanges.init(() => kept?.ranges ?? ranges),
      history(),
      invertedEffects.of((tr) => (tr.docChanged || tr.effects.some((e) => e.is(choose)) ? [restore.of({ ranges: tr.startState.field(mergeRanges), order: ++order })] : [])),
      extensions,
    ],
  });
}

export function choiceText({ ours, theirs }: MergeConflict, choice: Exclude<MergeChoice, 'ignored' | 'remembered' | 'edited'>): string {
  return { ours, theirs, oursFirst: joinText(ours, theirs), theirsFirst: joinText(theirs, ours) }[choice];
}

/** Aplica uma escolha ao conflito `index`; `ignored` mantém o que está no resultado, e `remembered` traz `known`. */
export function chooseSpec(state: EditorState, index: number, conflict: MergeConflict, choice: Exclude<MergeChoice, 'edited'>, known = ''): TransactionSpec {
  const { from, to } = state.field(mergeRanges)[index]!;
  const annotations = isolateHistory.of('full');
  if (choice === 'ignored') return { effects: choose.of({ index, choice, to }), annotations };
  let insert = choice === 'remembered' ? known : choiceText(conflict, choice);
  // A pessoa pode ter emendado a faixa com a linha de antes ou de depois.
  if (insert !== '' && from > 0 && state.sliceDoc(from - 1, from) !== '\n') insert = `\n${insert}`;
  if (insert !== '' && to < state.doc.length && !insert.endsWith('\n')) insert += '\n';
  return { changes: { from, to, insert }, effects: choose.of({ index, choice, to: from + insert.length }), annotations, scrollIntoView: false };
}

/** O que ficou em cada conflito, para lembrar. */
export const solutionsOf = (state: EditorState, conflicts: readonly MergeConflict[]): MergeSolution[] => state.field(mergeRanges).flatMap(({ from, to }, i) => (conflicts[i] ? [{ ...conflicts[i], text: state.sliceDoc(from, to) }] : []));

export const pendingOf = (ranges: readonly MergeRange[]): number => ranges.filter((r) => r.choice === null).length;

/** Próximo conflito a partir de `index`, dando a volta; os pendentes têm preferência. */
export function nextConflict(ranges: readonly MergeRange[], index: number, step: 1 | -1): number {
  const n = ranges.length;
  const list = Array.from({ length: n }, (_, i) => (((index + step * (i + 1)) % n) + n) % n);
  return list.find((i) => ranges[i]!.choice === null) ?? list[0] ?? -1;
}

/** Posição em `to` que corresponde a uma de `from`, entre pontos em comum. */
export function mapScroll(from: readonly number[], to: readonly number[], at: number): number {
  let i = 0;
  while (i < from.length - 2 && at >= from[i + 1]!) i++;
  const [a0, a1, b0, b1] = [from[i]!, from[i + 1]!, to[i]!, to[i + 1]!];
  return a1 > a0 ? b0 + ((Math.min(at, a1) - a0) / (a1 - a0)) * (b1 - b0) : b0;
}
