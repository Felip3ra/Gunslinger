import { defaultKeymap, historyKeymap } from '@codemirror/commands';
import { Compartment, EditorState, StateEffect, StateField, type Extension, type Range, type Text } from '@codemirror/state';
import { Decoration, drawSelection, EditorView, keymap, lineNumbers, WidgetType, type DecorationSet } from '@codemirror/view';
import { locate, wordDiff, type LineRange, type MergeConflict, type MergePart, type MergeSources, type TextRange } from '@shared/git/merge';
import { mergeRanges, type MergeChoice } from './merge-state';

/** Partes do CodeMirror que mostram conflitos: os dois lados (só leitura) e o resultado. */

export type Side = 'ours' | 'base' | 'theirs';
export interface MergeNames {
  ours: string;
  base: string;
  theirs: string;
}
export type Pick = (index: number, choice: Exclude<MergeChoice, 'edited'>) => void;

export const choiceLabel = (choice: MergeChoice | null, names: MergeNames): string =>
  choice === null
    ? 'Sem decisão'
    : { ours: `✓ ${names.ours}`, theirs: `✓ ${names.theirs}`, oursFirst: `✓ Os dois, ${names.ours} primeiro`, theirsFirst: `✓ Os dois, ${names.theirs} primeiro`, ignored: '✓ Mantido como estava', remembered: '✓ Como da última vez', edited: '✓ Editado à mão' }[choice];

const setCurrent = StateEffect.define<number>();
export const setChoices = StateEffect.define<readonly (MergeChoice | null)[]>();
export const markCurrent = (view: EditorView, index: number): void => view.dispatch({ effects: setCurrent.of(index) });

const currentField = StateField.define<number>({
  create: () => 0,
  update: (value, tr) => tr.effects.reduce((v, e) => (e.is(setCurrent) ? e.value : v), value),
});

/** Botões acima do conflito em um dos lados. Mudar a escolha só atualiza os botões, sem tirar o foco. */
class SideHeader extends WidgetType {
  constructor(
    readonly index: number,
    readonly side: Exclude<Side, 'base'>,
    readonly choice: MergeChoice | null,
    readonly name: string,
    readonly removed: boolean,
    readonly pick: Pick,
  ) {
    super();
  }
  override eq(o: SideHeader): boolean {
    return o.index === this.index && o.side === this.side && o.choice === this.choice && o.name === this.name;
  }
  private paint(dom: HTMLElement): void {
    const both: MergeChoice = `${this.side}First`;
    dom.querySelectorAll('button').forEach((b, i) => b.setAttribute('aria-pressed', String(this.choice === (i === 0 ? this.side : both))));
  }
  override toDOM(): HTMLElement {
    const dom = document.createElement('div');
    dom.className = 'merge-head';
    const add = (text: string, label: string, choice: Exclude<MergeChoice, 'edited'>): void => {
      const b = document.createElement('button');
      b.textContent = text;
      b.setAttribute('aria-label', `Conflito ${this.index + 1}: ${label}`);
      b.onclick = () => this.pick(this.index, choice);
      dom.append(b);
    };
    add('Aceitar', `aceitar ${this.name}`, this.side);
    add('Os dois, este primeiro', `aceitar os dois, ${this.name} primeiro`, `${this.side}First`);
    if (this.removed) dom.append(Object.assign(document.createElement('span'), { textContent: 'sem estas linhas' }));
    this.paint(dom);
    return dom;
  }
  override updateDOM(dom: HTMLElement, _view: EditorView, from: WidgetType): boolean {
    if (!(from instanceof SideHeader) || from.index !== this.index || from.side !== this.side || from.name !== this.name) return false;
    this.paint(dom);
    return true;
  }
  override ignoreEvent(): boolean {
    return true;
  }
}

class BaseHeader extends WidgetType {
  constructor(
    readonly index: number,
    readonly empty: boolean,
  ) {
    super();
  }
  override eq(o: BaseHeader): boolean {
    return o.index === this.index && o.empty === this.empty;
  }
  override toDOM(): HTMLElement {
    const dom = document.createElement('div');
    dom.className = 'merge-head';
    dom.append(Object.assign(document.createElement('span'), { textContent: `Conflito ${this.index + 1}: antes${this.empty ? ' (nenhuma linha)' : ''}` }));
    return dom;
  }
}

class ResultHeader extends WidgetType {
  constructor(
    readonly index: number,
    readonly choice: MergeChoice | null,
    readonly text: string,
    readonly empty: boolean,
  ) {
    super();
  }
  override eq(o: ResultHeader): boolean {
    return o.index === this.index && o.text === this.text && o.empty === this.empty;
  }
  override toDOM(): HTMLElement {
    const dom = document.createElement('div');
    dom.className = `merge-head ${this.choice ? 'done' : 'pending'}`;
    dom.textContent = `Conflito ${this.index + 1}: ${this.text}${this.empty ? ' (nenhuma linha)' : ''}`;
    return dom;
  }
}

/** Começo da linha `index` (de 0); depois da última, o fim do texto. */
const startOf = (doc: Text, index: number): number => (index < doc.lines ? doc.line(index + 1).from : doc.length);

function conflictMarks(doc: Text, from: number, to: number, classes: string, header: WidgetType): Range<Decoration>[] {
  // No fim de um texto sem quebra, o cabeçalho fica depois da última linha.
  const below = from === doc.length && doc.lineAt(from).from !== from;
  const out = [Decoration.widget({ widget: header, block: true, side: below ? 1 : -1 }).range(from)];
  if (from < to) for (let pos = from; pos < to; pos = doc.lineAt(pos).to + 1) out.push(Decoration.line({ class: classes }).range(doc.lineAt(pos).from));
  return out;
}

/** As cores chegam depois, quando a linguagem termina de carregar. */
const colors = new Compartment();
export const setLanguage = (view: EditorView, language: Extension): void => view.dispatch({ effects: colors.reconfigure(language) });

const shared = (label: string): Extension => [colors.of([]), lineNumbers(), drawSelection(), EditorState.tabSize.of(4), EditorView.contentAttributes.of({ 'aria-label': label }), EditorView.theme({}, { dark: true })];

export interface SideInput {
  side: Side;
  names: MergeNames;
  sources: MergeSources;
  parts: readonly MergePart[];
  choices: readonly (MergeChoice | null)[];
  pick: Pick;
}

/** Um dos lados, com os conflitos marcados. `anchors`: começo e fim de cada um. */
export function sideState({ side, names, sources, parts, choices, pick }: SideInput): { state: EditorState; anchors: number[] } {
  const conflicts = parts.filter((p): p is MergeConflict => typeof p !== 'string');
  const lines: LineRange[] = locate(parts, sources[side], side);
  const words: TextRange[][] = conflicts.map((c) => (side === 'base' ? [] : wordDiff(c.ours, c.theirs)[side]));
  const chosen = StateField.define<readonly (MergeChoice | null)[]>({
    create: () => choices,
    update: (value, tr) => tr.effects.reduce((v, e) => (e.is(setChoices) ? e.value : v), value),
  });
  const positions = (doc: Text): { from: number; to: number }[] => lines.map((l) => ({ from: startOf(doc, l.from), to: startOf(doc, l.to) }));
  const build = (state: EditorState): DecorationSet => {
    const { doc } = state;
    const all = state.field(chosen);
    const current = state.field(currentField);
    const marks = positions(doc).flatMap(({ from, to }, i) => {
      const choice = all[i] ?? null;
      const used = side === 'base' ? choice === 'ignored' : choice === side || choice === 'oursFirst' || choice === 'theirsFirst';
      const classes = ['merge-line', choice ? (used ? 'used' : 'unused') : '', i === current ? 'current' : ''].join(' ');
      const header = side === 'base' ? new BaseHeader(i, from === to) : new SideHeader(i, side, choice, names[side], from === to, pick);
      const diff = words[i]!.map((w) => ({ from: from + w.from, to: Math.min(from + w.to, doc.length) })).filter((w) => w.from < w.to);
      return [...conflictMarks(doc, from, to, classes, header), ...diff.map((w) => Decoration.mark({ class: 'merge-word' }).range(w.from, w.to))];
    });
    return Decoration.set(marks, true);
  };
  const marks = StateField.define<DecorationSet>({
    create: build,
    update: (value, tr) => (tr.effects.length > 0 ? build(tr.state) : value),
    provide: (f) => EditorView.decorations.from(f),
  });
  const state = EditorState.create({
    doc: sources[side],
    extensions: [shared(side === 'base' ? 'Texto de antes dos dois lados' : `Versão de ${names[side]}`), EditorState.readOnly.of(true), EditorView.editable.of(false), EditorView.contentAttributes.of({ tabindex: '0', role: 'group' }), keymap.of(defaultKeymap), currentField, chosen, marks],
  });
  return { state, anchors: positions(state.doc).flatMap((p) => [p.from, p.to]) };
}

/** O resultado, editável. */
export function resultExtensions(names: MergeNames): Extension {
  const build = (state: EditorState): DecorationSet =>
    Decoration.set(
      state.field(mergeRanges).flatMap(({ from, to, choice }, i) => conflictMarks(state.doc, from, to, `merge-line ${choice ? 'used' : ''} ${i === state.field(currentField) ? 'current' : ''}`, new ResultHeader(i, choice, choiceLabel(choice, names), from === to))),
      true,
    );
  const marks = StateField.define<DecorationSet>({
    create: build,
    update: (value, tr) => (tr.docChanged || tr.effects.length > 0 ? build(tr.state) : value),
    provide: (f) => EditorView.decorations.from(f),
  });
  // Tab segue livre para sair do editor pelo teclado.
  return [shared('Resultado'), keymap.of([...historyKeymap, ...defaultKeymap]), currentField, marks];
}
