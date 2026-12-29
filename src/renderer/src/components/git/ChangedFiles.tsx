import { EyeOff, Minus, Plus, Undo2 } from 'lucide-react';
import { useMemo, useRef, useState } from 'react';
import type { GitAction } from '@shared/git/actions';
import { ignoreLine, type IgnoreRule } from '@shared/git/ignore';
import type { GitChangeType, GitFile, GitFileGroup } from '@shared/git/types';
import { discardFiles, loadDiff, runGit } from '../../git';
import { editFile } from '../../git-history';
import { useStore } from '../../store';
import { ContextMenu, menuAt, type MenuAt } from '../ContextMenu';
import { DropdownMenuItem } from '../ui/dropdown-menu';
import { ActionButton } from './ActionButton';
import { CommandLabel } from './CommandLabel';
import { useVirtualRows } from './use-virtual';

const ROW = 24;
const DRAG_TYPE = 'application/x-gunslinger-git';
export const TYPE_LETTERS: Record<GitChangeType, [string, string]> = {
  added: ['A', 'Novo'],
  modified: ['M', 'Modificado'],
  deleted: ['D', 'Excluído'],
  renamed: ['R', 'Renomeado'],
  copied: ['C', 'Copiado'],
  typechange: ['T', 'Tipo alterado'],
  conflict: ['!', 'Conflito'],
};
/** Os conflitos têm a sua própria lista (`Conflicts`). */
const GROUPS: { id: GitFileGroup; title: string; empty?: string }[] = [
  { id: 'staged', title: 'Preparados', empty: 'Arraste arquivos para cá ou use +' },
  { id: 'unstaged', title: 'Não preparados', empty: 'Nenhum arquivo' },
  { id: 'untracked', title: 'Novos' },
];

const idOf = (f: GitFile): string => `${f.group}:${f.path}`;
/** Uma renomeação tem dois caminhos: o preparo é desfeito nos dois. */
const pathsOf = (files: GitFile[]): string[] => files.flatMap((f) => (f.oldPath && f.group === 'staged' && f.type === 'renamed' ? [f.path, f.oldPath] : [f.path]));

const IGNORE: [IgnoreRule, string][] = [
  ['file', 'Ignorar este arquivo'],
  ['folder', 'Ignorar a pasta inteira'],
  ['extension', 'Ignorar todos desta extensão'],
];
/** Pelo teclado, o clique vem sem posição. */
const belowOf = (el: Element): { clientX: number; clientY: number } => {
  const box = el.getBoundingClientRect();
  return { clientX: box.left, clientY: box.bottom };
};

type Item = { group: GitFileGroup; file?: GitFile; hint?: string; title?: string; count?: number };

/** Arquivos alterados por grupo; arrastar entre os grupos prepara ou desfaz o preparo. */
export function ChangedFiles({ tabKey }: { tabKey: string }): JSX.Element {
  const files = useStore((s) => s.gitPanels[tabKey]!.snapshot!.status.files);
  const truncated = useStore((s) => s.gitPanels[tabKey]!.snapshot!.status.truncated);
  const busy = useStore((s) => !!s.gitPanels[tabKey]!.running);
  const [selection, setSelection] = useState<string[]>([]);
  const [over, setOver] = useState<'staged' | 'unstaged' | null>(null);
  const [ignoring, setIgnoring] = useState<{ at: MenuAt; path: string } | null>(null);
  const anchor = useRef<string | null>(null);
  const cursor = useRef<string | null>(null);

  const items = useMemo(
    () =>
      GROUPS.flatMap(({ id, title, empty }): Item[] => {
        const list = files.filter((f) => f.group === id);
        if (list.length === 0 && !empty) return [];
        return [{ group: id, title, count: list.length }, ...(list.length > 0 ? list.map((file) => ({ group: id, file })) : [{ group: id, hint: empty! }])];
      }),
    [files],
  );
  const ordered = useMemo(() => items.flatMap((i) => (i.file ? [i.file] : [])), [items]);
  // O que saiu da lista sai da seleção.
  const chosen = useMemo(() => new Set(ordered.map(idOf).filter((id) => selection.includes(id))), [ordered, selection]);
  const { ref, first, last, onScroll, reveal } = useVirtualRows(items.length, ROW);

  const show = (file: GitFile): void => void loadDiff(tabKey, { kind: 'local', group: file.group, path: file.path }, false);
  const select = (file: GitFile, e: { shiftKey: boolean; ctrlKey: boolean; metaKey: boolean }): void => {
    const id = idOf(file);
    const from = ordered.findIndex((f) => idOf(f) === anchor.current);
    const to = ordered.findIndex((f) => idOf(f) === id);
    if (e.shiftKey && from >= 0) setSelection(ordered.slice(Math.min(from, to), Math.max(from, to) + 1).map(idOf));
    else {
      if (e.ctrlKey || e.metaKey) setSelection(chosen.has(id) ? [...chosen].filter((s) => s !== id) : [...chosen, id]);
      else setSelection([id]);
      anchor.current = id;
    }
    cursor.current = id;
    reveal(items.findIndex((i) => i.file === file));
    show(file);
  };
  /** Os selecionados, se o arquivo faz parte da seleção; senão só ele. */
  const targets = (file: GitFile): GitFile[] => (chosen.has(idOf(file)) ? ordered.filter((f) => chosen.has(idOf(f))) : [file]);

  const stageAction = (list: GitFile[]): GitAction | null => {
    const paths = pathsOf(list.filter((f) => f.group === 'unstaged' || f.group === 'untracked'));
    return paths.length > 0 ? { type: 'stage', paths } : null;
  };
  const unstageAction = (list: GitFile[]): GitAction | null => {
    const paths = pathsOf(list.filter((f) => f.group === 'staged'));
    return paths.length > 0 ? { type: 'unstage', paths } : null;
  };
  const run = (action: GitAction | null): void => {
    if (action) void runGit(tabKey, action);
  };
  const canDiscard = (f: GitFile): boolean => f.group === 'unstaged' || (f.group === 'untracked' && !f.path.endsWith('/'));
  const discard = (list: GitFile[]): void => void discardFiles(tabKey, list.filter(canDiscard));

  const onKeyDown = (e: React.KeyboardEvent): void => {
    // Teclas dos botões das linhas são deles.
    if (e.target !== ref.current) return;
    const at = ordered.findIndex((f) => idOf(f) === cursor.current);
    const picked = ordered.filter((f) => chosen.has(idOf(f)));
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      const next = ordered[Math.max(0, Math.min(ordered.length - 1, at + (e.key === 'ArrowDown' ? 1 : -1)))];
      if (next) select(next, { shiftKey: e.shiftKey, ctrlKey: false, metaKey: false });
    } else if (e.key === 'a' && (e.ctrlKey || e.metaKey)) setSelection(ordered.map(idOf));
    else if (e.key === 'Enter' && at >= 0) editFile(tabKey, ordered[at]!.path);
    else if (busy || picked.length === 0) return;
    else if (e.key === ' ') run(picked.every((f) => f.group === 'staged') ? unstageAction(picked) : stageAction(picked));
    else if (e.key === 'Delete') discard(picked);
    else return;
    e.preventDefault();
  };

  const dropSide = (group: GitFileGroup): 'staged' | 'unstaged' | null => (group === 'staged' ? 'staged' : group === 'conflict' ? null : 'unstaged');
  const dragProps = (group: GitFileGroup): React.HTMLAttributes<HTMLDivElement> => {
    const side = dropSide(group);
    return {
      onDragOver: (e) => {
        // O painel de origem vai no tipo: durante o arraste não dá para ler o conteúdo.
        if (busy || !side || !e.dataTransfer.types.includes(`${DRAG_TYPE}.${tabKey}`)) return;
        e.preventDefault();
        e.stopPropagation();
        setOver(side);
      },
      onDrop: (e) => {
        setOver(null);
        const ids = e.dataTransfer.getData(`${DRAG_TYPE}.${tabKey}`);
        if (busy || !side || !ids) return;
        e.preventDefault();
        e.stopPropagation();
        const dragged = new Set(JSON.parse(ids) as string[]);
        const list = ordered.filter((f) => dragged.has(idOf(f)));
        run(side === 'staged' ? stageAction(list) : unstageAction(list));
      },
    };
  };

  const all = (group: GitFileGroup): GitFile[] => ordered.filter((f) => f.group === group);
  const header = ({ group, title, count }: Item): JSX.Element => (
    <>
      <strong>{title}</strong> <span className="git-count">{count}{truncated ? '+' : ''}</span>
      <span className="spacer" />
      {group === 'staged' && count! > 0 && (
        <ActionButton tabKey={tabKey} className="small" disabled={busy} title="Desfazer o preparo de todos" testId="git-unstage-all" action={() => unstageAction(all('staged'))} onRun={() => run(unstageAction(all('staged')))}>
          <Minus /> todos
        </ActionButton>
      )}
      {(group === 'unstaged' || group === 'untracked') && count! > 0 && (
        <ActionButton tabKey={tabKey} className="small" disabled={busy} title={group === 'unstaged' ? 'Preparar todos os não preparados' : 'Preparar todos os novos'} testId={`git-stage-all-${group}`} action={() => stageAction(all(group))} onRun={() => run(stageAction(all(group)))}>
          <Plus /> todos
        </ActionButton>
      )}
    </>
  );

  return (
    <div
      ref={ref}
      className="git-files"
      role="listbox"
      aria-multiselectable
      aria-label="Arquivos alterados"
      tabIndex={0}
      data-testid="git-files"
      onScroll={onScroll}
      onKeyDown={onKeyDown}
      onDragLeave={(e) => !e.currentTarget.contains(e.relatedTarget as Node) && setOver(null)}
    >
      <div style={{ height: items.length * ROW, position: 'relative' }}>
        {items.slice(first, last).map((item, i) => {
          const style = { top: (first + i) * ROW, height: ROW };
          const dropping = over !== null && dropSide(item.group) === over ? 'dropping' : '';
          const { file } = item;
          if (!file)
            return (
              <div key={`${item.group}${item.hint ? '-hint' : ''}`} className={`git-file ${item.title ? 'head' : 'hint'} ${dropping}`} style={style} data-testid={item.title ? `git-group-${item.group}` : undefined} {...dragProps(item.group)}>
                {item.title ? header(item) : item.hint}
              </div>
            );
          const id = idOf(file);
          const [letter, label] = TYPE_LETTERS[file.type];
          const name = file.oldPath ? `${file.oldPath} → ${file.path}` : file.path;
          return (
            <div
              key={id}
              role="option"
              aria-selected={chosen.has(id)}
              className={`git-file ${chosen.has(id) ? 'selected' : ''} ${dropping}`}
              style={style}
              data-testid={`git-file-${file.group}`}
              title={`${label}: ${name}`}
              draggable={file.group !== 'conflict' && !busy}
              onDragStart={(e) => {
                e.dataTransfer.effectAllowed = 'move';
                e.dataTransfer.setData(`${DRAG_TYPE}.${tabKey}`, JSON.stringify(targets(file).map(idOf)));
              }}
              onDragEnd={() => setOver(null)}
              onClick={(e) => select(file, e)}
              onDoubleClick={(e) => e.target instanceof Element && !e.target.closest('button') && editFile(tabKey, file.path)}
              onContextMenu={(e) => {
                if (file.group !== 'untracked' || busy) return;
                e.preventDefault();
                setIgnoring({ at: menuAt(e), path: file.path });
              }}
              {...dragProps(file.group)}
            >
              <span className={`git-type ${file.type}`}>{letter}</span>
              <span className="git-path">{name}</span>
              {file.group === 'untracked' && (
                <button className="icon" disabled={busy} title="Ignorar…: acrescentar ao .gitignore" aria-label={`Ignorar ${file.path}`} onClick={(e) => { e.stopPropagation(); setIgnoring({ at: menuAt(e.clientX ? e : belowOf(e.currentTarget)), path: file.path }); }}>
                  <EyeOff />
                </button>
              )}
              {canDiscard(file) && (
                <button className="icon" disabled={busy} title="Descartar…" aria-label={`Descartar ${file.path}`} onClick={(e) => { e.stopPropagation(); discard(targets(file)); }}>
                  <Undo2 />
                </button>
              )}
              {file.group === 'staged' && (
                <ActionButton tabKey={tabKey} className="icon" disabled={busy} title="Desfazer o preparo" ariaLabel={`Desfazer o preparo de ${file.path}`} action={() => unstageAction(targets(file))} onRun={() => run(unstageAction(targets(file)))}>
                  <Minus />
                </ActionButton>
              )}
              {(file.group === 'unstaged' || file.group === 'untracked') && (
                <ActionButton tabKey={tabKey} className="icon" disabled={busy} title="Preparar para o commit" ariaLabel={`Preparar ${file.path}`} action={() => stageAction(targets(file))} onRun={() => run(stageAction(targets(file)))}>
                  <Plus />
                </ActionButton>
              )}
            </div>
          );
        })}
      </div>
      {ignoring && (
        <ContextMenu at={ignoring.at} onClose={() => setIgnoring(null)} testId="git-ignore-menu">
          {IGNORE.map(([rule, label]) => {
            const line = ignoreLine(ignoring.path, rule);
            return (
              line && (
                <DropdownMenuItem
                  key={rule}
                  onSelect={() => {
                    setIgnoring(null);
                    void runGit(tabKey, { type: 'ignore', path: ignoring.path, rule });
                  }}
                >
                  <CommandLabel label={label} command={line} />
                </DropdownMenuItem>
              )
            );
          })}
        </ContextMenu>
      )}
    </div>
  );
}
