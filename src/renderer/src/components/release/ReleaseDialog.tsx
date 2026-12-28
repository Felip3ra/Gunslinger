import { useEffect, useRef } from 'react';
import { selectionProblem } from '@shared/release/selection';
import { versionProblem } from '@shared/release/version';
import { assemblyOf, closeRelease, discardDraft } from '../../release';
import { useStore } from '../../store';
import { releasePages, type ReleasePage, type ReleaseWindow } from '../../store/release-slice';
import { useArmedAfterKeyup, useBlockUnarmedKeys } from '../use-armed';
import { CommitsPage } from './CommitsPage';
import { FinishPage } from './FinishPage';
import { NotesPage } from './NotesPage';
import { RunView } from './RunView';
import { VersionPage } from './VersionPage';

const TITLES: Record<ReleasePage, string> = { commits: 'Commits', version: 'Versão', notes: 'Notas', finish: 'Conferir' };

function Assemble({ window: { view, draft, page, busy } }: { window: ReleaseWindow }): JSX.Element {
  const go = (to: ReleasePage): void => useStore.getState().updateRelease({ page: to });
  const assembly = assemblyOf(view!, draft!);
  const selection = selectionProblem(assembly.selection, view!, draft!.start);
  const version = versionProblem(assembly.version, view!.tags);
  /** O que falta para sair de cada página. */
  const blocked: Record<ReleasePage, string | null> = { commits: selection, version, notes: null, finish: null };
  const at = releasePages.indexOf(page);
  const reachable = (to: ReleasePage): boolean => releasePages.slice(0, releasePages.indexOf(to)).every((p) => !blocked[p]);
  const props = { view: view!, draft: draft!, assembly };
  return (
    <>
      <nav className="release-pages" aria-label="Partes da release">
        {releasePages.map((p, i) => (
          <button key={p} className={p === page ? 'current' : ''} aria-current={p === page ? 'step' : undefined} disabled={!reachable(p)} onClick={() => go(p)}>
            {i + 1}. {TITLES[p]}
          </button>
        ))}
      </nav>
      {page === 'commits' && <CommitsPage {...props} />}
      {page === 'version' && <VersionPage {...props} />}
      {page === 'notes' && <NotesPage {...props} />}
      {page === 'finish' && <FinishPage {...props} busy={busy} onBack={() => go('notes')} />}
      {page !== 'finish' && (
        <>
          {blocked[page] && (
            <p className="field-error" role="alert">
              {blocked[page]}
            </p>
          )}
          <div className="modal-actions">
            <button disabled={busy} onClick={() => void discardDraft()}>
              Descartar a montagem
            </button>
            <span className="spacer" />
            {at > 0 && <button onClick={() => go(releasePages[at - 1]!)}>Voltar</button>}
            <button className="primary" disabled={!!blocked[page] || busy} onClick={() => go(releasePages[at + 1]!)}>
              Continuar
            </button>
          </div>
        </>
      )}
    </>
  );
}

function Body({ window: w }: { window: ReleaseWindow }): JSX.Element {
  const root = useRef<HTMLDivElement>(null);
  const armed = useArmedAfterKeyup(true);
  useBlockUnarmedKeys(true, armed);
  useEffect(() => {
    root.current?.focus();
    const onKey = (e: KeyboardEvent): void => {
      // Uma pergunta por cima fica com a tecla.
      if (e.key !== 'Escape' || useStore.getState().dialog) return;
      e.preventDefault();
      e.stopPropagation();
      closeRelease();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, []);
  const { view, draft, error, notice } = w;
  return (
    <div className="modal-backdrop">
      <div ref={root} tabIndex={-1} className="modal release" role="dialog" aria-modal="true" aria-labelledby="release-title" data-testid="release">
        <header className="release-header">
          <h2 id="release-title">{view?.run ? `Release ${view.run.version}` : 'Nova release'}</h2>
          {view && (
            <small data-testid="release-from">
              {view.name} · {view.branch ?? 'sem branch'} · {view.last ? `última versão ${view.last.tag}` : 'nenhuma versão lançada'}
            </small>
          )}
          <button aria-label="Fechar" title="Fechar (a montagem fica salva)" onClick={closeRelease}>
            ×
          </button>
        </header>
        {notice && (
          <p className="git-warning" role="alert" data-testid="release-notice">
            {notice}
          </p>
        )}
        {error ? <p role="alert">{error}</p> : !view || !draft ? <p role="status">Lendo o repositório…</p> : view.run ? <RunView run={view.run} busy={w.busy} /> : <Assemble window={w} />}
      </div>
    </div>
  );
}

/** Janela "Nova release": escolher, montar e acompanhar. */
export function ReleaseDialog(): JSX.Element | null {
  const release = useStore((s) => s.release);
  return release && <Body window={release} />;
}
