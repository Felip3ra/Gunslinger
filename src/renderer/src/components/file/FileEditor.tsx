import { ExternalLink, Save, Search, TriangleAlert } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { openSearchPanel } from '@codemirror/search';
import type { EditorView } from '@codemirror/view';
import { fileEdited, fileSession, loadFile, saveFile } from '../../files';
import { confirmDialog, useStore } from '../../store';
import { openExternally } from '../../terminal/file-links';
import { PaneButtons } from '../PaneButtons';
import { createFileView, goTo, replaceText } from './file-view';

const EOL = { '\n': 'LF', '\r\n': 'CRLF' };

/** Editor de um arquivo: cores, busca e salvar. Para o resto, o editor configurado continua a um clique. */
export function FileEditor({ tabKey }: { tabKey: string }): JSX.Element {
  const file = useStore((s) => s.openFiles[tabKey]!);
  const { path, format, round, goto, dirty, saving, outdated, failure } = file;
  const host = useRef<HTMLDivElement>(null);
  const editor = useRef<EditorView | null>(null);
  const [cursor, setCursor] = useState({ line: 1, column: 1 });
  const name = path.split(/[\\/]/).at(-1)!;

  useEffect(() => {
    const session = fileSession(tabKey)!;
    const view = createFileView({
      parent: host.current!,
      path,
      name,
      session,
      onChange: (state) => fileEdited(tabKey, state),
      onCursor: setCursor,
      onSave: () => void saveFile(tabKey),
    });
    editor.current = view;
    if (useStore.getState().activeKey === tabKey) view.focus();
    return () => {
      editor.current = null;
      view.destroy();
    };
  }, [tabKey, path, name]);

  // Relido do disco com o editor já aberto.
  const shown = useRef(round);
  useEffect(() => {
    if (shown.current === round) return;
    shown.current = round;
    if (editor.current) replaceText(editor.current, fileSession(tabKey)!);
  }, [round, tabKey]);

  useEffect(() => {
    if (!goto || !editor.current) return;
    goTo(editor.current, goto);
    useStore.getState().updateFile(tabKey, { goto: null });
  }, [goto, tabKey]);

  const reload = async (): Promise<void> => {
    if (await confirmDialog('Recarregar do disco', 'O que você mudou nesta aba e não salvou se perde.', 'Recarregar')) await loadFile(tabKey);
  };
  return (
    <section className="file-editor" aria-label={`Arquivo ${name}`} data-testid="file-editor">
      <header>
        <strong>{name}</strong>
        {dirty && <small data-testid="file-dirty">não salvo</small>}
        <small className="file-path" title={path}>
          {path}
        </small>
        <button className="icon" title="Buscar e substituir (Ctrl+F)" aria-label="Buscar no arquivo" onClick={() => editor.current && openSearchPanel(editor.current)}>
          <Search />
        </button>
        <button className="small" title="Abrir no editor das configurações, com o cursor na mesma linha" onClick={() => void openExternally(path, cursor.line, cursor.column)}>
          <ExternalLink /> Abrir no seu editor
        </button>
        <button className="primary small" title="Salvar (Ctrl+S)" disabled={!dirty || saving} data-testid="file-save" onClick={() => void saveFile(tabKey)}>
          <Save /> {saving ? 'Salvando…' : 'Salvar'}
        </button>
        <PaneButtons tabKey={tabKey} name="o arquivo" />
      </header>
      {outdated && (
        <div className="git-notice" role="alert" data-testid="file-outdated">
          <TriangleAlert className="inline-icon" /> Outro programa mudou este arquivo, e aqui há alterações que não foram salvas.
          <button className="small" onClick={() => void reload()}>
            Recarregar do disco
          </button>
        </div>
      )}
      {failure && (
        <div className="git-notice error" role="alert">
          {failure}
        </div>
      )}
      <div ref={host} className="merge-host" />
      <footer>
        <span data-testid="file-cursor">
          Linha {cursor.line}, coluna {cursor.column}
        </span>
        {format && (
          <span>
            {format.encoding === 'utf-8' ? `UTF-8${format.bom ? ' com BOM' : ''}` : 'Windows-1252'} · {EOL[format.eol]}
            {format.mixed && ' (mistura fins de linha; ao salvar, todos ficam assim)'}
          </span>
        )}
      </footer>
    </section>
  );
}
