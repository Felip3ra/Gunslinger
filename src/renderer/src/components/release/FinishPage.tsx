import { TriangleAlert } from 'lucide-react';
import { useEffect, useState } from 'react';
import { titleProblem } from '@shared/pulls/draft';
import { tagFor } from '@shared/release/version';
import type { ReleaseCheck, ReleaseStep } from '@shared/release/types';
import { changeDraft, checkRelease, pullOfDraft, startRelease } from '../../release';
import type { PageProps } from './CommitsPage';
import { PullFields } from './PullFields';

function Steps({ title, steps, testId }: { title: string; steps: readonly ReleaseStep[]; testId: string }): JSX.Element | null {
  if (steps.length === 0) return null;
  return (
    <section aria-label={title} data-testid={testId}>
      <h3>{title}</h3>
      <ol className="release-steps">
        {steps.map((s) => (
          <li key={s.id}>
            {s.label}
            <code>{s.command}</code>
          </li>
        ))}
      </ol>
    </section>
  );
}

export function FinishPage({ view, draft, assembly, busy, onBack }: PageProps & { busy: boolean; onBack: () => void }): JSX.Element {
  const [check, setCheck] = useState<ReleaseCheck | { error: string } | null>(null);
  const { target, remote } = draft;
  const pull = pullOfDraft(view, draft);
  // Texto novo não muda as etapas: só o destino e a falta de um título.
  const { base } = pull;
  const titled = titleProblem(pull.title);
  // `view` muda quando o repositório é relido: a lista é refeita junto.
  useEffect(() => {
    let gone = false;
    setCheck(null);
    void checkRelease().then((c) => !gone && setCheck(c));
    return () => {
      gone = true;
    };
  }, [view, target, remote, base, titled]);
  const ready = check && !('error' in check) ? check : null;
  const tag = tagFor(assembly.version, view.last);
  const label = ready?.partial ? 'Montar a release' : target === 'prepare' ? 'Preparar' : target === 'pull' ? 'Abrir o pull request' : remote ? `Criar ${tag} e enviar` : `Criar ${tag}`;
  return (
    <>
      <fieldset className="release-files">
        <legend>Destino</legend>
        <label>
          <input type="radio" name="release-target" checked={target === 'prepare'} onChange={() => changeDraft({ ...draft, target: 'prepare' })} /> Só preparar <small>sem tag e sem envio; as notas podem ser copiadas ou salvas</small>
        </label>
        <label>
          <input type="radio" name="release-target" checked={target === 'tag'} onChange={() => changeDraft({ ...draft, target: 'tag' })} /> Criar a tag {tag} <small>com as notas dentro dela</small>
        </label>
        <label>
          <input type="radio" name="release-target" checked={target === 'pull'} disabled={view.remotes.length === 0} onChange={() => changeDraft({ ...draft, target: 'pull', remote: remote ?? view.remotes[0] ?? null })} /> Abrir um pull request <small>no GitHub ou no Azure DevOps; a tag {tag} vem depois do merge</small>
        </label>
        {target !== 'prepare' && (
          <label>
            Enviar para{' '}
            <select value={remote ?? ''} data-testid="release-remote" onChange={(e) => changeDraft({ ...draft, remote: e.target.value || null })}>
              {target === 'tag' && <option value="">nenhum lugar: fica só neste computador</option>}
              {view.remotes.map((r) => (
                <option key={r}>{r}</option>
              ))}
            </select>
          </label>
        )}
        {target === 'pull' && <PullFields branches={view.remoteBranches[remote ?? ''] ?? []} value={pull} onChange={(patch) => changeDraft({ ...draft, pull: { ...draft.pull, ...patch } })} />}
      </fieldset>
      {!check && <p role="status">Conferindo o repositório…</p>}
      {check && 'error' in check && <p className="field-error">{check.error}</p>}
      {ready && (
        <>
          <Steps title="Neste computador" steps={ready.steps.filter((s) => !s.remote)} testId="release-local" />
          <Steps title={`Sai daqui, para ${remote}`} steps={ready.steps.filter((s) => s.remote)} testId="release-remote-steps" />
          {ready.partial && <p className="git-warning"><TriangleAlert className="inline-icon" /> Esta combinação de commits nunca foi testada junta. A release para depois de montada, para você testar na pasta dela{target === 'tag' && ' antes de criar a tag'}{target === 'pull' && ' antes de abrir o pull request'}.</p>}
          {ready.warnings.map((w) => (
            <p key={w} className="git-warning">
              <TriangleAlert className="inline-icon" /> {w}
            </p>
          ))}
          {ready.problems.map((p) => (
            <p key={p} className="field-error" role="alert">
              {p}
            </p>
          ))}
        </>
      )}
      <div className="modal-actions">
        <button onClick={onBack}>Voltar</button>
        <button className="primary" data-testid="release-start-button" disabled={!ready || ready.problems.length > 0 || busy} onClick={() => ready && void startRelease(ready)}>
          {label}
        </button>
      </div>
    </>
  );
}
