import { ArrowLeft, ArrowLeftRight } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { GitCompare, GitRef, GitSnapshot } from '@shared/git/types';
import { api } from '../../api';
import { loadDiff, shortHash } from '../../git';
import { useStore } from '../../store';
import type { GitCompareSide, GitCompareView } from '../../store/git-slice';
import { FileList } from './FileList';
import { FoundList, useAnswer } from './Inquiry';

export const sideOf = ({ kind, name, hash }: GitRef): GitCompareSide => ({ ref: { kind, name }, hash });

/** Ponto de partida: a branch atual em relação à principal ou, estando nela, à branch com o commit mais novo. */
export function compareSides({ refs, status }: GitSnapshot): Pick<GitCompareView, 'from' | 'to'> {
  const current = refs.find((r) => r.kind === 'branch' && r.name === status.branch);
  const here: GitCompareSide = current ? sideOf(current) : { ref: null, hash: status.head! };
  const others = refs.filter((r) => r.kind === 'branch' && r !== current);
  const main = others.find((r) => r.name === 'main' || r.name === 'master');
  if (main) return { from: sideOf(main), to: here };
  const upstream = refs.find((r) => r.kind === 'remote' && r.name === status.upstream);
  const other = others[0] ?? upstream;
  return other ? { from: here, to: sideOf(other) } : { from: here, to: here };
}

const GROUPS = [
  ['branch', 'Locais'],
  ['remote', 'Remotas'],
  ['tag', 'Tags'],
] as const;

function SidePicker({ label, side, refs, onChange }: { label: string; side: GitCompareSide; refs: GitRef[]; onChange: (side: GitCompareSide) => void }): JSX.Element {
  const value = side.ref ? `${side.ref.kind}:${side.ref.name}` : side.hash;
  return (
    <select aria-label={label} value={value} onChange={(e) => onChange(sideOf(refs.find((r) => `${r.kind}:${r.name}` === e.target.value)!))}>
      {!side.ref && <option value={side.hash}>commit {shortHash(side.hash)}</option>}
      {GROUPS.map(([kind, title]) => {
        const list = refs.filter((r) => r.kind === kind);
        return (
          list.length > 0 && (
            <optgroup key={kind} label={title}>
              {list.map((r) => (
                <option key={r.name} value={`${kind}:${r.name}`}>
                  {r.name}
                </option>
              ))}
            </optgroup>
          )
        );
      })}
    </select>
  );
}

/** Duas branches, tags ou commits: arquivos diferentes e commits só de cada lado. */
export function Compare({ tabKey, view }: { tabKey: string; view: GitCompareView }): JSX.Element {
  const panelId = useStore((s) => s.gitPanels[tabKey]!.panelId)!;
  const refs = useStore((s) => s.gitPanels[tabKey]!.snapshot!.refs);
  const file = useStore((s) => s.gitPanels[tabKey]!.file);
  const [direct, setDirect] = useState(false);
  const [tab, setTab] = useState<'files' | 'to' | 'from'>('files');
  /** Onde a branch está agora: ela pode ter andado desde que a comparação foi aberta. */
  const hashOf = ({ ref, hash }: GitCompareSide): string => (ref && refs.find((r) => r.kind === ref.kind && r.name === ref.name)?.hash) || hash;
  const [from, to] = [hashOf(view.from), hashOf(view.to)];
  const nameOf = ({ ref, hash }: GitCompareSide): string => ref?.name ?? shortHash(hash);
  const [fromName, toName] = [nameOf(view.from), nameOf(view.to)];
  const answer = useAnswer<GitCompare>(() => api.invoke('git:compare', { panelId, from, to, direct }), [panelId, from, to, direct]);
  const update = useStore((s) => s.updateGit);
  const change = (sides: Partial<GitCompareView>): void => update(tabKey, { view: { ...view, ...sides } });

  // Outra comparação: o diff à mostra era da anterior.
  useEffect(
    () => () => {
      if (useStore.getState().gitPanels[tabKey]?.file?.kind === 'compare') update(tabKey, { file: null, diff: null });
    },
    [tabKey, from, to, direct, update],
  );
  const button = (id: typeof tab, label: string, title?: string): JSX.Element => (
    <button className="small" aria-pressed={tab === id} title={title} data-testid={`compare-${id}`} onClick={() => setTab(id)}>
      {label}
    </button>
  );
  return (
    <section className="git-inquiry" aria-label="Comparar" data-testid="git-compare">
      <header>
        <button className="small" title="Voltar ao grafo" onClick={() => update(tabKey, { view: null })}>
          <ArrowLeft /> Grafo
        </button>
        <SidePicker label="Comparar a partir de" side={view.from} refs={refs} onChange={(side) => change({ from: side })} />
        <button className="icon" title="Inverter os lados" aria-label="Inverter os lados" onClick={() => change({ from: view.to, to: view.from })}>
          <ArrowLeftRight />
        </button>
        <SidePicker label="Comparar com" side={view.to} refs={refs} onChange={(side) => change({ to: side })} />
      </header>
      {from === to ? (
        <p className="git-empty">Os dois lados estão no mesmo commit. Escolha outra branch para comparar.</p>
      ) : !answer ? (
        <p className="git-empty">Comparando…</p>
      ) : !answer.ok ? (
        <p className="git-empty field-error">{answer.message}</p>
      ) : (
        <>
          <header role="group" aria-label="O que mostrar">
            {button('files', `Arquivos (${answer.files.length}${answer.truncated ? '+' : ''})`)}
            {button('to', `Commits só em ${toName} (${answer.onlyTo})`, `O que ${fromName} receberia ao juntar ${toName}`)}
            {button('from', `Só em ${fromName} (${answer.onlyFrom})`)}
          </header>
          {tab === 'files' ? (
            <>
              {answer.unrelated ? (
                <small>Os dois lados não têm nenhum commit em comum.</small>
              ) : (
                <select aria-label="O que comparar nos arquivos" value={String(direct)} onChange={(e) => setDirect(e.target.value === 'true')}>
                  <option value="false">O que {toName} mudou desde que se separou de {fromName}</option>
                  <option value="true">Toda a diferença entre os dois, inclusive o que mudou em {fromName}</option>
                </select>
              )}
              {answer.files.length > 0 ? (
                <FileList label="Arquivos diferentes" files={answer.files} selected={file?.kind === 'compare' ? file.path : undefined} onOpen={(f) => void loadDiff(tabKey, { kind: 'compare', from: answer.base, to, path: f.path, ...(f.oldPath ? { oldPath: f.oldPath } : {}) }, false)} />
              ) : (
                <p className="git-empty">{answer.onlyTo === 0 && !direct ? `${toName} não tem nada que ${fromName} já não tenha.` : 'Nenhum arquivo diferente.'}</p>
              )}
            </>
          ) : (
            <FoundList key={`${tab}${from}${to}`} tabKey={tabKey} query={tab === 'to' ? { kind: 'between', from, to } : { kind: 'between', from: to, to: from }} />
          )}
        </>
      )}
    </section>
  );
}
