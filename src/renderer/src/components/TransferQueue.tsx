import { Download, Upload } from 'lucide-react';
import { useMemo } from 'react';
import { formatEta, type TransferItem } from '@shared/sftp';
import { formatBytes } from '@shared/tunnels';
import { api } from '../api';
import { useStore } from '../store';

/** Linhas mostradas; o cabeçalho traz o total. */
const MAX_ROWS = 200;
const ORDER = { running: 0, failed: 1, waiting: 2, cancelled: 3, done: 4 } as const;
const LABELS: Record<TransferItem['status'], string> = { waiting: 'Na fila', running: '', failed: 'Falhou', cancelled: 'Cancelado', done: 'Concluído' };

function Row({ item, panelId }: { item: TransferItem; panelId: string }): JSX.Element {
  const percent = item.size > 0 ? Math.floor((item.done / item.size) * 100) : 0;
  const eta = item.bytesPerSec > 0 ? formatEta((item.size - item.done) / item.bytesPerSec) : '';
  return (
    <li className="transfer-row" data-testid="transfer-row" data-status={item.status}>
      {item.direction === 'upload' ? <Upload role="img" aria-label="Envio" /> : <Download role="img" aria-label="Download" />}
      <span className="transfer-name" title={item.name}>
        {item.name}
      </span>
      {item.status === 'running' && <progress max={100} value={percent} aria-label={`Progresso de ${item.name}`} />}
      <small className={item.status === 'failed' ? 'field-error' : ''}>
        {item.status === 'running' ? `${percent}% de ${formatBytes(item.size)}${item.bytesPerSec > 0 ? ` · ${formatBytes(Math.round(item.bytesPerSec))}/s` : ''}${eta ? ` · ${eta}` : ''}` : LABELS[item.status]}
        {item.error ? `: ${item.error}` : ''}
      </small>
      {item.status === 'failed' && (
        <button className="small" onClick={() => void api.invoke('sftp:retry', { panelId, id: item.id })}>
          Tentar de novo
        </button>
      )}
      {(item.status === 'running' || item.status === 'waiting' || item.status === 'failed') && (
        <button className="small" aria-label={`Cancelar ${item.name}`} onClick={() => void api.invoke('sftp:cancel', { panelId, id: item.id })}>
          Cancelar
        </button>
      )}
    </li>
  );
}

export function TransferQueue({ tabKey }: { tabKey: string }): JSX.Element | null {
  const transfers = useStore((s) => s.sftpPanels[tabKey]!.transfers);
  const panelId = useStore((s) => s.sftpPanels[tabKey]!.panelId);
  const items = useMemo(() => Object.values(transfers).sort((a, b) => ORDER[a.status] - ORDER[b.status]), [transfers]);
  if (items.length === 0 || !panelId) return null;
  const count = (status: TransferItem['status']): number => items.filter((i) => i.status === status).length;
  const open = count('running') + count('waiting');
  const failed = count('failed');
  const clear = (): void => {
    useStore.getState().updateSftp(tabKey, { transfers: Object.fromEntries(items.filter((i) => i.status !== 'done' && i.status !== 'cancelled').map((i) => [i.id, i])) });
    void api.invoke('sftp:clearFinished', { panelId });
  };
  return (
    <section className="sftp-queue" aria-label="Transferências" data-testid="sftp-queue">
      <header>
        <strong>Transferências</strong>
        <small>
          {open > 0 ? `${open} em andamento` : 'Nada em andamento'} · {count('done')} concluída(s){failed > 0 ? ` · ${failed} com falha` : ''}
        </small>
        <span className="spacer" />
        {failed > 1 && (
          <button className="small" onClick={() => void api.invoke('sftp:retry', { panelId, id: null })}>
            Tentar todas de novo
          </button>
        )}
        {open > 0 && (
          <button className="small" onClick={() => void api.invoke('sftp:cancel', { panelId, id: null })}>
            Cancelar tudo
          </button>
        )}
        <button className="small" onClick={clear}>
          Limpar concluídas
        </button>
      </header>
      <ul>
        {items.slice(0, MAX_ROWS).map((i) => (
          <Row key={i.id} item={i} panelId={panelId} />
        ))}
      </ul>
    </section>
  );
}
