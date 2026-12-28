import { useEffect, useState } from 'react';
import { modeToOctal, modeToText, parseOctal, type ChmodScope } from '@shared/sftp';
import { api } from '../api';
import { refresh } from '../sftp';
import { useStore } from '../store';
import type { SftpPermissionsRequest } from '../store/sftp-slice';

const WHO = [
  ['Dono', 6],
  ['Grupo', 3],
  ['Outros', 0],
] as const;
const WHAT = [
  ['leitura', 4],
  ['escrita', 2],
  ['execução', 1],
] as const;

function PermissionsForm({ request }: { request: SftpPermissionsRequest }): JSX.Element {
  const [octal, setOctal] = useState(modeToOctal(request.mode));
  const [recursive, setRecursive] = useState<ChmodScope | ''>('');
  const [error, setError] = useState<string | null>(null);
  const mode = parseOctal(octal);
  const close = (): void => useStore.setState({ sftpPermissions: null });
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') close();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const save = async (): Promise<void> => {
    const panelId = useStore.getState().sftpPanels[request.tabKey]?.panelId;
    if (mode === null || !panelId) return;
    const result = await api.invoke('sftp:chmod', { panelId, paths: request.paths, mode, recursive: recursive || null }).catch((err: Error) => ({ ok: false as const, error: err.message }));
    if (!result.ok) return setError(result.error);
    close();
    await refresh(request.tabKey, 'remote');
  };

  return (
    <form
      className="modal"
      role="dialog"
      aria-modal="true"
      aria-labelledby="sftp-permissions-title"
      data-testid="sftp-permissions"
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
    >
      <h2 id="sftp-permissions-title">Permissões</h2>
      <p className="hint">{request.paths.length === 1 ? request.paths[0] : `${request.paths.length} itens`}</p>
      {WHO.map(([who, shift]) => (
        <div key={who} className="permission-row">
          <span>{who}</span>
          {WHAT.map(([what, bit]) => {
            const value = bit << shift;
            return (
              <label key={what} className="checkline">
                <input
                  type="checkbox"
                  aria-label={`${who}: ${what}`}
                  disabled={mode === null}
                  checked={((mode ?? 0) & value) !== 0}
                  onChange={() => setOctal(modeToOctal((mode ?? 0) ^ value))}
                />
                {what}
              </label>
            );
          })}
        </div>
      ))}
      <label className="field">
        <span>Valor octal {mode !== null && <code>{modeToText(mode)}</code>}</span>
        <input aria-label="Valor octal" aria-invalid={mode === null} value={octal} onChange={(e) => setOctal(e.target.value)} />
      </label>
      {request.hasDirs && (
        <label className="field">
          <span>Aplicar ao conteúdo das pastas</span>
          <select aria-label="Aplicar ao conteúdo das pastas" value={recursive} onChange={(e) => setRecursive(e.target.value as ChmodScope | '')}>
            <option value="">Não, só ao que foi escolhido</option>
            <option value="files">Só aos arquivos</option>
            <option value="dirs">Só às pastas</option>
            <option value="all">A arquivos e pastas</option>
          </select>
        </label>
      )}
      {error && <p className="field-error">{error}</p>}
      <div className="modal-actions">
        <button type="button" onClick={close}>
          Cancelar
        </button>
        <button type="submit" className="primary" disabled={mode === null}>
          Aplicar
        </button>
      </div>
    </form>
  );
}

export function SftpPermissionsDialog(): JSX.Element | null {
  const request = useStore((s) => s.sftpPermissions);
  if (!request) return null;
  return (
    <div className="modal-backdrop">
      <PermissionsForm request={request} />
    </div>
  );
}
