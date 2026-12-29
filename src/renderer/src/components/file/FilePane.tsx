import { lazy, Suspense, useEffect, useRef } from 'react';
import { checkFile } from '../../files';
import { hasModalOpen, useStore, type Tab } from '../../store';
import { PaneButtons } from '../PaneButtons';
import { closeTab } from '../../tabs';
import { openExternally } from '../../terminal/file-links';

/** Traz o CodeMirror: só é carregado quando alguém abre um arquivo. */
const FileEditor = lazy(() => import('./FileEditor').then((m) => ({ default: m.FileEditor })));

/** Aba de um arquivo aberto no app. */
export function FilePane({ tab, active, highlight }: { tab: Tab; active: boolean; highlight: boolean }): JSX.Element | null {
  const file = useStore((s) => s.openFiles[tab.key]);
  const ref = useRef<HTMLDivElement>(null);
  const ready = !!file?.id;
  useEffect(() => {
    if (!active) return;
    void checkFile(tab.key);
    const check = (): void => void checkFile(tab.key);
    window.addEventListener('focus', check);
    if (!hasModalOpen(useStore.getState()) && !ref.current?.contains(document.activeElement)) ref.current?.querySelector<HTMLElement>('.cm-content')?.focus({ preventScroll: true });
    return () => window.removeEventListener('focus', check);
  }, [active, ready, tab.key]);
  if (!file) return null;
  return (
    <div ref={ref} className={`terminal-pane git-pane ${highlight ? 'focused' : ''}`} data-testid="file-pane" onMouseDown={() => !active && useStore.getState().activate(tab.key)}>
      {file.problem ? (
        <div className="tab-overlay" data-testid="file-problem">
          <p>{file.problem.message}</p>
          <div className="overlay-actions">
            {!file.problem.missing && (
              <button className="primary" onClick={() => void openExternally(file.path)}>
                Abrir no seu editor
              </button>
            )}
            <button onClick={() => void closeTab(tab.key)}>Fechar</button>
          </div>
        </div>
      ) : ready ? (
        <Suspense fallback={<p className="git-empty">Abrindo o editor…</p>}>
          <FileEditor tabKey={tab.key} />
        </Suspense>
      ) : (
        <p className="git-empty">Lendo o arquivo…</p>
      )}
      {!ready && <PaneButtons tabKey={tab.key} name="o arquivo" floating />}
    </div>
  );
}
