import { Archive, Check, Cloud, FolderGit2, GitBranch, Package, Plus, Server, Tag } from 'lucide-react';
import { useMemo, useState } from 'react';
import type { GitSubmodule, GitWorktree } from '@shared/git/repos';
import type { GitRef, GitStash } from '@shared/git/types';
import { deleteRef, insertCommand, removeRemote, runGit, selectRow, shortHash, switchAction, switchTo } from '../../git';
import { askJoin } from '../../git-history';
import { removeWorktree, updateSubmodules } from '../../git-repos';
import { useStore } from '../../store';
import { openGitTab, openTab } from '../../tabs';
import type { GitForm } from '../../store/git-slice';
import { ContextMenu, menuAt, type MenuAt } from '../ContextMenu';
import { refDrag } from './ref-drag';
import { sideOf } from './Compare';
import { CommandLabel } from './CommandLabel';
import { StashMenu } from './StashMenu';
import { DropdownMenuItem } from '../ui/dropdown-menu';

/** Mostradas por grupo; com mais que isso, a busca é o caminho. */
const MAX_ROWS = 200;
const MODULE_STATES: Record<GitSubmodule['state'], string> = { new: 'não baixado', ready: '', moved: 'em outro commit', conflict: 'em conflito' };
const ICONS = { branch: <GitBranch />, remote: <Cloud />, tag: <Tag /> };
const GROUPS = [
  { kind: 'branch', title: 'Locais' },
  { kind: 'remote', title: 'Remotas' },
  { kind: 'tag', title: 'Tags' },
] as const;

/** Branches e tags, com busca. Um clique mostra no grafo; duplo clique ou Enter troca de branch. */
export function BranchList({ tabKey }: { tabKey: string }): JSX.Element {
  const refs = useStore((s) => s.gitPanels[tabKey]!.snapshot!.refs);
  const status = useStore((s) => s.gitPanels[tabKey]!.snapshot!.status);
  const busy = useStore((s) => !!s.gitPanels[tabKey]!.running);
  const [filter, setFilter] = useState('');
  const [menu, setMenu] = useState<{ at: MenuAt; branch: GitRef } | null>(null);
  const found = useMemo(() => {
    const words = filter.toLowerCase().split(/\s+/).filter(Boolean);
    return refs.filter((r) => words.every((w) => r.name.toLowerCase().includes(w)));
  }, [refs, filter]);
  const [remoteMenu, setRemoteMenu] = useState<{ at: MenuAt; name: string } | null>(null);
  const worktrees = useStore((s) => s.gitPanels[tabKey]!.snapshot!.worktrees);
  const [treeMenu, setTreeMenu] = useState<{ at: MenuAt; tree: GitWorktree } | null>(null);
  const submodules = useStore((s) => s.gitPanels[tabKey]!.snapshot!.submodules);
  const [moduleMenu, setModuleMenu] = useState<{ at: MenuAt; module: GitSubmodule } | null>(null);
  const root = useStore((s) => s.gitPanels[tabKey]!.root);
  const stashes = useStore((s) => s.gitPanels[tabKey]!.snapshot!.stashes);
  const [stashMenu, setStashMenu] = useState<{ at: MenuAt; stash: GitStash } | null>(null);
  const bisecting = useStore((s) => !!s.gitPanels[tabKey]!.snapshot!.bisect);
  const currentRef = refs.find((r) => r.kind === 'branch' && r.name === status.branch);
  const open = (form: GitForm): void => useStore.getState().updateGit(tabKey, { form });
  /** Aberto pelo teclado, o evento vem sem posição. */
  const position = (e: React.MouseEvent): MenuAt => {
    const box = e.currentTarget.getBoundingClientRect();
    return menuAt(e.clientX || e.clientY ? e : { clientX: box.left + 12, clientY: box.bottom });
  };
  const item = (label: string, run: () => void, disabled = busy, command?: string): JSX.Element => (
    <DropdownMenuItem
      key={label}
      disabled={disabled}
      onSelect={() => {
        setMenu(null);
        setRemoteMenu(null);
        setTreeMenu(null);
        setModuleMenu(null);
        run();
      }}
    >
      <CommandLabel label={label} command={command} />
    </DropdownMenuItem>
  );
  const branch = menu?.branch;
  const isCurrent = branch?.kind === 'branch' && branch.name === status.branch;

  return (
    <nav className="git-branches" aria-label="Branches" data-testid="git-branches">
      <div className="git-branches-head">
        <input type="search" placeholder="Buscar branch" aria-label="Buscar branch" value={filter} onChange={(e) => setFilter(e.target.value)} />
        <button className="icon" title="Nova branch a partir do commit atual" aria-label="Nova branch" disabled={busy || !status.head} onClick={() => open({ kind: 'branch', start: null })}>
          <Plus />
        </button>
      </div>
      <div className="git-branches-list">
        {GROUPS.map(({ kind, title }) => {
          const list = found.filter((r) => r.kind === kind);
          if (list.length === 0) return null;
          return (
            <section key={kind}>
              <h4>{title}</h4>
              {list.slice(0, MAX_ROWS).map((r) => {
                const current = kind === 'branch' && r.name === status.branch;
                return (
                  <button
                    key={r.name}
                    className={`git-branch ${current ? 'current' : ''}`}
                    aria-current={current || undefined}
                    title={current || kind === 'tag' ? r.name : `${r.name} · duplo clique ou Enter: trocar para ela`}
                    data-testid={`git-${kind}`}
                    {...refDrag(tabKey, r, busy)}
                    onClick={() => void selectRow(tabKey, r.hash)}
                    onDoubleClick={() => void switchTo(tabKey, r)}
                    onKeyDown={(e) => {
                      if (e.key !== 'Enter') return;
                      e.preventDefault();
                      void switchTo(tabKey, r);
                    }}
                    onContextMenu={(e) => {
                      e.preventDefault();
                      setMenu({ branch: r, at: position(e) });
                    }}
                  >
                    {current ? <Check /> : ICONS[kind]}
                    <span>{r.name}</span>
                    {current && status.ahead !== null && (
                      <small>
                        ↑{status.ahead} ↓{status.behind}
                      </small>
                    )}
                  </button>
                );
              })}
              {list.length > MAX_ROWS && <small className="git-empty">Mais {list.length - MAX_ROWS}: use a busca.</small>}
            </section>
          );
        })}
        {stashes.length > 0 && (
          <section>
            <h4>Stashes</h4>
            {stashes.slice(0, MAX_ROWS).map((stash) => (
              <button
                key={stash.hash}
                className="git-branch"
                title={`${stash.subject} · botão direito: retirar, aplicar ou excluir`}
                data-testid="git-stash"
                onClick={() => void selectRow(tabKey, stash.hash)}
                onContextMenu={(e) => {
                  e.preventDefault();
                  setStashMenu({ stash, at: position(e) });
                }}
              >
                <Archive />
                <span>{stash.subject}</span>
              </button>
            ))}
          </section>
        )}
        <section>
          <h4 className="git-section">
            Worktrees
            <button className="icon" title="Nova worktree: outra pasta com outra branch, no mesmo repositório" aria-label="Nova worktree" disabled={busy || !status.head} onClick={() => open({ kind: 'worktree', branch: null })}>
              <Plus />
            </button>
          </h4>
          {worktrees.length > 1 &&
            worktrees.map((tree) => (
              <button
                key={tree.path}
                className={`git-branch ${tree.current ? 'current' : ''}`}
                title={`${tree.path}${tree.locked ? ' · travada' : ''}: opções da worktree`}
                data-testid="git-worktree"
                onClick={(e) => setTreeMenu({ tree, at: position(e) })}
                onContextMenu={(e) => {
                  e.preventDefault();
                  setTreeMenu({ tree, at: position(e) });
                }}
              >
                {tree.current ? <Check /> : <FolderGit2 />}
                <span>{tree.path.split(/[\\/]/).pop()}</span> <small>{tree.missing ? 'pasta não existe' : (tree.branch ?? (tree.head ? shortHash(tree.head) : 'sem commits'))}</small>
              </button>
            ))}
        </section>
        {submodules.length > 0 && (
          <section>
            <h4 className="git-section">
              Submódulos
              <button className="small" title="Baixar os que faltam e levar todos ao commit registrado" disabled={busy} onClick={() => void updateSubmodules(tabKey, submodules)}>
                Atualizar todos
              </button>
            </h4>
            {submodules.map((module) => (
              <button
                key={module.path}
                className="git-branch"
                title={`${module.path}: opções do submódulo`}
                data-testid="git-submodule"
                onClick={(e) => setModuleMenu({ module, at: position(e) })}
                onContextMenu={(e) => {
                  e.preventDefault();
                  setModuleMenu({ module, at: position(e) });
                }}
              >
                <Package />
                <span>{module.path}</span> <small>{MODULE_STATES[module.state]}</small>
              </button>
            ))}
          </section>
        )}
        <section>
          <h4 className="git-section">
            Remotos
            <button className="icon" title="Adicionar remoto" aria-label="Adicionar remoto" disabled={busy} onClick={() => open({ kind: 'remote', name: null })}>
              <Plus />
            </button>
          </h4>
          {status.remotes.map((name) => (
            <button
              key={name}
              className="git-branch"
              title={`${name}: opções do remoto`}
              data-testid="git-remote-name"
              onClick={(e) => setRemoteMenu({ name, at: position(e) })}
              onContextMenu={(e) => {
                e.preventDefault();
                setRemoteMenu({ name, at: position(e) });
              }}
            >
              <Server />
              <span>{name}</span>
            </button>
          ))}
        </section>
        {found.length === 0 && <p className="git-empty">{filter ? 'Nada encontrado.' : 'Nenhuma branch ainda.'}</p>}
      </div>
      {menu && branch && (
        <ContextMenu at={menu.at} onClose={() => setMenu(null)} testId="git-branch-menu">
          {branch.kind !== 'tag' && !isCurrent && (
            <>
              {item(`Trocar para ${branch.name}`, () => void switchTo(tabKey, branch), busy, 'switch')}
              {item('Inserir troca na linha de comando', () => void insertCommand(tabKey, switchAction(branch)), false)}
            </>
          )}
          {branch.kind !== 'tag' && !isCurrent && currentRef && item(`Juntar com ${currentRef.name}…`, () => askJoin(tabKey, branch, currentRef), busy || !!status.ongoing || bisecting, 'merge / rebase')}
          {!isCurrent && status.head && item(`Comparar com ${status.branch ?? 'o commit atual'}`, () => useStore.getState().updateGit(tabKey, { view: { kind: 'compare', from: currentRef ? sideOf(currentRef) : { ref: null, hash: status.head! }, to: sideOf(branch) } }), false, 'diff')}
          {branch.kind === 'tag' && status.remotes.map((remote) => item(`Enviar para ${remote}`, () => void runGit(tabKey, { type: 'pushTag', name: branch.name, remote }), busy, 'push'))}
          {branch.kind === 'branch' && status.remotes.length > 0 && item('Abrir pull request…', () => useStore.getState().updateGit(tabKey, { view: { kind: 'pulls', create: branch.name } }), false)}
          {item('Criar branch aqui…', () => open({ kind: 'branch', start: branch.hash }), busy, 'branch')}
          {branch.kind !== 'tag' && item('Criar tag aqui…', () => open({ kind: 'tag', start: branch.hash }), busy, 'tag')}
          {branch.kind === 'branch' && !isCurrent && item('Abrir em outra pasta (worktree)…', () => open({ kind: 'worktree', branch: branch.name }), busy || worktrees.some((w) => w.branch === branch.name), 'worktree add')}
          {branch.kind === 'branch' && item('Renomear…', () => open({ kind: 'renameBranch', from: branch.name, upstream: branch.upstream ?? null }), busy, 'branch -m')}
          {!isCurrent && item(branch.kind === 'remote' ? 'Excluir no remoto…' : 'Excluir…', () => void deleteRef(tabKey, branch), busy, branch.kind === 'remote' ? 'push --delete' : branch.kind === 'tag' ? 'tag -d' : 'branch -D')}
        </ContextMenu>
      )}
      {stashMenu && <StashMenu tabKey={tabKey} {...stashMenu} onClose={() => setStashMenu(null)} />}
      {treeMenu && (
        <ContextMenu at={treeMenu.at} onClose={() => setTreeMenu(null)} testId="git-worktree-menu">
          {item('Abrir painel Git', () => void openGitTab(treeMenu.tree.path), treeMenu.tree.current || treeMenu.tree.missing)}
          {item('Abrir terminal', () => void openTab({ cwd: treeMenu.tree.path }), treeMenu.tree.missing)}
          {item('Remover…', () => void removeWorktree(tabKey, treeMenu.tree), busy || treeMenu.tree.main || treeMenu.tree.current || treeMenu.tree.locked, 'worktree remove')}
        </ContextMenu>
      )}
      {moduleMenu && (
        <ContextMenu at={moduleMenu.at} onClose={() => setModuleMenu(null)} testId="git-submodule-menu">
          {item('Abrir painel Git', () => void openGitTab(root.includes('\\') ? `${root}\\${moduleMenu.module.path.replace(/\//g, '\\')}` : `${root}/${moduleMenu.module.path}`), moduleMenu.module.state === 'new')}
          {item(moduleMenu.module.state === 'new' ? 'Baixar' : 'Atualizar para o commit registrado', () => void updateSubmodules(tabKey, [moduleMenu.module]), busy, 'submodule update')}
        </ContextMenu>
      )}
      {remoteMenu && (
        <ContextMenu at={remoteMenu.at} onClose={() => setRemoteMenu(null)} testId="git-remote-menu">
          {item('Alterar endereço…', () => open({ kind: 'remote', name: remoteMenu.name }), busy, 'remote set-url')}
          {item('Renomear…', () => open({ kind: 'renameRemote', from: remoteMenu.name }), busy, 'remote rename')}
          {item('Remover…', () => void removeRemote(tabKey, remoteMenu.name), busy, 'remote remove')}
        </ContextMenu>
      )}
    </nav>
  );
}
