import { ArrowLeft } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import type { GitBlame, GitFound, GitInquiryResult, GitQuery } from '@shared/git/inquiry';
import { api } from '../../api';
import { copyText, errorText, selectRow, shortHash } from '../../git';
import { replay } from '../../git-history';
import { useStore } from '../../store';
import type { GitInquiryView } from '../../store/git-slice';
import { ContextMenu, menuAt, type MenuAt } from '../ContextMenu';
import { useVirtualRows } from './use-virtual';
import { DropdownMenuItem } from '../ui/dropdown-menu';
import { CommandLabel } from './CommandLabel';

const ROW = 26;
const BLAME_ROW = 20;
const date = new Intl.DateTimeFormat('pt-BR', { dateStyle: 'short', timeStyle: 'short' });
const day = new Intl.DateTimeFormat('pt-BR', { dateStyle: 'short' });
const BY = [
  ['message', 'Mensagem'],
  ['author', 'Autor'],
  ['file', 'Arquivo'],
  ['content', 'Conteúdo'],
] as const;
type Search = Extract<GitQuery, { kind: 'search' }>;

const show = (tabKey: string, view: GitInquiryView | null): void => useStore.getState().updateGit(tabKey, { view });

/** Resposta mais recente do main; a de um pedido anterior é descartada. */
export function useAnswer<T>(ask: () => Promise<T>, deps: unknown[]): T | { ok: false; message: string } | null {
  const [answer, setAnswer] = useState<T | { ok: false; message: string } | null>(null);
  useEffect(() => {
    let gone = false;
    ask()
      .then((r) => !gone && setAnswer(r))
      .catch((err) => !gone && setAnswer({ ok: false, message: errorText(err) }));
    return () => {
      gone = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
  return answer;
}

export function FoundList({ tabKey, query }: { tabKey: string; query: GitQuery }): JSX.Element {
  const panelId = useStore((s) => s.gitPanels[tabKey]!.panelId)!;
  // O histórico muda com as operações; uma pesquisa já feita fica como está.
  const refs = useStore((s) => (query.kind === 'search' ? null : s.gitPanels[tabKey]!.snapshot!.refs));
  const answer = useAnswer<GitInquiryResult>(() => api.invoke('git:query', { panelId, query }), [panelId, JSON.stringify(query), refs]);
  const selected = useStore((s) => s.gitPanels[tabKey]!.selected);
  const status = useStore((s) => s.gitPanels[tabKey]!.snapshot!.status);
  const busy = useStore((s) => !!s.gitPanels[tabKey]!.running);
  const [menu, setMenu] = useState<{ at: MenuAt; commit: GitFound } | null>(null);
  const found = answer?.ok ? answer.found : [];
  const [at, setAt] = useState(-1);
  const { ref, first, last, onScroll, reveal } = useVirtualRows(found.length, ROW);
  if (!answer) return <p className="git-empty">Procurando…</p>;
  if (!answer.ok) return <p className="git-empty field-error">{answer.message}</p>;
  if (found.length === 0) return <p className="git-empty">Nada encontrado.</p>;
  const open = (index: number): void => {
    const f = found[index];
    if (!f) return;
    setAt(index);
    reveal(index);
    void selectRow(tabKey, f.hash, f.path);
  };
  const item = (label: string, run: () => void, disabled = false, command?: string): JSX.Element => (
    <DropdownMenuItem
      disabled={disabled}
      onSelect={() => {
        setMenu(null);
        run();
      }}
    >
      <CommandLabel label={label} command={command} />
    </DropdownMenuItem>
  );
  const form = (kind: 'branch' | 'tag', start: string): void => useStore.getState().updateGit(tabKey, { form: { kind, start } });
  return (
    <>
      <div
        ref={ref}
        className="git-found"
        role="listbox"
        tabIndex={0}
        aria-label="Commits encontrados"
        onScroll={onScroll}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown' || e.key === 'ArrowUp') open(Math.max(0, Math.min(found.length - 1, at + (e.key === 'ArrowDown' ? 1 : -1))));
          else if ((e.key === 'Enter' || e.key === 'ContextMenu') && found[at]) {
            const box = e.currentTarget.getBoundingClientRect();
            setMenu({ commit: found[at]!, at: menuAt({ clientX: box.left + 24, clientY: box.top + (at + 1) * ROW - e.currentTarget.scrollTop }) });
          } else return;
          e.preventDefault();
        }}
      >
        <div style={{ height: found.length * ROW, position: 'relative' }}>
          {found.slice(first, last).map((f, i) => (
            <div
              key={first + i}
              role="option"
              aria-selected={first + i === at}
              className={`git-commit ${first + i === at && f.hash === selected ? 'selected' : ''}`}
              style={{ top: (first + i) * ROW, height: ROW }}
              title={[f.note, f.subject, f.path].filter(Boolean).join('\n')}
              data-testid="git-found"
              onClick={() => open(first + i)}
              onContextMenu={(e) => {
                e.preventDefault();
                open(first + i);
                setMenu({ commit: f, at: menuAt(e) });
              }}
            >
              <code>{shortHash(f.hash)}</code>
              {f.lost && (
                <span className="git-ref tag" title="Nenhuma branch ou tag tem este commit. Crie uma branch nele para não perdê-lo.">
                  fora das branches
                </span>
              )}
              <span className="git-subject">{f.note ? `${f.note} — ${f.subject}` : f.subject}</span>
              <span className="git-author">{f.author}</span>
              <time className="git-date">{date.format(f.date * 1000)}</time>
            </div>
          ))}
        </div>
      </div>
      {answer.more && <small className="git-empty">Só os {found.length} mais novos aparecem.</small>}
      {menu && (
        <ContextMenu at={menu.at} onClose={() => setMenu(null)} testId="git-found-menu">
          {item('Criar branch aqui…', () => form('branch', menu.commit.hash), busy, 'branch')}
          {item('Criar tag aqui…', () => form('tag', menu.commit.hash), busy, 'tag')}
          {item(`Copiar para ${status.branch ?? 'o commit atual'}…`, () => void replay(tabKey, 'cherryPick', [menu.commit]), busy || !!status.ongoing || menu.commit.hash === status.head, 'cherry-pick')}
          {menu.commit.path && item('Autoria neste commit', () => show(tabKey, { kind: 'blame', path: menu.commit.path!, hash: menu.commit.hash }), false, 'blame')}
          {item(`Copiar hash (${shortHash(menu.commit.hash)})`, () => copyText(menu.commit.hash))}
        </ContextMenu>
      )}
    </>
  );
}

function SearchBox({ tabKey }: { tabKey: string }): JSX.Element {
  const [by, setBy] = useState<Search['by']>('message');
  const [text, setText] = useState('');
  const [query, setQuery] = useState<Search | null>(null);
  return (
    <>
      <form
        className="git-search"
        onSubmit={(e) => {
          e.preventDefault();
          if (text.trim()) setQuery({ kind: 'search', by, text });
        }}
      >
        <select aria-label="Procurar por" value={by} onChange={(e) => setBy(e.target.value as Search['by'])}>
          {BY.map(([id, label]) => (
            <option key={id} value={id}>
              {label}
            </option>
          ))}
        </select>
        <input autoFocus type="search" aria-label="Texto a procurar" placeholder={by === 'content' ? 'Trecho acrescentado ou removido (diferencia maiúsculas)' : by === 'file' ? 'Parte do nome ou da pasta' : 'Texto a procurar'} value={text} onChange={(e) => setText(e.target.value)} />
        <button className="primary" disabled={!text.trim()}>
          Procurar
        </button>
      </form>
      {query ? <FoundList key={JSON.stringify(query)} tabKey={tabKey} query={query} /> : <p className="git-empty">Procura em todas as branches e tags.</p>}
    </>
  );
}

function BlameLines({ tabKey, blame }: { tabKey: string; blame: Extract<GitBlame, { ok: true }> }): JSX.Element {
  const selected = useStore((s) => s.gitPanels[tabKey]!.selected);
  const { commits, lines } = blame;
  const { ref, first, last, onScroll } = useVirtualRows(lines.length, BLAME_ROW);
  const longest = useMemo(() => lines.reduce((max, l) => Math.max(max, Math.min(2000, l.text.length)), 0), [lines]);
  return (
    <div className="git-blame" ref={ref} onScroll={onScroll} tabIndex={0} aria-label="Autoria por linha">
      <div style={{ height: lines.length * BLAME_ROW, minWidth: `calc(${longest + 4}ch + 300px)`, position: 'relative' }}>
        {lines.slice(first, last).map((line, i) => {
          const at = first + i;
          const c = commits[line.commit]!;
          // Linhas seguidas do mesmo commit mostram os dados só na primeira (ou na primeira visível).
          const starts = i === 0 || lines[at - 1]?.commit !== line.commit;
          return (
            <div key={at} className={`git-blame-line ${starts ? 'starts' : ''} ${c.hash === selected ? 'selected' : ''}`} style={{ top: at * BLAME_ROW }} data-testid="git-blame-line">
              <button disabled={!c.hash} title={c.hash ? `${shortHash(c.hash)} ${c.subject}\n${c.author}, ${date.format(c.date * 1000)}` : 'Ainda não está em nenhum commit'} onClick={() => c.hash && void selectRow(tabKey, c.hash, c.path)}>
                {starts && (c.hash ? `${day.format(c.date * 1000)} ${c.author}` : 'não commitada')}
              </button>
              <span className="git-num">{at + 1}</span>
              <span>{line.text.slice(0, 2000)}</span>
            </div>
          );
        })}
      </div>
    </div>
  );
}

function Blame({ tabKey, path, hash }: { tabKey: string; path: string; hash: string | null }): JSX.Element {
  const panelId = useStore((s) => s.gitPanels[tabKey]!.panelId)!;
  const status = useStore((s) => (hash ? null : s.gitPanels[tabKey]!.snapshot!.status));
  const blame = useAnswer<GitBlame>(() => api.invoke('git:blame', { panelId, path, hash }), [panelId, path, hash, status]);
  if (!blame) return <p className="git-empty">Lendo…</p>;
  if (!blame.ok) return <p className="git-empty field-error">{blame.message}</p>;
  return blame.lines.length > 0 ? <BlameLines tabKey={tabKey} blame={blame} /> : <p className="git-empty">Arquivo vazio.</p>;
}

/** Investigação, no lugar do grafo: pesquisa, reflog, histórico de um arquivo e autoria. */
export function Inquiry({ tabKey, view }: { tabKey: string; view: GitInquiryView }): JSX.Element {
  const tab = (kind: 'search' | 'reflog', label: string): JSX.Element => (
    <button className="small" aria-pressed={view.kind === kind} onClick={() => show(tabKey, { kind })}>
      {label}
    </button>
  );
  return (
    <section className="git-inquiry" aria-label="Investigar o histórico" data-testid="git-inquiry">
      <header>
        <button className="small" title="Voltar ao grafo" onClick={() => show(tabKey, null)}>
          <ArrowLeft /> Grafo
        </button>
        {tab('search', 'Pesquisar')}
        {tab('reflog', 'Reflog')}
        {(view.kind === 'file' || view.kind === 'blame') && (
          <>
            <strong className="git-path" title={view.path}>
              {view.kind === 'file' ? 'Histórico' : 'Autoria'} de {view.path}
              {view.hash ? ` em ${shortHash(view.hash)}` : ''}
            </strong>
            <button className="small" onClick={() => show(tabKey, { ...view, kind: view.kind === 'file' ? 'blame' : 'file' })}>
              {view.kind === 'file' ? 'Ver autoria' : 'Ver histórico'}
            </button>
          </>
        )}
      </header>
      {view.kind === 'search' && <SearchBox tabKey={tabKey} />}
      {view.kind === 'reflog' && (
        <>
          <small>Por onde o commit atual passou neste computador. Um commit fora das branches pode ser recuperado: botão direito, Criar branch aqui.</small>
          <FoundList tabKey={tabKey} query={{ kind: 'reflog' }} />
        </>
      )}
      {view.kind === 'file' && <FoundList key={`${view.path} ${view.hash}`} tabKey={tabKey} query={{ kind: 'file', path: view.path, hash: view.hash }} />}
      {view.kind === 'blame' && <Blame key={`${view.path} ${view.hash}`} tabKey={tabKey} path={view.path} hash={view.hash} />}
    </section>
  );
}
