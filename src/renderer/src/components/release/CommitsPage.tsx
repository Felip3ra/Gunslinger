import { GitMerge, TriangleAlert } from 'lucide-react';
import { useMemo, useState } from 'react';
import type { GitSource } from '@shared/git/actions';
import { choose, relatedCommits, toggleMerge, unitsOf } from '@shared/release/selection';
import { searchCommits } from '@shared/release/search';
import type { ReleaseCommit, ReleaseDraft, ReleaseView } from '@shared/release/types';
import { shortHash } from '../../git';
import { bringFrom, changeDraft, releaseFrom, startFrom, type Assembly } from '../../release';

const WARNINGS_SHOWN = 5;
export interface PageProps {
  view: ReleaseView;
  draft: ReleaseDraft;
  assembly: Assembly;
}

const day = (seconds: number): string => new Date(seconds * 1000).toLocaleDateString('pt-BR');

function Row({ commit, draft, view, inside = false }: { commit: ReleaseCommit; draft: ReleaseDraft; view: ReleaseView; inside?: boolean }): JSX.Element {
  const children = commit.children ?? [];
  const open = children.length > 0 && draft.opened.includes(commit.hash);
  return (
    <>
      <li className={`release-commit ${inside ? 'inside' : ''}`} data-testid="release-commit">
        <label title={commit.files.slice(0, 20).join('\n')}>
          {!open && <input type="checkbox" checked={draft.selected.includes(commit.hash)} onChange={(e) => changeDraft(choose(draft, view.commits, [commit.hash], e.target.checked))} />}
          <span>{commit.subject || '(sem mensagem)'}</span>
        </label>
        {children.length > 0 && (
          <button className="small" aria-expanded={open} title={open ? 'Tratar o merge como um item só' : 'Escolher os commits deste merge um a um'} onClick={() => changeDraft(toggleMerge(draft, view.commits, commit.hash))}>
            {open ? 'Juntar' : `Abrir (${children.length})`}
          </button>
        )}
        {view.source && !inside && <span className={`release-from ${commit.incoming ? 'incoming' : ''}`}>{commit.incoming ? view.source.name : view.branch}</span>}
        <small title={commit.author}>
          {shortHash(commit.hash)} · {day(commit.date)}
        </small>
      </li>
      {open && [...children].reverse().map((c) => <Row key={c.hash} commit={c} draft={draft} view={view} inside />)}
    </>
  );
}

function Column({ title, commits, testId }: { title: string; commits: readonly ReleaseCommit[]; testId: string }): JSX.Element {
  return (
    <section aria-label={title} data-testid={testId}>
      <h3>
        {title} ({commits.length})
      </h3>
      <ul>{[...commits].reverse().map((c) => <li key={c.hash}>{c.subject}</li>)}</ul>
    </section>
  );
}

const keyOf = (s: GitSource): string => `${s.kind}:${s.name}`;

function Base({ view: { branch, current, branches } }: { view: ReleaseView }): JSX.Element | null {
  if (branches.length < 2 && branch === current) return null;
  return (
    <>
      <label className="field">
        <span>Branch da release</span>
        <select value={branch ?? ''} data-testid="release-base" onChange={(e) => void releaseFrom(e.target.value)}>
          {branches.map((b) => (
            <option key={b} value={b}>
              {b}
              {b === current && ' (aberta agora)'}
            </option>
          ))}
        </select>
      </label>
      {branch !== current && (
        <p className="release-hint" data-testid="release-apart">
          {current ? `Você continua em ${current}` : 'Sua pasta continua como está'}: se for preciso mudar arquivos de {branch}, isso é feito em uma pasta separada.
        </p>
      )}
    </>
  );
}

function Source({ view }: { view: ReleaseView }): JSX.Element | null {
  const { sources, source, hint, branch } = view;
  if (sources.length === 0) return null;
  const incoming = view.commits.filter((c) => c.incoming).length;
  const group = (label: string, kind: GitSource['kind']): JSX.Element | null => {
    const list = sources.filter((s) => s.kind === kind);
    return list.length === 0 ? null : (
      <optgroup label={label}>
        {list.map((s) => (
          <option key={keyOf(s)} value={keyOf(s)}>
            {s.name}
          </option>
        ))}
      </optgroup>
    );
  };
  return (
    <>
      <label className="field">
        <span>Trazer commits de</span>
        <select value={source ? keyOf(source) : ''} data-testid="release-source" onChange={(e) => void bringFrom(sources.find((s) => keyOf(s) === e.target.value) ?? null)}>
          <option value="">nenhuma outra branch: só {branch}</option>
          {group('Neste computador', 'branch')}
          {group('Nos remotos (como na última busca)', 'remote')}
        </select>
      </label>
      {source && incoming === 0 && <p className="release-hint">{source.name} não tem commits novos que faltem em {branch}.</p>}
      {hint && (
        <div className="release-hint" data-testid="release-hint">
          <GitMerge />
          <span>
            {hint.name} tem {hint.commits === 1 ? '1 commit que ainda não está' : `${hint.commits} commits que ainda não estão`} em {branch}.
          </span>
          <button className="small" onClick={() => void bringFrom({ kind: hint.kind, name: hint.name })}>
            Incluir
          </button>
        </div>
      )}
    </>
  );
}

export function CommitsPage({ view, draft, assembly: { selection } }: PageProps): JSX.Element {
  const { included, left, partial } = selection;
  const [query, setQuery] = useState('');
  const shown = useMemo(() => searchCommits(view.commits, query), [view.commits, query]);
  const searching = query.trim() !== '';
  // Buscando, os botões valem só para o que aparece na lista.
  const units = unitsOf(shown, draft.opened).map((c) => c.hash);
  const marked = units.filter((h) => draft.selected.includes(h)).length;
  const related = relatedCommits(view.commits, draft.opened, draft.selected);
  const all = (on: boolean): void => changeDraft(choose(draft, view.commits, units, on));
  const joins = view.source && included.some((c) => c.incoming);
  return (
    <>
      <Base view={view} />
      <Source view={view} />
      <p>Marque o que entra no código desta release. {partial ? <strong>Release parcial: só os marcados, sobre {view.last?.tag ?? 'o ponto de partida'}, em uma pasta separada.</strong> : joins ? `Com tudo marcado, ${view.source!.name} é juntada em ${view.branch}, e a release sai dela.` : `Com tudo marcado, ela sai de ${view.branch} como está.`}</p>
      {!view.last && (
        <label className="field">
          <span>Ponto de partida (nenhuma versão foi lançada ainda)</span>
          <select value={draft.start ?? ''} data-testid="release-start" onChange={(e) => void startFrom(e.target.value || null)}>
            <option value="">Desde o primeiro commit</option>
            {draft.start && <option value={draft.start}>Depois de {shortHash(draft.start)}</option>}
            {view.commits.filter((c) => !c.incoming).reverse().slice(1).map((c) => (
              <option key={c.hash} value={c.hash}>
                Depois de {shortHash(c.hash)} {c.subject.slice(0, 80)}
              </option>
            ))}
          </select>
        </label>
      )}
      <div className="release-columns">
        <div>
          <div className="release-tools">
            <input type="search" value={query} placeholder="Buscar por mensagem, autor, arquivo ou hash" aria-label="Buscar commits" data-testid="release-search" onChange={(e) => setQuery(e.target.value)} />
            <button className="small" disabled={marked === units.length} onClick={() => all(true)}>
              {searching ? 'Marcar os achados' : 'Marcar todos'}
            </button>
            <button className="small" disabled={marked === 0} onClick={() => all(false)}>
              {searching ? 'Desmarcar os achados' : 'Desmarcar todos'}
            </button>
          </div>
          {searching && (
            <small role="status" data-testid="release-found">
              {shown.length === 0 ? 'Nenhum commit com esse texto.' : `Mostrando ${shown.length} de ${view.commits.length}. Os outros continuam marcados ou desmarcados como estavam.`}
            </small>
          )}
          <ul className="release-commits" aria-label="Commits ainda não lançados, do mais novo ao mais antigo">
            {[...shown].reverse().map((c) => (
              <Row key={c.hash} commit={c} draft={draft} view={view} />
            ))}
          </ul>
        </div>
        <div className="release-result">
          <Column title="Entra" commits={included} testId="release-included" />
          <Column title="Fica para depois" commits={left} testId="release-left" />
        </div>
      </div>
      {view.truncated && <small>Há mais commits do que os mostrados; eles também entram.</small>}
      {related.length > 0 && (
        <section className="release-related" aria-label="Commits que podem depender de outros" data-testid="release-related">
          <p className="git-warning"><TriangleAlert className="inline-icon" /> Estes commits mexem nos mesmos arquivos de outros que ficaram de fora, e podem depender deles.</p>
          <ul>
            {related.slice(0, WARNINGS_SHOWN).map(({ commit, missing, files }) => (
              <li key={commit.hash + missing.hash}>
                <span>
                  “{commit.subject}” entra e “{missing.subject}” não: {files.slice(0, 3).join(', ')}
                  {files.length > 3 && ` e mais ${files.length - 3}`}
                </span>
                <button className="small" onClick={() => changeDraft(choose(draft, view.commits, [missing.hash], true))}>
                  Incluir também
                </button>
              </li>
            ))}
          </ul>
          {related.length > WARNINGS_SHOWN && <small>… e mais {related.length - WARNINGS_SHOWN}.</small>}
        </section>
      )}
    </>
  );
}
