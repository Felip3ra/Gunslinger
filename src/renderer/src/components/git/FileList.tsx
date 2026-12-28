import type { GitFile } from '@shared/git/types';
import { TYPE_LETTERS } from './ChangedFiles';
import { useVirtualRows } from './use-virtual';

const ROW = 24;

/** Arquivos de um commit ou de uma comparação; clique ou setas mostram o diff. */
export function FileList<T extends Omit<GitFile, 'group'>>({ label, files, selected, onOpen }: { label: string; files: T[]; selected: string | undefined; onOpen: (file: T) => void }): JSX.Element {
  const { ref, first, last, onScroll, reveal } = useVirtualRows(files.length, ROW);
  const at = files.findIndex((f) => f.path === selected);
  const open = (index: number): void => {
    const f = files[index];
    if (!f) return;
    reveal(index);
    onOpen(f);
  };
  return (
    <div
      ref={ref}
      className="git-files"
      role="listbox"
      tabIndex={0}
      aria-label={label}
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
  );
}
