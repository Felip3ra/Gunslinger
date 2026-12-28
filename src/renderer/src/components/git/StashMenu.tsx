import type { GitStash } from '@shared/git/types';
import { insertCommand, runGit } from '../../git';
import { dropStash } from '../../git-history';
import { useStore } from '../../store';
import { ContextMenu, type MenuAt } from '../ContextMenu';

export function StashMenu({ tabKey, stash, at, onClose }: { tabKey: string; stash: GitStash; at: MenuAt; onClose: () => void }): JSX.Element {
  const busy = useStore((s) => !!s.gitPanels[tabKey]!.running);
  const item = (label: string, run: () => void): JSX.Element => (
    <button
      role="menuitem"
      className="menu-item"
      disabled={busy}
      onClick={() => {
        onClose();
        run();
      }}
    >
      {label}
    </button>
  );
  return (
    <ContextMenu at={at} onClose={onClose} testId="git-stash-menu">
      {item('Retirar (aplica e tira da lista)', () => void runGit(tabKey, { type: 'stashPop', hash: stash.hash }))}
      {item('Aplicar (continua na lista)', () => void runGit(tabKey, { type: 'stashApply', hash: stash.hash }))}
      {item('Inserir retirada na linha de comando', () => void insertCommand(tabKey, { type: 'stashPop', hash: stash.hash }))}
      {item('Excluir…', () => void dropStash(tabKey, stash))}
    </ContextMenu>
  );
}
