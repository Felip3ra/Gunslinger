import { CloudDownload, FolderOpen, GitBranch, SquareTerminal, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { RecentRepoStatus } from '@shared/repos';
import { api } from '../api';
import { askClone } from '../git-repos';
import { forgetRepo, loadRecentRepos, openRepo } from '../home';
import { hasModalOpen, useStore, type Tab } from '../store';
import { openTab } from '../tabs';
import { PaneButtons } from './PaneButtons';

function Status({ status }: { status: RecentRepoStatus | undefined }): JSX.Element {
  if (!status) return <span className="home-state">Lendo…</span>;
  if (status.state === 'missing') return <span className="home-state">Pasta não encontrada</span>;
  if (status.state === 'unknown') return <span className="home-state">O Git não respondeu</span>;
  return (
    <>
      <span className="home-branch">
        <GitBranch /> {status.branch ?? status.sha ?? 'sem commits'}
      </span>
      <span className={`home-state ${status.dirty ? 'dirty' : ''}`}>{status.partial ? '' : status.dirty ? 'Alterações sem commit' : 'Tudo commitado'}</span>
    </>
  );
}

/** Tela inicial: os repositórios recentes, cada um a um clique do terminal com o Git. */
export function HomePane({ tab, active, highlight }: { tab: Tab; active: boolean; highlight: boolean }): JSX.Element {
  const repos = useStore((s) => s.recentRepos);
  const statuses = useStore((s) => s.repoStatuses);
  const [query, setQuery] = useState('');
  const [opening, setOpening] = useState(false);
  const search = useRef<HTMLInputElement>(null);
  const loaded = repos !== null;
  useEffect(() => {
    if (!active) return;
    void loadRecentRepos();
    const refresh = (): void => void loadRecentRepos();
    window.addEventListener('focus', refresh);
    return () => window.removeEventListener('focus', refresh);
  }, [active]);
  useEffect(() => {
    if (active && loaded && !hasModalOpen(useStore.getState())) search.current?.focus();
  }, [active, loaded]);

  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const shown = (repos ?? []).filter((r) => words.every((w) => r.path.toLowerCase().includes(w)));
  const open = async (path: string): Promise<void> => {
    if (opening) return;
    setOpening(true);
    await openRepo(path, tab.key).finally(() => setOpening(false));
  };
  const first = shown.find((r) => statuses[r.path]?.state !== 'missing');
  return (
    <div className={`terminal-pane git-pane home-pane ${highlight ? 'focused' : ''}`} data-testid="home-pane" onMouseDown={() => !active && useStore.getState().activate(tab.key)}>
      <PaneButtons tabKey={tab.key} name="a tela inicial" floating />
      <div className="home">
        <h1>Repositórios recentes</h1>
        <div className="home-actions">
          <button onClick={() => void openTab()}>
            <SquareTerminal /> Novo terminal
          </button>
          <button
            onClick={async () => {
              const path = await api.invoke('projects:pickFolder');
              if (path) await open(path);
            }}
          >
            <FolderOpen /> Abrir pasta…
          </button>
          <button onClick={() => askClone()}>
            <CloudDownload /> Clonar…
          </button>
        </div>
        {repos && repos.length > 0 && (
          <input
            ref={search}
            type="search"
            value={query}
            placeholder="Buscar pelo nome ou pela pasta"
            aria-label="Buscar repositório"
            data-testid="home-search"
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && first && void open(first.path)}
          />
        )}
        {repos?.length === 0 && <p className="git-empty">Nenhum ainda. Entre na pasta de um repositório pelo terminal ou abra uma pasta, e ela aparece aqui.</p>}
        {repos && repos.length > 0 && shown.length === 0 && <p className="git-empty">Nenhum repositório com “{query}”.</p>}
        <ul className="home-list">
          {shown.map((r) => {
            const missing = statuses[r.path]?.state === 'missing';
            return (
              <li key={r.path}>
                <button className="home-repo" disabled={missing || opening} title={missing ? undefined : 'Abrir com terminal e Git'} data-testid="home-repo" onClick={() => void open(r.path)}>
                  <span className="home-name">
                    <strong>{r.name}</strong>
                    <small>{r.folder}</small>
                  </span>
                  <Status status={statuses[r.path]} />
                </button>
                <button className="icon" title="Tirar da lista (a pasta continua no computador)" aria-label={`Tirar ${r.name} da lista`} onClick={() => void forgetRepo(r.path)}>
                  <X />
                </button>
              </li>
            );
          })}
        </ul>
      </div>
    </div>
  );
}
