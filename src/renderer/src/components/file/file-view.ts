import { defaultKeymap, history, historyKeymap, indentLess, insertTab } from '@codemirror/commands';
import { bracketMatching, indentOnInput, indentUnit } from '@codemirror/language';
import { highlightSelectionMatches, search, searchKeymap } from '@codemirror/search';
import { Compartment, EditorSelection, EditorState, type Extension, type Text } from '@codemirror/state';
import { drawSelection, EditorView, highlightActiveLine, highlightActiveLineGutter, keymap, lineNumbers } from '@codemirror/view';
import { languageOf } from '../../merge/languages';

interface Session {
  text: string;
  state: EditorState | null;
  saved: Text | null;
}
export interface FileViewOptions {
  parent: HTMLElement;
  path: string;
  name: string;
  session: Session;
  onChange: (state: EditorState) => void;
  onCursor: (at: { line: number; column: number }) => void;
  onSave: () => void;
}

const PHRASES = {
  Find: 'Buscar',
  Replace: 'Substituir por',
  next: 'próximo',
  previous: 'anterior',
  all: 'todos',
  'match case': 'maiúsculas',
  regexp: 'regex',
  'by word': 'palavra inteira',
  replace: 'substituir',
  'replace all': 'substituir todos',
  close: 'fechar',
  'current match': 'ocorrência atual',
  'on line': 'na linha',
  'replaced match on line $': 'substituído na linha $',
  'replaced $ matches': '$ substituições',
  'Go to line': 'Ir para a linha',
  go: 'ir',
};

const language = new Compartment();

/** Recuo que o arquivo já usa: tabulação ou o menor número de espaços no começo de uma linha. */
function indentOf(text: string): string {
  const starts = text.slice(0, 50_000).match(/^(?:\t+| {2,8})(?=\S)/gm) ?? [];
  if (starts.length === 0) return '    ';
  if (starts.filter((s) => s.startsWith('\t')).length > starts.length / 2) return '\t';
  return ' '.repeat(Math.min(...starts.filter((s) => s.startsWith(' ')).map((s) => s.length)));
}

function extensions({ name }: FileViewOptions, text: string): Extension {
  const unit = indentOf(text);
  return [
    lineNumbers(),
    highlightActiveLine(),
    highlightActiveLineGutter(),
    history(),
    drawSelection(),
    indentOnInput(),
    bracketMatching(),
    highlightSelectionMatches(),
    search({ top: true }),
    indentUnit.of(unit),
    EditorState.tabSize.of(4),
    EditorState.allowMultipleSelections.of(true),
    EditorState.phrases.of(PHRASES),
    EditorView.contentAttributes.of({ 'aria-label': `Texto de ${name}` }),
    EditorView.theme({}, { dark: true }),
    language.of([]),
    keymap.of([
      // Com texto selecionado, Tab recua as linhas; sem seleção, escreve o recuo do arquivo.
      { key: 'Tab', run: (view) => (view.state.selection.ranges.some((r) => !r.empty) || unit === '\t' ? insertTab(view) : (view.dispatch(view.state.replaceSelection(unit)), true)), shift: indentLess },
      ...searchKeymap,
      ...historyKeymap,
      ...defaultKeymap,
    ]),
  ];
}

export function createFileView(options: FileViewOptions): EditorView {
  const { session, parent, path } = options;
  if (!session.state) {
    session.state = EditorState.create({ doc: session.text, extensions: extensions(options, session.text) });
    session.saved = session.state.doc;
  }
  const report = ({ doc, selection }: EditorState): void => {
    const line = doc.lineAt(selection.main.head);
    options.onCursor({ line: line.number, column: selection.main.head - line.from + 1 });
  };
  const view: EditorView = new EditorView({
    parent,
    state: session.state,
    dispatchTransactions: (trs, v) => {
      v.update(trs);
      session.state = v.state;
      if (trs.some((t) => t.docChanged)) options.onChange(v.state);
      if (trs.some((t) => t.docChanged || t.selection)) report(v.state);
    },
  });
  // Ctrl+S vale também com o foco no campo de busca, que fica dentro do editor.
  view.dom.addEventListener('keydown', (e) => {
    if (!(e.ctrlKey || e.metaKey) || e.altKey || e.shiftKey || e.key.toLowerCase() !== 's') return;
    e.preventDefault();
    options.onSave();
  });
  report(view.state);
  void languageOf(path)
    .then((found) => found && view.dom.isConnected && view.dispatch({ effects: language.reconfigure(found) }))
    .catch(() => undefined);
  return view;
}

/** Põe na tela o que foi lido do disco, com o cursor onde der. */
export function replaceText(view: EditorView, session: Session): void {
  const { from, to } = { from: 0, to: view.state.doc.length };
  const insert = view.state.toText(session.text);
  session.saved = insert;
  const at = Math.min(view.state.selection.main.head, insert.length);
  view.dispatch({ changes: { from, to, insert }, selection: EditorSelection.cursor(at) });
  session.saved = view.state.doc;
}

export function goTo(view: EditorView, { line, column }: { line: number; column: number }): void {
  const found = view.state.doc.line(Math.max(1, Math.min(line, view.state.doc.lines)));
  const at = Math.min(found.to, found.from + Math.max(0, column - 1));
  view.dispatch({ selection: EditorSelection.cursor(at), effects: EditorView.scrollIntoView(at, { y: 'center' }) });
  view.focus();
}
