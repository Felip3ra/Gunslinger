import { bisectSteps } from '@shared/git/repos';
import { runGit, selectRow, shortHash } from '../../git';
import { markBisect } from '../../git-repos';
import { useStore } from '../../store';
import { ActionButton } from './ActionButton';

/** Busca em andamento pelo commit que trouxe um problema: diz o que testar e recebe a resposta. */
export function BisectBar({ tabKey }: { tabKey: string }): JSX.Element | null {
  const { bisect, status, commits } = useStore((s) => s.gitPanels[tabKey]!.snapshot)!;
  const busy = useStore((s) => !!s.gitPanels[tabKey]!.running);
  if (!bisect) return null;
  const { bad, good, count, culprit, unclear, start } = bisect;
  const name = (hash: string): string => [shortHash(hash), commits.find((c) => c.hash === hash)?.subject].filter(Boolean).join(' ');
  const head = status.head!;
  const back = /^[0-9a-f]{40,}$/.test(start) ? shortHash(start) : start;
  const missing = [!bad && 'um commit ruim', good.length === 0 && 'um commit bom'].filter(Boolean).join(' e ');
  const steps = bisectSteps(count);
  const mark = (as: 'good' | 'bad' | 'skip', label: string, title: string): JSX.Element => (
    <ActionButton tabKey={tabKey} className="small" disabled={busy} title={title} testId={`git-bisect-${as}`} action={() => ({ type: 'bisectMark', as, hash: head })} onRun={() => void markBisect(tabKey, as, head)}>
      {label}
    </ActionButton>
  );
  return (
    <div className="git-ongoing" role="status" data-testid="git-bisect">
      <div className="git-ongoing-head">
        {culprit ? (
          <span>
            <strong>Primeiro commit ruim:</strong>{' '}
            <button className="link" title="Ver o que ele mudou" onClick={() => void selectRow(tabKey, culprit)}>
              {name(culprit)}
            </button>
          </span>
        ) : unclear ? (
          <span>
            <strong>Não dá para saber qual é:</strong> só restam commits que não puderam ser testados.
          </span>
        ) : missing ? (
          <span>
            <strong>Bisect em andamento.</strong> Falta marcar {missing}: use os botões para o commit atual ou o botão direito no grafo.
          </span>
        ) : (
          <span>
            <strong>Teste agora {name(head)}.</strong> {count} commits suspeitos, cerca de {steps} {steps === 1 ? 'teste' : 'testes'}. O problema aparece?
          </span>
        )}
        <span className="spacer" />
        {!culprit && !unclear && (
          <>
            {mark('good', 'Não: está bom', 'O commit atual funciona')}
            {mark('bad', 'Sim: está ruim', 'O commit atual tem o problema')}
            {mark('skip', 'Não dá para testar', 'Pular o commit atual, por exemplo se ele não compila')}
          </>
        )}
        <ActionButton tabKey={tabKey} className={culprit ? 'primary small' : 'small'} disabled={busy} title={`Terminar a busca e voltar para ${back}`} testId="git-bisect-reset" action={() => ({ type: 'bisectReset' })} onRun={() => void runGit(tabKey, { type: 'bisectReset' })}>
          Encerrar e voltar para {back}
        </ActionButton>
      </div>
    </div>
  );
}
