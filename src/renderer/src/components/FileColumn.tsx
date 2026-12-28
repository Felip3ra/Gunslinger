import { ArrowLeft, ArrowUp, ChevronDown, ChevronUp, Download, File, Folder, Link2, RefreshCw, Upload } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { baseName, joinPath, modeToText, sortEntries, type FileEntry, type FileSide, type SortKey } from '@shared/sftp';
import { formatBytes } from '@shared/tunnels';
import { api } from '../api';
import { copyPaths, createFolder, deleteSelected, editRemote, goBack, goUp, isFolder, openFolder, refresh, renameItem, selectedPaths, styleOf, transfer } from '../sftp';
import { useStore } from '../store';

const ROW = 24;
const OVERSCAN = 10;
const DRAG_TYPE = 'application/x-gunslinger-sftp';

const date = new Intl.DateTimeFormat('pt-BR', { dateStyle: 'short', timeStyle: 'short' });
const icon = (e: FileEntry): JSX.Element => (e.type === 'link' ? <Link2 /> : e.type === 'dir' ? <Folder className="folder" /> : <File />);

/** Uma coluna do painel SFTP (local ou remota). */
export function FileColumn({ tabKey, side, title }: { tabKey: string; side: FileSide; title: string }): JSX.Element {
  const column = useStore((s) => s.sftpPanels[tabKey]![side]);
  const showHidden = useStore((s) => s.sftpPanels[tabKey]!.showHidden);
  const update = useStore((s) => s.updateSftpColumn);
  const { path, selected } = column;
  const style = styleOf(side, path);
  const [draftPath, setDraftPath] = useState(path ?? '');
  const [naming, setNaming] = useState<{ kind: 'mkdir' | 'rename'; value: string; path: string } | null>(null);
  const [dropping, setDropping] = useState(false);
  const [scroll, setScroll] = useState(0);
  const [height, setHeight] = useState(400);
  const listRef = useRef<HTMLDivElement>(null);
  /** Última linha clicada, para a seleção com Shift. */
  const anchor = useRef(0);

  useEffect(() => {
    setDraftPath(path ?? '');
    listRef.current?.scrollTo(0, 0);
    anchor.current = 0;
  }, [path]);
  useEffect(() => {
    const el = listRef.current;
    if (!el) return;
    const observer = new ResizeObserver(() => setHeight(el.clientHeight));
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const entries = useMemo(
    () =>
      sortEntries(
        column.entries.filter((e) => showHidden || !e.hidden),
        column.sort,
        column.descending,
      ),
    [column.entries, column.sort, column.descending, showHidden],
  );
  const chosen = useMemo(() => new Set(selected), [selected]);
  const first = Math.max(0, Math.floor(scroll / ROW) - OVERSCAN);
  const visible = entries.slice(first, first + Math.ceil(height / ROW) + OVERSCAN * 2);
  const single = selected.length === 1 ? entries.find((e) => e.name === selected[0]) : undefined;

  const select = (names: string[]): void => update(tabKey, side, { selected: names });
  const open = (e: FileEntry): void => {
    if (isFolder(e)) void openFolder(tabKey, side, joinPath(style, path!, e.name));
  };
  const click = (e: React.MouseEvent, index: number): void => {
    const { name } = entries[index]!;
    if (e.shiftKey) {
      const [a, b] = [Math.min(anchor.current, index), Math.max(anchor.current, index)];
      select(entries.slice(a, b + 1).map((x) => x.name));
      return;
    }
    anchor.current = index;
    if (e.ctrlKey || e.metaKey) select(chosen.has(name) ? selected.filter((n) => n !== name) : [...selected, name]);
    else select([name]);
  };
  const startRename = (): void => {
    if (single) setNaming({ kind: 'rename', value: single.name, path: joinPath(style, path!, single.name) });
  };
  const send = (): void => void transfer(tabKey, side === 'local' ? 'upload' : 'download', selectedPaths(tabKey, side));
  const permissions = (): void => {
    const items = entries.filter((e) => chosen.has(e.name));
    useStore.setState({ sftpPermissions: { tabKey, paths: selectedPaths(tabKey, side), mode: items[0]?.mode ?? 0o644, hasDirs: items.some((e) => e.type === 'dir') } });
  };

  const onKeyDown = (e: React.KeyboardEvent): void => {
    const move = (delta: number): void => {
      if (entries.length === 0) return;
      const current = entries.findIndex((x) => x.name === selected[selected.length - 1]);
      const index = Math.max(0, Math.min(entries.length - 1, current + delta));
      anchor.current = index;
      select([entries[index]!.name]);
      const el = listRef.current!;
      if (index * ROW < el.scrollTop) el.scrollTop = index * ROW;
      else if ((index + 1) * ROW > el.scrollTop + el.clientHeight) el.scrollTop = (index + 1) * ROW - el.clientHeight;
    };
    const keys: Record<string, () => void> = {
      ArrowDown: () => move(1),
      ArrowUp: () => move(-1),
      Enter: () => single && open(single),
      Backspace: () => void goUp(tabKey, side),
      Delete: () => void deleteSelected(tabKey, side),
      F2: startRename,
      F5: () => void refresh(tabKey, side),
    };
    const action = e.ctrlKey && e.key.toLowerCase() === 'a' ? () => select(entries.map((x) => x.name)) : e.ctrlKey || e.altKey ? undefined : keys[e.key];
    if (!action) return;
    e.preventDefault();
    action();
  };

  const accepts = (e: React.DragEvent): boolean => {
    const { types } = e.dataTransfer;
    return types.includes(`${DRAG_TYPE}-${side === 'local' ? 'remote' : 'local'}`) || (side === 'remote' && types.includes('Files'));
  };
  const onDrop = (e: React.DragEvent): void => {
    e.preventDefault();
    setDropping(false);
    const inner = e.dataTransfer.getData(DRAG_TYPE);
    if (inner) {
      const data = JSON.parse(inner) as { tabKey: string; paths: string[] };
      if (data.tabKey === tabKey && accepts(e)) void transfer(tabKey, side === 'remote' ? 'upload' : 'download', data.paths);
    } else if (side === 'remote') {
      // Arquivos arrastados do Explorer: vai só o caminho, e o main confere se existe.
      void transfer(tabKey, 'upload', [...e.dataTransfer.files].map((f) => api.pathForFile(f)).filter(Boolean));
    }
  };

  const sortButton = (key: SortKey, label: string): JSX.Element => (
    <button
      className={`sftp-sort sftp-${key}`}
      aria-pressed={column.sort === key}
      onClick={() => update(tabKey, side, column.sort === key ? { descending: !column.descending } : { sort: key, descending: key !== 'name' })}
    >
      {label} {column.sort === key && (column.descending ? <ChevronDown size={12} /> : <ChevronUp size={12} />)}
    </button>
  );

  return (
    <section className={`sftp-column ${side}`} aria-label={title} data-testid={`sftp-${side}`}>
      <header>
        <strong className="sftp-title">{title}</strong>
        <button className="icon" title="Voltar" aria-label={`Voltar (${title})`} disabled={column.history.length === 0} onClick={() => void goBack(tabKey, side)}>
          <ArrowLeft />
        </button>
        <button className="icon" title="Subir uma pasta" aria-label={`Subir (${title})`} onClick={() => void goUp(tabKey, side)}>
          <ArrowUp />
        </button>
        <button className="icon" title="Atualizar" aria-label={`Atualizar (${title})`} onClick={() => void refresh(tabKey, side)}>
          <RefreshCw />
        </button>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void openFolder(tabKey, side, draftPath.trim());
          }}
        >
          <input aria-label={`Caminho (${title})`} placeholder={side === 'local' ? 'Este computador' : ''} value={draftPath} onChange={(e) => setDraftPath(e.target.value)} />
        </form>
      </header>
      <div className="sftp-actions">
        <button className="primary" disabled={selected.length === 0} onClick={send}>
          {side === 'local' ? <Upload /> : <Download />} {side === 'local' ? 'Enviar' : 'Baixar'}
        </button>
        <button disabled={!path} onClick={() => setNaming({ kind: 'mkdir', value: '', path: '' })}>
          Nova pasta
        </button>
        <button disabled={!single} onClick={startRename}>
          Renomear
        </button>
        <button disabled={selected.length === 0} onClick={() => void copyPaths(tabKey, side)}>
          Copiar caminho
        </button>
        {side === 'remote' && (
          <>
            <button disabled={!single || isFolder(single)} onClick={() => single && void editRemote(tabKey, joinPath(style, path!, single.name))}>
              Editar
            </button>
            <button disabled={selected.length === 0} onClick={permissions}>
              Permissões
            </button>
          </>
        )}
        <button disabled={selected.length === 0} onClick={() => void deleteSelected(tabKey, side)}>
          Excluir
        </button>
      </div>
      {naming && (
        <form
          className="sftp-naming"
          onSubmit={(e) => {
            e.preventDefault();
            const value = naming.value.trim();
            setNaming(null);
            listRef.current?.focus();
            if (!value || value === baseName(style, naming.path)) return;
            if (naming.kind === 'mkdir') void createFolder(tabKey, side, value);
            else void renameItem(tabKey, side, naming.path, value);
          }}
        >
          <input
            autoFocus
            aria-label={naming.kind === 'mkdir' ? 'Nome da nova pasta' : 'Novo nome'}
            value={naming.value}
            onChange={(e) => setNaming({ ...naming, value: e.target.value })}
            onKeyDown={(e) => e.key === 'Escape' && setNaming(null)}
          />
          <button type="submit" className="primary">
            {naming.kind === 'mkdir' ? 'Criar' : 'Renomear'}
          </button>
          <button type="button" onClick={() => setNaming(null)}>
            Cancelar
          </button>
        </form>
      )}
      {column.error && (
        <p className="field-error" role="alert">
          {column.error}
        </p>
      )}
      <div className="sftp-head">
        {sortButton('name', 'Nome')}
        {sortButton('size', 'Tamanho')}
        {sortButton('mtime', 'Modificado')}
        {side === 'remote' && <span className="sftp-mode">Permissões</span>}
        {side === 'remote' && <span className="sftp-owner">Dono</span>}
      </div>
      <div
        ref={listRef}
        className={`sftp-list ${dropping ? 'dropping' : ''}`}
        role="listbox"
        aria-multiselectable
        aria-label={`Arquivos (${title})`}
        aria-busy={column.loading}
        tabIndex={0}
        onKeyDown={onKeyDown}
        onScroll={(e) => setScroll(e.currentTarget.scrollTop)}
        onDragOver={(e) => {
          if (!accepts(e)) return;
          e.preventDefault();
          e.dataTransfer.dropEffect = 'copy';
          setDropping(true);
        }}
        onDragLeave={() => setDropping(false)}
        onDrop={onDrop}
      >
        <div style={{ height: entries.length * ROW, position: 'relative' }}>
          {visible.map((e, i) => {
            const index = first + i;
            return (
              <div
                key={e.name}
                role="option"
                aria-selected={chosen.has(e.name)}
                className={`sftp-row ${chosen.has(e.name) ? 'selected' : ''}`}
                data-testid="sftp-row"
                style={{ top: index * ROW, height: ROW }}
                draggable={!!path}
                onClick={(ev) => click(ev, index)}
                onDoubleClick={() => open(e)}
                onDragStart={(ev) => {
                  const names = chosen.has(e.name) ? selected : [e.name];
                  if (!chosen.has(e.name)) select(names);
                  ev.dataTransfer.effectAllowed = 'copy';
                  ev.dataTransfer.setData(DRAG_TYPE, JSON.stringify({ tabKey, paths: names.map((n) => joinPath(style, path!, n)) }));
                  // O conteúdo só pode ser lido no drop; o lado de origem precisa estar no tipo.
                  ev.dataTransfer.setData(`${DRAG_TYPE}-${side}`, '1');
                }}
              >
                <span className="sftp-name" title={e.name}>
                  {icon(e)}
                  <span>{e.name}</span>
                </span>
                <span className="sftp-size">{isFolder(e) ? '' : formatBytes(e.size)}</span>
                <span className="sftp-mtime">{e.mtime ? date.format(e.mtime) : ''}</span>
                {side === 'remote' && <code className="sftp-mode">{e.mode !== undefined ? modeToText(e.mode) : ''}</code>}
                {side === 'remote' && (
                  <span className="sftp-owner" title={e.owner}>
                    {e.owner}
                  </span>
                )}
              </div>
            );
          })}
        </div>
        {entries.length === 0 && !column.loading && path !== null && <p className="empty">Pasta vazia.</p>}
      </div>
    </section>
  );
}
