import { useEffect, useState } from 'react';
import type { ConflictChoice, SftpConflict } from '@shared/sftp';
import { formatBytes } from '@shared/tunnels';
import { api } from '../api';
import { useStore } from '../store';

const when = (ms: number): string => new Date(ms).toLocaleString('pt-BR');

function Conflict({ conflict }: { conflict: SftpConflict }): JSX.Element {
  const [all, setAll] = useState(false);
  const answer = (choice: ConflictChoice | null): void => {
    useStore.setState((s) => ({ sftpConflicts: s.sftpConflicts.filter((c) => c.conflictId !== conflict.conflictId) }));
    void api.invoke('sftp:resolveConflict', { conflictId: conflict.conflictId, answer: choice && { choice, applyToAll: all } });
  };
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') answer(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });
  return (
    <div className="modal" role="dialog" aria-modal="true" aria-labelledby="sftp-conflict-title" data-testid="sftp-conflict">
      <h2 id="sftp-conflict-title">Já existe um arquivo com esse nome</h2>
      <p>
        <code>{conflict.name}</code>
      </p>
      <p className="hint">
        A copiar: {formatBytes(conflict.source.size)}, {when(conflict.source.mtime)}
        <br />
        No destino: {formatBytes(conflict.target.size)}, {when(conflict.target.mtime)}
      </p>
      {conflict.remaining > 0 && (
        <label className="checkline">
          <input type="checkbox" checked={all} onChange={(e) => setAll(e.target.checked)} />
          Aplicar aos próximos conflitos desta transferência ({conflict.remaining})
        </label>
      )}
      <div className="modal-actions">
        <button onClick={() => answer(null)}>Cancelar transferência</button>
        <button onClick={() => answer('replace')}>Substituir</button>
        <button onClick={() => answer('skip')}>Pular</button>
        <button className="primary" autoFocus onClick={() => answer('keepBoth')}>
          Manter os dois
        </button>
      </div>
    </div>
  );
}

export function SftpConflictDialog(): JSX.Element | null {
  const conflict = useStore((s) => s.sftpConflicts[0]);
  if (!conflict) return null;
  return (
    <div className="modal-backdrop">
      <Conflict key={conflict.conflictId} conflict={conflict} />
    </div>
  );
}
