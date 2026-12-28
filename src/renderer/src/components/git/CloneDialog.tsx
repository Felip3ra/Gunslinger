import { useEffect, useRef, useState } from 'react';
import { remoteUrlProblem } from '@shared/git/actions';
import { folderFromUrl, folderNameProblem, type GitSetupResult } from '@shared/git/repos';
import { api } from '../../api';
import { errorText } from '../../git';
import { cloneInTerminal } from '../../git-repos';
import { useStore } from '../../store';
import { openGitTab } from '../../tabs';

/** Depois disso, o clone pode estar esperando uma senha que o app não pede. */
const HINT_AFTER_MS = 15_000;

function Body({ parent: initial }: { parent: string }): JSX.Element {
  const [url, setUrl] = useState('');
  const [parent, setParent] = useState(initial);
  /** null: o nome que sai do endereço. */
  const [typed, setTyped] = useState<string | null>(null);
  const [submodules, setSubmodules] = useState(false);
  const [running, setRunning] = useState(false);
  const [progress, setProgress] = useState('');
  const [slow, setSlow] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const busy = useRef(false);
  const name = typed ?? folderFromUrl(url);
  const problem = url ? (remoteUrlProblem(url) ?? (name || typed !== null ? folderNameProblem(name) : null)) : null;
  const ready = !!url.trim() && !!parent.trim() && !!name && !problem;
  const request = { url: url.trim(), parent: parent.trim(), name, submodules };

  useEffect(() => api.on('git:cloneProgress', ({ line }) => (setProgress(line), setSlow(false))), []);
  useEffect(() => {
    if (!running) return;
    setSlow(false);
    const timer = setTimeout(() => setSlow(true), HINT_AFTER_MS);
    return () => clearTimeout(timer);
  }, [running, progress]);
  // Fechar cancela: um clone sem tela não teria como ser acompanhado.
  const cancel = (): void => {
    if (busy.current) void api.invoke('git:cancelClone');
    else useStore.setState({ gitClone: null });
  };
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      e.stopPropagation();
      if (!busy.current) useStore.setState({ gitClone: null });
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, []);

  const start = async (): Promise<void> => {
    if (!ready || busy.current) return;
    busy.current = true;
    setRunning(true);
    setError(null);
    setProgress('');
    const r = await api.invoke('git:clone', request).catch((err): GitSetupResult => ({ ok: false, message: errorText(err) }));
    busy.current = false;
    setRunning(false);
    if (!r.ok) return setError(r.message);
    useStore.setState({ gitClone: null });
    await openGitTab(r.path);
  };
  return (
    <div className="modal-backdrop">
      <form
        className="modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="git-clone-title"
        data-testid="git-clone"
        onSubmit={(e) => {
          e.preventDefault();
          void start();
        }}
      >
        <h2 id="git-clone-title">Clonar repositório</h2>
        <label className="field">
          <span>Endereço</span>
          <input autoFocus disabled={running} value={url} placeholder="https://… ou git@…" onChange={(e) => setUrl(e.target.value)} />
        </label>
        <div className="field-row">
          <label className="field">
            <span>Criar dentro de</span>
            <input disabled={running} value={parent} onChange={(e) => setParent(e.target.value)} />
          </label>
          <button type="button" className="git-clone-pick" disabled={running} onClick={() => void api.invoke('projects:pickFolder').then((p) => p && setParent(p))}>
            Escolher…
          </button>
        </div>
        <label className="field">
          <span>Nome da pasta</span>
          <input disabled={running} value={name} onChange={(e) => setTyped(e.target.value)} />
        </label>
        <label>
          <input type="checkbox" disabled={running} checked={submodules} onChange={(e) => setSubmodules(e.target.checked)} /> Baixar também os submódulos
        </label>
        {problem && (
          <p className="field-error" role="alert">
            {problem}
          </p>
        )}
        {error && (
          <pre className="dialog-detail" role="alert" data-testid="git-clone-error">
            {error}
          </pre>
        )}
        {running && (
          <p role="status">
            <span className="spinner" aria-hidden /> {progress || 'Conectando…'}
          </p>
        )}
        {running && slow && <small>Está demorando. Se o Git estiver esperando uma senha, cancele e faça pelo terminal.</small>}
        <div className="modal-actions">
          <button type="button" onClick={cancel}>
            {running ? 'Cancelar o clone' : 'Cancelar'}
          </button>
          <button
            type="button"
            title="Abre um terminal na pasta com o comando escrito, sem executar"
            disabled={!ready || running}
            onClick={() => {
              useStore.setState({ gitClone: null });
              void cloneInTerminal(request);
            }}
          >
            Fazer pelo terminal
          </button>
          <button className="primary" disabled={!ready || running}>
            Clonar
          </button>
        </div>
      </form>
    </div>
  );
}

export function CloneDialog(): JSX.Element | null {
  const clone = useStore((s) => s.gitClone);
  return clone && <Body parent={clone.parent} />;
}
