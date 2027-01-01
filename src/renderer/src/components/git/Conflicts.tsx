import { Check } from 'lucide-react';
import { useState } from 'react';
import type { GitAction } from '@shared/git/actions';
import type { GitFile } from '@shared/git/types';
import { loadDiff, runGit } from '../../git';
import { abortOp, editFile, markResolved, redoConflict, skipOp, takeSide, takeSides } from '../../git-history';
import { useStore } from '../../store';
import { openMergeTab } from '../../tabs';
import { ActionButton } from './ActionButton';

const TITLES = { merge: 'Merge em andamento', rebase: 'Rebase em andamento', cherryPick: 'Cópia de commits em andamento', revert: 'Reversão em andamento' } as const;
/** Mostrados de uma vez; os outros aparecem conforme estes são resolvidos. */
const MAX_FILES = 100;

/** Operação interrompida: o que falta resolver, de quem é cada lado, e continuar ou abortar. */
export function Conflicts({ tabKey }: { tabKey: string }): JSX.Element | null {
  const { status, sides, resolved } = useStore((s) => s.gitPanels[tabKey]!.snapshot)!;
  const busy = useStore((s) => !!s.gitPanels[tabKey]!.running);
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set());
  const { ongoing } = status;
  const files = status.files.filter((f) => f.group === 'conflict');
  if (!ongoing && files.length === 0) return null;
  const names = sides ?? { ours: 'a versão atual', theirs: 'o stash' };
  const left = files.length === 0 ? 'Nenhum conflito pendente.' : files.length === 1 ? 'Falta resolver 1 arquivo.' : `Faltam ${files.length} arquivos.`;

  const side = (file: GitFile, which: 'ours' | 'theirs'): JSX.Element => {
    const remove = !file.sides?.[which];
    const label = remove ? `Excluir, como em ${names[which]}` : `Ficar com ${names[which]}`;
    return (
      <ActionButton tabKey={tabKey} className="small" disabled={busy} title={label} ariaLabel={`${label}: ${file.path}`} action={() => ({ type: 'takeSide', path: file.path, side: which, remove })} onRun={() => void takeSide(tabKey, file, which, names)}>
        {label}
      </ActionButton>
    );
  };
  // Um arquivo já resolvido sai da lista e da escolha.
  const chosen = files.filter((f) => picked.has(f.path));
  const takeAll = (which: 'ours' | 'theirs'): JSX.Element => (
    <button className="small" disabled={busy || chosen.length === 0} title={`Ficar com ${names[which]} nos arquivos marcados`} onClick={() => void takeSides(tabKey, chosen, which, names).then((done) => done && setPicked(new Set()))}>
      Ficar com {names[which]}…
    </button>
  );
  const proceed: GitAction | null = ongoing && { type: 'continueOp', op: ongoing };
  return (
    <div className="git-ongoing" data-testid="git-ongoing">
      <div className="git-ongoing-head">
        <strong>{ongoing ? `${TITLES[ongoing]}${sides?.step ? ` (${sides.step})` : ''}.` : 'Conflitos.'}</strong> <span>{left}</span>
        <span className="spacer" />
        {proceed && (
          <>
            <ActionButton tabKey={tabKey} className="primary small" disabled={busy || files.length > 0} title={files.length > 0 ? left : 'Concluir com o que foi resolvido'} testId="git-continue" action={() => proceed} onRun={() => void runGit(tabKey, proceed)}>
              Continuar
            </ActionButton>
            {ongoing !== 'merge' && (
              <button className="small" disabled={busy} title="Deixar o commit atual de fora e seguir" onClick={() => void skipOp(tabKey)}>
                Pular…
              </button>
            )}
            <button className="small" disabled={busy} title="Desistir e voltar ao que era antes" data-testid="git-abort" onClick={() => void abortOp(tabKey)}>
              Abortar…
            </button>
          </>
        )}
      </div>
      {files.length > 1 && (
        <div className="git-conflict-all" role="group" aria-label="Vários arquivos" data-testid="git-conflict-all">
          <label>
            <input
              type="checkbox"
              checked={chosen.length === files.length}
              ref={(el) => {
                if (el) el.indeterminate = chosen.length > 0 && chosen.length < files.length;
              }}
              onChange={(e) => setPicked(new Set(e.target.checked ? files.map((f) => f.path) : []))}
            />{' '}
            {chosen.length === 0 ? 'Marcar todos' : chosen.length === 1 ? '1 marcado' : `${chosen.length} marcados`}
          </label>
          {takeAll('ours')}
          {takeAll('theirs')}
        </div>
      )}
      {files.slice(0, MAX_FILES).map((file) => (
        <div key={file.path} className="git-conflict" data-testid="git-file-conflict">
          {files.length > 1 && (
            <input
              type="checkbox"
              aria-label={`Marcar ${file.path}`}
              checked={picked.has(file.path)}
              onChange={(e) => {
                const next = new Set(chosen.map((f) => f.path));
                if (e.target.checked) next.add(file.path);
                else next.delete(file.path);
                setPicked(next);
              }}
            />
          )}
          <button className="link" title="Ver o arquivo com os dois lados" onClick={() => void loadDiff(tabKey, { kind: 'local', group: 'conflict', path: file.path }, false)}>
            {file.path}
          </button>
          <div>
            {file.sides?.ours && file.sides.theirs && (
              <button className="primary small" title="Abrir numa aba para escolher trecho por trecho, vendo os dois lados e o resultado" aria-label={`Resolver: ${file.path}`} onClick={() => openMergeTab(tabKey, file.path)}>
                Resolver
              </button>
            )}
            {side(file, 'ours')}
            {side(file, 'theirs')}
            <button className="small" title="Abrir o arquivo com as marcas de conflito" onClick={() => editFile(tabKey, file.path)}>
              Editar
            </button>
            <ActionButton tabKey={tabKey} className="small" disabled={busy} title="Já editei: marcar como resolvido" ariaLabel={`Marcar como resolvido: ${file.path}`} action={() => ({ type: 'markResolved', paths: [file.path] })} onRun={() => void markResolved(tabKey, file.path)}>
              <Check /> Resolvido
            </ActionButton>
          </div>
        </div>
      ))}
      {resolved.length > 0 && (
        <details className="git-resolved" data-testid="git-resolved">
          <summary>{resolved.length === 1 ? '1 arquivo já resolvido' : `${resolved.length} arquivos já resolvidos`}</summary>
          {resolved.map((path) => (
            <div key={path} className="git-conflict">
              <span className="git-path">{path}</span>
              <div>
                <ActionButton tabKey={tabKey} className="small" disabled={busy} title="Descartar a solução e voltar aos dois lados" ariaLabel={`Refazer: ${path}`} action={() => ({ type: 'redoConflict', path })} onRun={() => void redoConflict(tabKey, path)}>
                  Refazer…
                </ActionButton>
              </div>
            </div>
          ))}
        </details>
      )}
    </div>
  );
}
