import { Circle, CircleAlert, CircleCheck, CircleMinus, CircleX, LoaderCircle, TriangleAlert } from 'lucide-react';
import { useState } from 'react';
import type { ReleaseRunView, ReleaseStepState } from '@shared/release/types';
import { copyText } from '../../git';
import { cancelRelease, finishRelease, openFolderTerminal, resolveConflict, resumeRelease, saveNotes, stopRelease } from '../../release';

const STATES: Record<ReleaseStepState, [JSX.Element, string]> = {
  pending: [<Circle />, 'não começou'],
  running: [<LoaderCircle className="spin" />, 'em andamento'],
  done: [<CircleCheck />, 'pronta'],
  failed: [<CircleX />, 'falhou'],
  conflict: [<CircleAlert />, 'em conflito'],
  skipped: [<CircleMinus />, 'pulada'],
};

export function RunView({ run, busy }: { run: ReleaseRunView; busy: boolean }): JSX.Element {
  const [remove, setRemove] = useState(true);
  const { folder, conflict, failure, running, assembled, finished } = run;
  const testing = run.partial && assembled && !finished && !failure;
  const skipped = run.steps.filter((s) => s.state === 'skipped');
  const pushed = run.steps.some((s) => s.kind === 'push' && s.state === 'done');
  const missing = (run.partial || run.apart) && !folder && run.steps[0]!.state === 'done';
  const locked = busy || running;
  return (
    <>
      <ol className="release-steps" data-testid="release-run">
        {run.steps.map((s) => (
          <li key={s.id} className={s.state} data-state={s.state}>
            <span role="img" aria-label={STATES[s.state][1]} title={STATES[s.state][1]}>
              {STATES[s.state][0]}
            </span>
            {s.label}
            <code>{s.command}</code>
          </li>
        ))}
      </ol>
      {!running && conflict && (
        <section className="git-warning" data-testid="release-conflict">
          <p>
            {conflict.subject}: {conflict.files.length > 0 ? `conflito em ${conflict.files.join(', ')}. Resolva no painel Git e volte aqui para continuar.` : 'conflito resolvido. Pode continuar.'}
          </p>
        </section>
      )}
      {!running && failure && (
        <pre className="dialog-detail" role="alert" data-testid="release-failure">
          {failure}
        </pre>
      )}
      {!running && missing && <p className="field-error">A pasta {run.path} não existe mais.</p>}
      {skipped.length > 0 && <p className="git-warning"><TriangleAlert className="inline-icon" /> Ficou de fora, porque a cópia foi pulada: {skipped.map((s) => s.label.replace('Copiar ', '')).join(', ')}. Confira as notas.</p>}
      {testing && (
        <section data-testid="release-testing">
          <p>
            <strong>Montada em {run.path}.</strong> Teste antes de seguir: esta combinação de commits nunca rodou junta. Você pode fechar esta janela e voltar depois.
          </p>
          {folder && folder.extra > 0 && <p className="git-warning"><TriangleAlert className="inline-icon" /> {folder.extra === 1 ? 'Um commit feito' : `${folder.extra} commits feitos`} nesta pasta também {folder.extra === 1 ? 'entra' : 'entram'} na release.</p>}
          {folder && folder.dirty > 0 && <p className="git-warning"><TriangleAlert className="inline-icon" /> Há alterações não commitadas na pasta, que ficam fora da release.</p>}
        </section>
      )}
      {finished && (
        <section data-testid="release-finished">
          <p>
            <strong>{run.target === 'prepare' ? `A versão ${run.version} está pronta em ${run.branch}.` : `A tag ${run.tag} foi criada${pushed ? ` e enviada para ${run.remote}` : ', só neste computador'}.`}</strong>
          </p>
          {run.adjusted.length > 0 && (
            <p className="git-warning">
              <TriangleAlert className="inline-icon" /> O ajuste feito nos conflitos existe só em {run.branch}: {run.adjusted.map((a) => a.replace('Copiar ', '')).join(', ')}. Confira se a sua branch também precisa dele.
            </p>
          )}
          {run.source && (
            <p>
              {run.source.name} foi juntada em {run.branch}, mas não recebeu esse merge{run.steps.some((s) => s.kind === 'version') && ' nem o commit da versão'}. Para continuar nela com a versão nova, junte {run.branch} nela pelo painel Git.
            </p>
          )}
          <div className="release-tools">
            <button className="small" disabled={!run.notes} onClick={() => copyText(run.notes)}>
              Copiar notas
            </button>
            <button className="small" disabled={!run.notes} onClick={() => void saveNotes(run)}>
              Salvar notas…
            </button>
          </div>
          {folder && (
            <label>
              <input type="checkbox" checked={remove} onChange={(e) => setRemove(e.target.checked)} /> Remover a pasta {run.path} <small>{run.apart ? `enquanto ela existir, ${run.branch} não abre em outra pasta` : `a branch ${run.branch} continua`}</small>
            </label>
          )}
        </section>
      )}
      <div className="modal-actions">
        {running ? (
          <button onClick={stopRelease}>Parar</button>
        ) : (
          !pushed && (
            <button disabled={locked} onClick={() => void cancelRelease(run)}>
              Cancelar a release
            </button>
          )
        )}
        <span className="spacer" />
        {!running && folder && <button onClick={() => openFolderTerminal(run)}>Abrir terminal na pasta</button>}
        {!running && conflict && conflict.files.length > 0 && (
          <button className="primary" onClick={() => resolveConflict(run)}>
            Resolver no painel Git
          </button>
        )}
        {finished ? (
          <button className="primary" disabled={locked} onClick={() => void finishRelease(run, remove && !!folder)}>
            Concluir
          </button>
        ) : testing ? (
          <button className="primary" disabled={locked || missing} data-testid="release-publish" onClick={() => void resumeRelease(run, true)}>
            {run.remote ? `Criar ${run.tag} e enviar` : `Criar ${run.tag}`}
          </button>
        ) : (
          !running && (
            <button className={conflict?.files.length ? '' : 'primary'} disabled={locked || missing} onClick={() => void resumeRelease(run, assembled)}>
              Continuar
            </button>
          )
        )}
      </div>
    </>
  );
}
