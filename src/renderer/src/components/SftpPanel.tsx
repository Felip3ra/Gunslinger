import { useEffect, useRef } from 'react';
import { connectSftp } from '../sftp';
import { hasModalOpen, useStore, type Tab } from '../store';
import { closeTab } from '../tabs';
import { FileColumn } from './FileColumn';
import { TransferQueue } from './TransferQueue';

function Overlay({ tab }: { tab: Tab }): JSX.Element | null {
  if (tab.status === 'running') return null;
  const label = tab.sshLabel ?? 'servidor';
  if (tab.status === 'starting') {
    return (
      <div className="ssh-progress" role="status" data-testid="sftp-progress">
        <span className="spinner" aria-hidden /> Abrindo SFTP em {label}…
      </div>
    );
  }
  const texts = { disconnected: `SFTP desconectado de ${label}`, exited: tab.error ?? 'Conexão encerrada', error: tab.error ?? 'Falha na conexão' };
  return (
    <div className={`tab-overlay ${tab.status === 'error' ? 'error' : ''}`} data-testid={tab.status === 'disconnected' ? 'sftp-disconnected' : 'sftp-error'}>
      <p>{texts[tab.status]}</p>
      <div className="overlay-actions">
        <button className="primary" onClick={() => void connectSftp(tab.key)}>
          {tab.status === 'disconnected' ? 'Conectar' : tab.status === 'exited' ? 'Reconectar' : 'Tentar de novo'}
        </button>
        <button onClick={() => void closeTab(tab.key)}>Fechar</button>
      </div>
    </div>
  );
}

/** Painel SFTP: arquivos desta máquina e do servidor, lado a lado, e a fila de transferências. */
export function SftpPanel({ tab, active, highlight }: { tab: Tab; active: boolean; highlight: boolean }): JSX.Element | null {
  const exists = useStore((s) => !!s.sftpPanels[tab.key]);
  const showHidden = useStore((s) => s.sftpPanels[tab.key]?.showHidden ?? false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!active || hasModalOpen(useStore.getState())) return;
    // Focado pelo teclado (troca de painel): o foco sai do terminal e vai para a lista.
    if (!ref.current?.contains(document.activeElement)) ref.current?.querySelector<HTMLElement>('.sftp-column.remote .sftp-list')?.focus();
  }, [active]);
  if (!exists) return null;
  return (
    <div
      ref={ref}
      className={`terminal-pane sftp-pane ${highlight ? 'focused' : ''}`}
      data-testid="sftp-pane"
      onMouseDown={() => !active && useStore.getState().activate(tab.key)}
      // Soltar fora de uma coluna não faz nada (o padrão do Chromium é abrir o arquivo).
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => e.preventDefault()}
    >
      <div className="sftp-columns">
        <FileColumn tabKey={tab.key} side="local" title="Este computador" />
        <FileColumn tabKey={tab.key} side="remote" title={tab.sshLabel ?? 'Servidor'} />
      </div>
      <label className="checkline sftp-hidden">
        <input type="checkbox" checked={showHidden} onChange={(e) => useStore.getState().updateSftp(tab.key, { showHidden: e.target.checked })} />
        Mostrar arquivos ocultos
      </label>
      <TransferQueue tabKey={tab.key} />
      <Overlay tab={tab} />
    </div>
  );
}
