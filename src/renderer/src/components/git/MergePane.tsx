import { lazy, Suspense, useEffect, useRef } from 'react';
import { hasModalOpen, useStore, type Tab } from '../../store';

/** Traz o CodeMirror: só é carregado quando alguém abre um conflito. */
const MergeEditor = lazy(() => import('./MergeEditor').then((m) => ({ default: m.MergeEditor })));

/** Aba de um arquivo em conflito. Os dados são do painel Git que a abriu, e ela fecha junto com ele. */
export function MergePane({ tab, active, highlight }: { tab: Tab; active: boolean; highlight: boolean }): JSX.Element | null {
  const { panel, path } = tab.merge!;
  const ready = useStore((s) => !!s.gitPanels[panel]?.snapshot);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!active || hasModalOpen(useStore.getState())) return;
    // De volta à aba, o cursor continua no resultado.
    if (!ref.current?.contains(document.activeElement)) ref.current?.querySelector<HTMLElement>('.merge-result .cm-content')?.focus({ preventScroll: true });
  }, [active]);
  if (!ready) return null;
  return (
    <div ref={ref} className={`terminal-pane git-pane ${highlight ? 'focused' : ''}`} data-testid="merge-pane" onMouseDown={() => !active && useStore.getState().activate(tab.key)}>
      <Suspense fallback={<p className="git-empty">Abrindo o editor…</p>}>
        <MergeEditor tabKey={panel} path={path} />
      </Suspense>
    </div>
  );
}
