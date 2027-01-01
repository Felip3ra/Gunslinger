import { Check, Tag } from 'lucide-react';
import { memo, useEffect, useMemo, useState } from 'react';
import { firstParents } from '@shared/git/ancestors';
import { graphWidth, layoutGraph, LOCAL_COLOR, LOCAL_ROW, type GraphLine, type GraphRow } from '@shared/git/graph';
import { withStashes } from '@shared/git/log';
import type { GitCommit, GitRef } from '@shared/git/types';
import { copyText, loadMore, selectRow, shortHash, switchTo } from '../../git';
import { askJoin, askReset, askRewrite, replay } from '../../git-history';
import { markBisect } from '../../git-repos';
import { useStore } from '../../store';
import { ContextMenu, menuAt, type MenuAt } from '../ContextMenu';
import { refDrag } from './ref-drag';
import { CommandLabel } from './CommandLabel';
import { StashMenu } from './StashMenu';
import { useVirtualRows } from './use-virtual';
import { DropdownMenuItem } from '../ui/dropdown-menu';

const ROW = 26;
const LANE = 14;
const COLORS = 8;
/** Colunas mostradas; as demais ficam cortadas para sobrar espaço para o texto. */
const MAX_LANES = 14;
const MAX_LABELS = 4;

const date = new Intl.DateTimeFormat('pt-BR', { dateStyle: 'short', timeStyle: 'short' });
const x = (lane: number): number => lane * LANE + LANE / 2 + 2;
const stroke = (color: number): string => (color === LOCAL_COLOR ? 'var(--text-muted)' : `var(--git-lane-${color % COLORS})`);

function Line({ line, d }: { line: GraphLine; d: string }): JSX.Element {
  return <path d={d} stroke={stroke(line.color)} strokeDasharray={line.color === LOCAL_COLOR ? '3 3' : undefined} />;
}

const Lanes = memo(function Lanes({ row, width, head, merge }: { row: GraphRow; width: number; head: boolean; merge: boolean }): JSX.Element {
  const mid = ROW / 2;
  const cx = x(row.lane);
  const local = row.id === LOCAL_ROW;
  return (
    <svg className="git-lanes" width={width} height={ROW} aria-hidden data-lanes={row.down.length}>
      <g fill="none" strokeWidth={2}>
        {row.through.map((l) => (
          <Line key={`t${l.lane}`} line={l} d={`M${x(l.lane)} 0V${ROW}`} />
        ))}
        {row.up.map((l) => (
          <Line key={`u${l.lane}`} line={l} d={`M${x(l.lane)} 0C${x(l.lane)} ${mid} ${cx} 2 ${cx} ${mid}`} />
        ))}
        {row.down.map((l) => (
          <Line key={`d${l.lane}`} line={l} d={`M${cx} ${mid}C${cx} ${ROW - 2} ${x(l.lane)} ${mid} ${x(l.lane)} ${ROW}`} />
        ))}
      </g>
      {/* O commit atual tem um anel; as alterações locais, um círculo vazio. */}
      {head && <circle cx={cx} cy={mid} r={7} fill="none" stroke={stroke(row.color)} strokeWidth={1.5} />}
      <circle cx={cx} cy={mid} r={merge ? 3 : 4} fill={local ? 'var(--bg)' : stroke(row.color)} stroke={stroke(row.color)} strokeWidth={1.5} strokeDasharray={local ? '2 2' : undefined} />
    </svg>
  );
});

const REF_ORDER = { branch: 0, remote: 1, tag: 2 } as const;
const REF_NAMES = { branch: 'Branch', remote: 'Branch remota', tag: 'Tag' } as const;

function Labels({ tabKey, busy, refs, current, onSwitch }: { tabKey: string; busy: boolean; refs: GitRef[]; current: string | null; onSwitch: (ref: GitRef) => void }): JSX.Element {
  return (
    <>
      {refs.slice(0, MAX_LABELS).map((r) => {
        const isCurrent = r.kind === 'branch' && r.name === current;
        return (
          <span
            key={`${r.kind}:${r.name}`}
            className={`git-ref ${r.kind} ${isCurrent ? 'current' : ''}`}
            data-testid="git-ref"
            title={`${REF_NAMES[r.kind]} ${r.name}${isCurrent ? ' (atual)' : r.kind === 'tag' ? '' : ' · duplo clique: trocar para ela; arraste sobre outra branch para juntar'}`}
            onDoubleClick={() => onSwitch(r)}
            {...refDrag(tabKey, r, busy)}
          >
            {isCurrent ? <Check size={11} /> : r.kind === 'tag' && <Tag size={11} />}
            <span>{r.name}</span>
          </span>
        );
      })}
      {refs.length > MAX_LABELS && (
        <span className="git-ref" title={refs.slice(MAX_LABELS).map((r) => r.name).join('\n')}>
          +{refs.length - MAX_LABELS}
        </span>
      )}
    </>
  );
}

const EMPTY_REFS: GitRef[] = [];

/** Commits ligados aos pais, do mais novo para o mais antigo, com as alterações locais no topo. */
export function CommitGraph({ tabKey }: { tabKey: string }): JSX.Element {
  const snapshot = useStore((s) => s.gitPanels[tabKey]!.snapshot)!;
  const selected = useStore((s) => s.gitPanels[tabKey]!.selected);
  const busy = useStore((s) => !!s.gitPanels[tabKey]!.running);
  const [menu, setMenu] = useState<{ at: MenuAt; commit: GitCommit } | null>(null);
  const { status, refs, hasMore, stashes } = snapshot;
  const commits = useMemo(() => withStashes(snapshot.commits, stashes), [snapshot.commits, stashes]);
  const stashOf = useMemo(() => new Map(stashes.map((s) => [s.hash, s])), [stashes]);
  /** Commits marcados com Ctrl ou Shift, para reverter ou copiar juntos. */
  const [picked, setPicked] = useState<string[]>([]);

  const rows = useMemo(() => layoutGraph(commits, status.head), [commits, status.head]);
  const byHash = useMemo(() => new Map(commits.map((c) => [c.hash, c])), [commits]);
  const refsOf = useMemo(() => {
    const map = new Map<string, GitRef[]>();
    for (const r of refs) map.set(r.hash, [...(map.get(r.hash) ?? []), r]);
    const rank = (r: GitRef): number => (r.kind === 'branch' && r.name === status.branch ? -1 : REF_ORDER[r.kind]);
    for (const list of map.values()) list.sort((a, b) => rank(a) - rank(b));
    return map;
  }, [refs, status.branch]);
  const width = Math.min(graphWidth(rows), MAX_LANES) * LANE + 6;
  const { ref, first, last, onScroll, reveal } = useVirtualRows(rows.length, ROW);
  const index = rows.findIndex((r) => r.id === selected);

  // Só quando a seleção muda: uma atualização não tira a lista de onde a pessoa rolou.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => reveal(index), [selected]);
  useEffect(() => {
    if (hasMore && last >= rows.length) loadMore(tabKey);
  }, [hasMore, last, rows.length, tabKey]);

  const choose = (to: number, e: { shiftKey: boolean; ctrlKey: boolean; metaKey: boolean }): void => {
    const at = Math.max(0, Math.min(rows.length - 1, to));
    const row = rows[at];
    if (!row) return;
    const real = (id: string): boolean => byHash.has(id) && !stashOf.has(id);
    if (e.shiftKey && index >= 0) setPicked([...new Set([...picked, ...rows.slice(Math.min(index, at), Math.max(index, at) + 1).map((r) => r.id)])].filter(real));
    else if (e.ctrlKey || e.metaKey) setPicked((picked.includes(row.id) ? picked.filter((h) => h !== row.id) : [...picked, selected, row.id]).filter(real));
    else setPicked([]);
    void selectRow(tabKey, row.id);
  };
  const openMenu = (commit: GitCommit | undefined, at: MenuAt): void => {
    if (!commit) return;
    if (!picked.includes(commit.hash)) setPicked([]);
    void selectRow(tabKey, commit.hash);
    setMenu({ at, commit });
  };
  const onKeyDown = (e: React.KeyboardEvent): void => {
    const page = Math.max(1, Math.floor((ref.current?.clientHeight ?? 0) / ROW) - 1);
    const targets: Record<string, number> = { ArrowDown: index + 1, ArrowUp: index - 1, PageDown: index + page, PageUp: index - page, Home: 0, End: rows.length - 1 };
    if (e.key in targets && !e.ctrlKey && !e.altKey) {
      e.preventDefault();
      choose(targets[e.key]!, e);
    } else if (e.key === 'Enter' || e.key === 'ContextMenu' || (e.key === 'F10' && e.shiftKey)) {
      e.preventDefault();
      const box = ref.current!.getBoundingClientRect();
      openMenu(byHash.get(selected), menuAt({ clientX: box.left + width + 20, clientY: box.top + Math.max(0, index + 1) * ROW - ref.current!.scrollTop }));
    }
  };
  const compare = (from: string, to: string): void => useStore.getState().updateGit(tabKey, { view: { kind: 'compare', from: { ref: null, hash: from }, to: { ref: null, hash: to } } });
  const menuStash = menu && stashOf.get(menu.commit.hash);
  const currentRef = refs.find((r) => r.kind === 'branch' && r.name === status.branch);
  /** `HEAD~1`: para onde a branch volta ao desfazer o último commit. */
  const previous = useMemo(() => firstParents(snapshot.commits, status.head)[0], [snapshot.commits, status.head]);
  const { bisect } = snapshot;
  const suspects = useMemo(() => (bisect && bisect.count > 0 && bisect.count === bisect.remaining.length ? new Set(bisect.remaining) : null), [bisect]);
  const markOf = (hash: string): [string, string] | null =>
    !bisect ? null : bisect.culprit === hash ? ['culpado', 'O primeiro commit com o problema'] : bisect.bad === hash ? ['ruim', 'Marcado como ruim'] : bisect.good.includes(hash) ? ['bom', 'Marcado como bom'] : bisect.skipped.includes(hash) ? ['pulado', 'Não pôde ser testado'] : null;
  const blocked = busy || !!status.ongoing || !!bisect;
  /** Os marcados, se o commit do menu é um deles; do mais novo ao mais antigo. */
  const targets = !menu ? [] : picked.includes(menu.commit.hash) ? commits.filter((c) => picked.includes(c.hash)) : [menu.commit];
  const many = targets.length > 1 ? ` ${targets.length} commits` : '';
  const switchable = menu ? (refsOf.get(menu.commit.hash) ?? []).filter((r) => r.kind !== 'tag' && !(r.kind === 'branch' && r.name === status.branch)) : [];
  const item = (label: string, run: () => void, disabled = false, command?: string): JSX.Element => (
    <DropdownMenuItem
      key={label}
      disabled={disabled}
      onSelect={() => {
        setMenu(null);
        ref.current?.focus();
        run();
      }}
    >
      <CommandLabel label={label} command={command} />
    </DropdownMenuItem>
  );

  return (
    <>
      <div
        ref={ref}
        className="git-graph"
        role="listbox"
        tabIndex={0}
        aria-label="Histórico de commits"
        aria-activedescendant={index >= 0 ? `${tabKey}-commit-${index}` : undefined}
        data-testid="git-graph"
        onScroll={onScroll}
        onKeyDown={onKeyDown}
      >
        <div style={{ height: rows.length * ROW, position: 'relative' }}>
          {rows.slice(first, last).map((row, i) => {
            const at = first + i;
            const commit = byHash.get(row.id);
            const isHead = row.id === status.head;
            return (
              <div
                key={row.id}
                id={`${tabKey}-commit-${at}`}
                role="option"
                aria-selected={row.id === selected || picked.includes(row.id)}
                className={`git-commit ${row.id === selected || picked.includes(row.id) ? 'selected' : ''} ${suspects && !suspects.has(row.id) ? 'dimmed' : ''}`}
                style={{ top: at * ROW, height: ROW }}
                data-testid={stashOf.has(row.id) ? 'git-stash-row' : commit ? 'git-commit' : 'git-local'}
                onClick={(e) => choose(at, e)}
                onContextMenu={(e) => {
                  e.preventDefault();
                  openMenu(commit, menuAt(e));
                }}
              >
                <Lanes row={row} width={width} head={isHead} merge={(commit?.parents.length ?? 0) > 1} />
                {commit ? (
                  <>
                    {isHead && !status.branch && (
                      <span className="git-ref current" title="Commit atual, sem branch">
                        <Check size={11} /> HEAD
                      </span>
                    )}
                    {markOf(row.id) && (
                      <span className={`git-ref bisect-${markOf(row.id)![0]}`} title={markOf(row.id)![1]} data-testid="git-bisect-mark">
                        {markOf(row.id)![0]}
                      </span>
                    )}
                    {stashOf.has(row.id) && <span className="git-ref tag">stash</span>}
                    <Labels tabKey={tabKey} busy={blocked} refs={refsOf.get(row.id) ?? EMPTY_REFS} current={status.branch} onSwitch={(r) => void switchTo(tabKey, r)} />
                    <span className="git-subject" title={commit.subject}>
                      {commit.subject}
                    </span>
                    <span className="git-author">{commit.author}</span>
                    <time className="git-date">{date.format(commit.date * 1000)}</time>
                  </>
                ) : (
                  <span className="git-subject">
                    <strong>Alterações locais</strong> {status.files.length === 0 ? '(nenhuma)' : `(${new Set(status.files.map((f) => f.path)).size}${status.truncated ? '+' : ''} ${status.files.length === 1 ? 'arquivo' : 'arquivos'})`}
                  </span>
                )}
              </div>
            );
          })}
        </div>
      </div>
      {menu && menuStash && <StashMenu tabKey={tabKey} stash={menuStash} at={menu.at} onClose={() => setMenu(null)} />}
      {menu && !menuStash && (
        <ContextMenu at={menu.at} onClose={() => setMenu(null)} testId="git-commit-menu">
          {item('Criar branch aqui…', () => useStore.getState().updateGit(tabKey, { form: { kind: 'branch', start: menu.commit.hash } }), busy, 'branch')}
          {item('Criar tag aqui…', () => useStore.getState().updateGit(tabKey, { form: { kind: 'tag', start: menu.commit.hash } }), busy, 'tag')}
          {currentRef && menu.commit.hash !== status.head && item(`Levar ${currentRef.name} até aqui…`, () => askReset(tabKey, menu.commit), blocked, 'reset')}
          {currentRef && menu.commit.hash === status.head && previous && item('Desfazer este commit…', () => askReset(tabKey, previous, 1), blocked, 'reset HEAD~1')}
          {currentRef && item(`Reorganizar daqui até ${currentRef.name}…`, () => void askRewrite(tabKey, menu.commit.hash), blocked, 'rebase -i')}
          {bisect ? (
            <>
              {item('Marcar como bom', () => void markBisect(tabKey, 'good', menu.commit.hash), busy, 'bisect good')}
              {item('Marcar como ruim', () => void markBisect(tabKey, 'bad', menu.commit.hash), busy, 'bisect bad')}
            </>
          ) : (
            item('Procurar o commit que quebrou…', () => useStore.getState().updateGit(tabKey, { form: { kind: 'bisect', bad: status.head, good: menu.commit.hash === status.head ? null : menu.commit.hash } }), blocked, 'bisect')
          )}
          {targets.length === 2 ? item('Comparar os dois commits', () => compare(targets[1]!.hash, targets[0]!.hash), false, 'diff') : status.head && menu.commit.hash !== status.head && item(`Comparar com ${status.branch ?? 'o commit atual'}`, () => compare(menu.commit.hash, status.head!), false, 'diff')}
          {item(`Reverter${many}…`, () => void replay(tabKey, 'revert', targets), blocked, 'revert')}
          {item(`Copiar${many} para ${status.branch ?? 'o commit atual'}…`, () => void replay(tabKey, 'cherryPick', targets), blocked || menu.commit.hash === status.head, 'cherry-pick')}
          {currentRef && switchable.map((r) => item(`Juntar ${r.name} com ${currentRef.name}…`, () => askJoin(tabKey, r, currentRef), blocked, 'merge / rebase'))}
          {switchable.map((r) => item(`Trocar para ${r.name}`, () => void switchTo(tabKey, r), busy, 'switch'))}
          {item(`Copiar hash (${shortHash(menu.commit.hash)})`, () => copyText(menu.commit.hash))}
        </ContextMenu>
      )}
    </>
  );
}
