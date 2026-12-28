import { useEffect, useMemo, useRef, useState } from 'react';
import type { CleanItem, CleanList } from '@shared/git/repos';
import { api } from '../../api';
import { errorText, runGit } from '../../git';
import { useStore } from '../../store';
import { useArmedAfterKeyup, useBlockUnarmedKeys } from '../use-armed';
import { useVirtualRows } from './use-virtual';

const ROW = 26;

function size(bytes: number): string {
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  const at = Math.min(units.length - 1, Math.floor(Math.log2(Math.max(1, bytes)) / 10));
  return `${(bytes / 1024 ** at).toLocaleString('pt-BR', { maximumFractionDigits: at === 0 ? 0 : 1 })} ${units[at]}`;
}
const sizeOf = (item: Pick<CleanItem, 'bytes' | 'partial'>): string => `${item.partial ? 'mais de ' : ''}${size(item.bytes)}`;

function Body({ tabKey }: { tabKey: string }): JSX.Element {
  const panelId = useStore((s) => s.gitPanels[tabKey]?.panelId);
  const [ignored, setIgnored] = useState(false);
  const [list, setList] = useState<CleanList | null>(null);
  const [error, setError] = useState<string | null>(null);
  /** Nada começa marcado: um arquivo novo pode ser trabalho ainda não commitado. */
  const [chosen, setChosen] = useState<ReadonlySet<string>>(new Set());
  const cancel = useRef<HTMLButtonElement>(null);
  const armed = useArmedAfterKeyup(true);
  useBlockUnarmedKeys(true, armed);
  const close = (): void => useStore.setState({ gitClean: null });

  useEffect(() => {
    cancel.current?.focus();
    const onKey = (e: KeyboardEvent): void => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      e.stopPropagation();
      useStore.setState({ gitClean: null });
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, []);
  useEffect(() => {
    if (!panelId) return;
    let gone = false;
    setList(null);
    api
      .invoke('git:cleanList', { panelId, ignored })
      .then((r) => {
        if (gone) return;
        setList(r);
        // O que saiu da lista não pode ser removido sem ser visto.
        setChosen((c) => new Set(r.items.map((i) => i.path).filter((p) => c.has(p))));
      })
      .catch((err) => !gone && setError(errorText(err)));
    return () => {
      gone = true;
    };
  }, [panelId, ignored]);

  const items = useMemo(() => list?.items ?? [], [list]);
  const picked = items.filter((i) => chosen.has(i.path));
  const fresh = items.filter((i) => !i.ignored);
  const total = { bytes: picked.reduce((sum, i) => sum + i.bytes, 0), partial: picked.some((i) => i.partial) };
  const { ref, first, last, onScroll } = useVirtualRows(items.length, ROW);
  const toggle = (path: string): void => {
    const next = new Set(chosen);
    if (!next.delete(path)) next.add(path);
    setChosen(next);
  };
  return (
    <div className="modal-backdrop">
      <div className="modal git-choice" role="dialog" aria-modal="true" aria-labelledby="git-clean-title" data-testid="git-clean">
        <h2 id="git-clean-title">Limpar arquivos</h2>
        <p>Marque o que remover. {list?.permanent ? 'Aqui não há Lixeira: a exclusão é definitiva.' : 'Os itens vão para a Lixeira, de onde podem ser recuperados.'}</p>
        <div className="git-clean-options">
          <label>
            <input type="checkbox" checked={ignored} onChange={(e) => setIgnored(e.target.checked)} /> Mostrar os ignorados pelo .gitignore
          </label>
          <button className="small" disabled={fresh.length === 0} onClick={() => setChosen(new Set([...chosen, ...fresh.map((i) => i.path)]))}>
            Marcar todos os novos
          </button>
          <button className="small" disabled={chosen.size === 0} onClick={() => setChosen(new Set())}>
            Desmarcar tudo
          </button>
        </div>
        {error ? (
          <p className="field-error">{error}</p>
        ) : (
          <div ref={ref} className="git-clean-list" onScroll={onScroll} aria-label="Arquivos que podem ser removidos" role="group">
            {!list && <p className="git-empty">Medindo os arquivos…</p>}
            {list && items.length === 0 && <p className="git-empty">Nada para limpar.</p>}
            <div style={{ height: items.length * ROW, position: 'relative' }}>
              {items.slice(first, last).map((item, i) => (
                <label key={item.path} className="git-file" style={{ top: (first + i) * ROW, height: ROW }} title={item.path} data-testid="git-clean-item">
                  <input type="checkbox" checked={chosen.has(item.path)} onChange={() => toggle(item.path)} />
                  <span className="git-path">{item.path}</span>
                  {item.repo && (
                    <span className="git-ref tag" title="Há outro repositório Git dentro desta pasta, com histórico próprio">
                      contém repositório
                    </span>
                  )}
                  {item.ignored && <small>ignorado</small>}
                  <span className="git-date">{sizeOf(item)}</span>
                </label>
              ))}
            </div>
          </div>
        )}
        {list?.truncated && <small>Só os primeiros {items.length} aparecem.</small>}
        {picked.some((i) => i.repo) && <p className="git-warning">⚠ Há um repositório Git entre os marcados. Confira se o histórico dele existe em outro lugar.</p>}
        <div className="modal-actions">
          <button ref={cancel} onClick={close}>
            Cancelar
          </button>
          <button
            className="danger"
            disabled={picked.length === 0}
            onClick={() => {
              close();
              void runGit(tabKey, { type: 'clean', paths: picked.map((i) => i.path) });
            }}
          >
            {list?.permanent ? 'Excluir' : 'Mover para a Lixeira'}
            {picked.length > 0 && ` (${picked.length}, ${sizeOf(total)})`}
          </button>
        </div>
      </div>
    </div>
  );
}

/** Escolha dos arquivos novos e ignorados a remover. */
export function CleanDialog(): JSX.Element | null {
  const clean = useStore((s) => s.gitClean);
  return clean && <Body tabKey={clean.key} />;
}
