import { amendCommit, cancelGit, commit, copyText, loadDiff, selectRow, setAmend, shortHash } from '../../git';
import { useStore } from '../../store';
import { ActionButton } from './ActionButton';
import { ChangedFiles, TYPE_LETTERS } from './ChangedFiles';
import { Conflicts } from './Conflicts';
import { useVirtualRows } from './use-virtual';

const ROW = 24;
const date = new Intl.DateTimeFormat('pt-BR', { dateStyle: 'medium', timeStyle: 'short' });
function CommitBox({ tabKey }: { tabKey: string }): JSX.Element {
  const message = useStore((s) => s.gitPanels[tabKey]!.message);
  const running = useStore((s) => s.gitPanels[tabKey]!.running);
  const status = useStore((s) => s.gitPanels[tabKey]!.snapshot!.status);
  const staged = status.files.filter((f) => f.group === 'staged').length;
  const amend = useStore((s) => s.gitPanels[tabKey]!.amend);
  const reason = status.files.some((f) => f.group === 'conflict')
    ? 'Resolva os conflitos antes do commit'
    : !amend && staged === 0 && status.ongoing !== 'merge'
      ? 'Prepare ao menos um arquivo'
      : !message.trim()
        ? 'Escreva a mensagem'
        : null;
  const committing = running?.action.type === 'commit' || running?.action.type === 'amend';
  const submit = (): void => void (amend ? amendCommit(tabKey) : commit(tabKey));
  return (
    <div className="git-commit-box">
      <textarea
        aria-label="Mensagem do commit"
        placeholder="Mensagem do commit (Ctrl+Enter confirma)"
        rows={2}
        disabled={amend?.loading}
        value={message}
        data-testid="git-message"
        onChange={(e) => useStore.getState().updateGit(tabKey, { message: e.target.value })}
        onKeyDown={(e) => {
          if (e.key !== 'Enter' || !(e.ctrlKey || e.metaKey) || reason || running) return;
          e.preventDefault();
          submit();
        }}
      />
      <div className="git-commit-actions">
        <ActionButton tabKey={tabKey} className="primary" disabled={!!reason || !!running} title={reason ?? (amend ? 'Refazer o último commit com esta mensagem e os arquivos preparados' : 'Criar o commit com os arquivos preparados')} testId="git-commit-button" action={() => (amend ? { type: 'amend', message, head: amend.head } : { type: 'commit', message })} onRun={submit}>
          {committing ? 'Fazendo o commit…' : `${amend ? 'Corrigir commit…' : 'Commit'}${staged > 0 ? ` (${staged})` : ''}`}
        </ActionButton>
        {committing && <button onClick={() => cancelGit(tabKey)}>Cancelar</button>}
        {reason && <small>{reason}</small>}
        <span className="spacer" />
        <button className="small" disabled={!!running || status.files.length === 0 || !status.head} title="Guardar as alterações em um stash (git stash push)" data-testid="git-stash-button" onClick={() => useStore.getState().updateGit(tabKey, { form: { kind: 'stash' } })}>
          Guardar…
        </button>
        <label className="git-amend" title="Muda a mensagem do último commit ou acrescenta a ele o que está preparado (git commit --amend)">
          <input type="checkbox" checked={!!amend} disabled={!!running || !status.head || !!status.ongoing} onChange={(e) => void setAmend(tabKey, e.target.checked)} /> Corrigir o último
        </label>
      </div>
    </div>
  );
}

function LocalChanges({ tabKey }: { tabKey: string }): JSX.Element {
  const conflicts = useStore((s) => s.gitPanels[tabKey]!.snapshot!.status.files.some((f) => f.group === 'conflict'));
  return (
    <section className="git-local" aria-label="Alterações locais">
      <Conflicts tabKey={tabKey} />
      <ChangedFiles tabKey={tabKey} />
      {/* Com conflitos não há commit a fazer: o espaço é da lista deles. */}
      {!conflicts && <CommitBox tabKey={tabKey} />}
    </section>
  );
}

function CommitDetails({ tabKey }: { tabKey: string }): JSX.Element {
  const details = useStore((s) => s.gitPanels[tabKey]!.details);
  const selected = useStore((s) => s.gitPanels[tabKey]!.selected);
  const file = useStore((s) => s.gitPanels[tabKey]!.file);
  const files = details?.files ?? [];
  const { ref, first, last, onScroll, reveal } = useVirtualRows(files.length, ROW);
  const open = (index: number): void => {
    const f = files[index];
    if (!f) return;
    reveal(index);
    void loadDiff(tabKey, { kind: 'commit', hash: f.commit ?? selected, path: f.path }, false);
  };
  const at = files.findIndex((f) => f.path === file?.path);
  return (
    <section className="git-local" aria-label="Detalhes do commit" data-testid="git-details">
      {details ? (
        <div className="git-details-head">
          <pre data-testid="git-details-message">{details.message}</pre>
          <small>
            {details.author} &lt;{details.email}&gt; · {date.format(details.date * 1000)} ·{' '}
            <button className="link" title="Copiar o hash completo" onClick={() => copyText(details.hash)}>
              {shortHash(details.hash)}
            </button>
          </small>
          <small>
            {details.stash ? 'Guardado em ' : details.parents.length > 1 ? 'Merge de ' : details.parents.length === 1 ? 'Pai: ' : 'Primeiro commit. '}
            {details.parents.map((p) => (
              <button key={p} className="link" title="Ir para o commit pai" onClick={() => void selectRow(tabKey, p)}>
                {shortHash(p)}
              </button>
            ))}{' '}
            · {files.length}
            {details.truncated ? '+' : ''} arquivo(s){details.parents.length > 1 ? ' em relação ao primeiro pai' : ''}
          </small>
        </div>
      ) : (
        <p className="git-empty">Lendo…</p>
      )}
      <div
        ref={ref}
        className="git-files"
        role="listbox"
        tabIndex={0}
        aria-label="Arquivos do commit"
        onScroll={onScroll}
        onKeyDown={(e) => {
          if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
          e.preventDefault();
          open(Math.max(0, Math.min(files.length - 1, at + (e.key === 'ArrowDown' ? 1 : -1))));
        }}
      >
        <div style={{ height: files.length * ROW, position: 'relative' }}>
          {files.slice(first, last).map((f, i) => {
            const name = f.oldPath ? `${f.oldPath} → ${f.path}` : f.path;
            return (
              <div key={f.path} role="option" aria-selected={first + i === at} className={`git-file ${first + i === at ? 'selected' : ''}`} style={{ top: (first + i) * ROW, height: ROW }} title={name} data-testid="git-file-commit" onClick={() => open(first + i)}>
                <span className={`git-type ${f.type}`}>{TYPE_LETTERS[f.type][0]}</span>
                <span className="git-path">{name}</span>
              </div>
            );
          })}
        </div>
      </div>
    </section>
  );
}

/** Coluna da direita: o que está selecionado no grafo. */
export function Details({ tabKey, local }: { tabKey: string; local: boolean }): JSX.Element {
  return local ? <LocalChanges tabKey={tabKey} /> : <CommitDetails tabKey={tabKey} />;
}
