import { ExternalLink, Rocket } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { HostFailure } from '@shared/pulls/types';
import type { ReleasePageResult, ReleaseRunView } from '@shared/release/types';
import { titleProblem } from '@shared/pulls/draft';
import { api } from '../../api';
import { copyText, errorText } from '../../git';
import { openPage } from '../../pulls';

const failure = (err: unknown): HostFailure => ({ ok: false, problem: 'error', message: errorText(err), command: null });

/** Publica, na página Releases do GitHub, a tag que acabou de ser enviada. */
export function Publish({ cwd, run }: { cwd: string; run: ReleaseRunView }): JSX.Element | null {
  const [found, setFound] = useState<ReleasePageResult | null>(null);
  const [title, setTitle] = useState(run.tag);
  const [draft, setDraft] = useState(false);
  const [prerelease, setPrerelease] = useState(run.version.includes('-'));
  const [sending, setSending] = useState(false);
  const [problem, setProblem] = useState<HostFailure | null>(null);
  useEffect(() => {
    let gone = false;
    void api
      .invoke('release:page', { cwd })
      .catch(failure)
      .then((r) => !gone && setFound(r));
    return () => {
      gone = true;
    };
  }, [cwd, run.tag]);
  // Em outros serviços não existe essa página.
  if (!found || (!found.ok && found.problem === 'unknownHost')) return null;
  if (found.ok && found.page)
    return (
      <section data-testid="release-page">
        <p>
          <strong>{found.page.draft ? `A release ${run.tag} está como rascunho no GitHub.` : `A release ${run.tag} está publicada no GitHub.`}</strong>
        </p>
        <div className="release-tools">
          <button className="small" onClick={() => openPage((found.page as { url: string }).url)}>
            <ExternalLink /> Abrir no navegador
          </button>
          <button className="small" onClick={() => copyText((found.page as { url: string }).url)}>
            Copiar endereço
          </button>
        </div>
      </section>
    );
  const shown = problem ?? (found.ok ? null : found);
  const publish = (): void => {
    setSending(true);
    setProblem(null);
    void api
      .invoke('release:publish', { cwd, title, draft, prerelease })
      .catch(failure)
      .then((r) => {
        setSending(false);
        if (r.ok) setFound(r);
        else setProblem(r);
      });
  };
  return (
    <fieldset className="release-files" data-testid="release-publish-page">
      <legend>Publicar no GitHub</legend>
      <small>Cria a página da versão em Releases, com as notas. É opcional.</small>
      <label className="field">
        <span>Título</span>
        <input value={title} maxLength={1000} onChange={(e) => setTitle(e.target.value)} />
      </label>
      <label>
        <input type="checkbox" checked={prerelease} onChange={(e) => setPrerelease(e.target.checked)} /> Pré-lançamento <small>não aparece como a versão mais recente</small>
      </label>
      <label>
        <input type="checkbox" checked={draft} onChange={(e) => setDraft(e.target.checked)} /> Rascunho <small>só quem pode editar o repositório vê, até você publicar na página</small>
      </label>
      {shown && (
        <p className="field-error" role="alert">
          {shown.message}
          {shown.command && (
            <>
              {' '}
              No terminal: <code>{shown.command}</code>
            </>
          )}
        </p>
      )}
      <div className="release-tools">
        <button className="small" disabled={sending || !!titleProblem(title)} data-testid="release-publish-button" onClick={publish}>
          <Rocket /> {sending ? 'Publicando…' : draft ? 'Salvar rascunho no GitHub' : `Publicar ${run.tag} no GitHub`}
        </button>
      </div>
    </fieldset>
  );
}
