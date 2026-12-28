import { Minus, Plus, Undo2 } from 'lucide-react';
import { useMemo } from 'react';
import type { DiffLine } from '@shared/git/types';
import { formatBytes } from '@shared/tunnels';
import type { GitAction } from '@shared/git/actions';
import { confirmAction, loadDiff, runGit } from '../../git';
import { useStore } from '../../store';
import { ActionButton } from './ActionButton';
import { useVirtualRows } from './use-virtual';

const ROW = 20;
/** Uma linha minificada de megabytes travaria a página. */
const MAX_CHARS = 2000;
const SIGNS: Record<DiffLine['type'], string> = { add: '+', del: '-', context: ' ', note: '\\' };

type Row = { heading: string; hunk: number } | DiffLine;

/** Botões de um trecho. Só existem quando o trecho pode ser usado sozinho (`diffId`). */
function HunkActions({ tabKey, path, staged, hunk, diffId }: { tabKey: string; path: string; staged: boolean; hunk: number; diffId: string }): JSX.Element {
  const busy = useStore((s) => !!s.gitPanels[tabKey]!.running);
  const action = (type: 'stageHunk' | 'unstageHunk' | 'discardHunk'): GitAction => ({ type, path, hunk, diffId });
  const button = (type: 'stageHunk' | 'unstageHunk', label: JSX.Element, title: string): JSX.Element => (
    <ActionButton tabKey={tabKey} disabled={busy} title={title} ariaLabel={`${title} ${hunk + 1}`} action={() => action(type)} onRun={() => void runGit(tabKey, action(type))}>
      {label}
    </ActionButton>
  );
  return (
    <span className="git-hunk-actions">
      {staged ? (
        button('unstageHunk', <><Minus /> trecho</>, 'Desfazer o preparo do trecho')
      ) : (
        <>
          {button('stageHunk', <><Plus /> trecho</>, 'Preparar o trecho')}
          <button
            className="icon"
            disabled={busy}
            title="Descartar o trecho…"
            aria-label={`Descartar o trecho ${hunk + 1}`}
            onClick={() =>
              void confirmAction(tabKey, action('discardHunk'), {
                title: 'Descartar trecho',
                message: `O trecho ${hunk + 1} de ${path} volta ao que está preparado ou no último commit. O que você escreveu nele será perdido e não pode ser recuperado.`,
                confirm: 'Descartar',
              })
            }
          >
            <Undo2 />
          </button>
        </>
      )}
    </span>
  );
}

function Lines({ rows, actions }: { rows: Row[]; actions: (hunk: number) => JSX.Element | null }): JSX.Element {
  const { ref, first, last, onScroll } = useVirtualRows(rows.length, ROW);
  const longest = useMemo(() => rows.reduce((max, r) => Math.max(max, 'text' in r ? Math.min(MAX_CHARS, r.text.length + 3 * (r.text.match(/\t/g)?.length ?? 0)) : 0), 0), [rows]);
  return (
    <div className="git-diff-lines" ref={ref} onScroll={onScroll} tabIndex={0} aria-label="Alterações do arquivo" data-testid="git-diff">
      <div style={{ height: rows.length * ROW, minWidth: `calc(${longest + 4}ch + 100px)`, position: 'relative' }}>
        {rows.slice(first, last).map((r, i) => {
          const style = { top: (first + i) * ROW };
          if (!('text' in r))
            return (
              <div key={first + i} className="git-line hunk" style={style}>
                {actions(r.hunk)}
                {r.heading}
              </div>
            );
          return (
            <div key={first + i} className={`git-line ${r.type}`} style={style} data-testid={`diff-${r.type}`}>
              <span className="git-num">{r.oldLine}</span>
              <span className="git-num">{r.newLine}</span>
              <span className="git-sign">{SIGNS[r.type]}</span>
              <span>{r.text.length > MAX_CHARS ? `${r.text.slice(0, MAX_CHARS)}…` : r.text}</span>
            </div>
          );
        })}
      </div>
    </div>
  );
}

/** Diff do arquivo selecionado. */
export function DiffView({ tabKey }: { tabKey: string }): JSX.Element {
  const file = useStore((s) => s.gitPanels[tabKey]!.file);
  const diff = useStore((s) => s.gitPanels[tabKey]!.diff);
  const rows = useMemo<Row[]>(() => (diff?.kind === 'text' ? diff.hunks.flatMap((h, hunk): Row[] => [{ hunk, heading: `@@ linha ${h.newStart} @@ ${h.heading}` }, ...h.lines]) : []), [diff]);
  const diffId = diff?.kind === 'text' ? diff.id : null;
  if (!file) return <div className="git-diff git-empty">Selecione um arquivo para ver as alterações.</div>;
  return (
    <section className="git-diff" aria-label={`Diff de ${file.path}`}>
      <header title={file.path}>
        <span className="git-path">{file.path}</span>
        {(file.kind === 'commit' || file.group !== 'untracked') &&
          (['file', 'blame'] as const).map((kind) => (
            <button key={kind} className="small" title={kind === 'file' ? 'Commits que mudaram este arquivo' : 'Quem escreveu cada linha'} onClick={() => useStore.getState().updateGit(tabKey, { view: { kind, path: file.path, hash: file.kind === 'commit' ? file.hash : null } })}>
              {kind === 'file' ? 'Histórico' : 'Autoria'}
            </button>
          ))}
      </header>
      {!diff && <p className="git-empty">Lendo…</p>}
      {diff?.kind === 'binary' && <p className="git-empty">Arquivo binário: não há texto para comparar.</p>}
      {diff?.kind === 'error' && <p className="git-empty field-error">{diff.message}</p>}
      {diff?.kind === 'tooLarge' && (
        <div className="git-empty" data-testid="git-diff-large">
          <p>
            Diff muito grande: {formatBytes(diff.bytes)}
            {diff.lines > 0 && `, ${diff.lines.toLocaleString('pt-BR')} linhas`}.
          </p>
          {diff.forced ? <p>Grande demais para o painel. Use a linha de comando.</p> : <button onClick={() => void loadDiff(tabKey, file, true)}>Mostrar mesmo assim</button>}
        </div>
      )}
      {diff?.kind === 'text' && (rows.length > 0 ? <Lines key={JSON.stringify(file)} rows={rows} actions={(hunk) => (diffId && file.kind === 'local' ? <HunkActions tabKey={tabKey} path={file.path} staged={file.group === 'staged'} hunk={hunk} diffId={diffId} /> : null)} /> : <p className="git-empty">Sem mudança no conteúdo (só nome, permissões ou arquivo vazio).</p>)}
    </section>
  );
}
