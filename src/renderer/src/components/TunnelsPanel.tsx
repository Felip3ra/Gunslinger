import { useEffect } from 'react';
import type { Host, TunnelRule } from '@shared/model';
import { describeTunnel, formatBytes, isLoopback, TUNNEL_KIND_LABELS, type TunnelStatus } from '@shared/tunnels';
import { EMPTY, useStore } from '../store';
import { newTunnel } from '../store/tunnels-slice';
import { deleteTunnel, isTunnelOn, toggleTunnel } from '../tunnels';

const STATUS_LABELS: Record<TunnelStatus, string> = { stopped: 'Parado', connecting: 'Conectando…', active: 'Ativo', error: 'Erro' };

export function TunnelRow({ rule }: { rule: TunnelRule }): JSX.Element {
  const state = useStore((s) => s.tunnelStates[rule.id]);
  const status = state?.status ?? 'stopped';
  const on = isTunnelOn(state);
  return (
    <li className="container-row tunnel-row" data-testid="tunnel-row" data-status={status}>
      <span className={`container-state ${status === 'active' ? 'running' : status === 'error' ? 'failed' : 'stopped'}`} aria-hidden />
      <span className="container-name">
        {rule.name} <small>{TUNNEL_KIND_LABELS[rule.kind]}</small>
        {!isLoopback(rule.bindAddress) && (
          <small className="tunnel-exposed" title="Outras máquinas da rede podem usar este túnel">
            ⚠ visível na rede
          </small>
        )}
        <code className="tunnel-route">{describeTunnel(rule)}</code>
        {state?.error && <small className="field-error">{state.error}</small>}
      </span>
      <small className="container-status">
        {STATUS_LABELS[status]}
        {status === 'active' && state && ` · ${state.connections} ${state.connections === 1 ? 'conexão' : 'conexões'} · ↓ ${formatBytes(state.bytesIn)} ↑ ${formatBytes(state.bytesOut)}`}
      </small>
      <button type="button" className="small" onClick={() => void toggleTunnel(rule.id)}>
        {on ? 'Desligar' : status === 'error' ? 'Religar' : 'Ligar'}
      </button>
      <button type="button" className="small" aria-label={`Editar túnel ${rule.name}`} title="Editar" onClick={() => useStore.setState({ tunnelDialog: rule })}>
        ✎
      </button>
      <button
        type="button"
        className="small"
        aria-label={`Duplicar túnel ${rule.name}`}
        title="Duplicar"
        onClick={() => useStore.setState({ tunnelDialog: { ...rule, id: '', name: `${rule.name} (cópia)` } })}
      >
        ⧉
      </button>
      <button type="button" className="small" aria-label={`Excluir túnel ${rule.name}`} title="Excluir" onClick={() => void deleteTunnel(rule)}>
        🗑
      </button>
    </li>
  );
}

/** Túneis de um host, com "Novo túnel" (no painel e no formulário do host). */
export function HostTunnels({ host }: { host: Pick<Host, 'id' | 'name'> }): JSX.Element {
  const all = useStore((s) => s.config?.hosts.tunnels ?? EMPTY);
  const rules = all.filter((t) => t.hostId === host.id);
  return (
    <>
      {rules.length > 0 && (
        <ul className="container-list">
          {rules.map((r) => (
            <TunnelRow key={r.id} rule={r} />
          ))}
        </ul>
      )}
      <button type="button" className="link small" aria-label={`Novo túnel em ${host.name}`} onClick={() => useStore.setState({ tunnelDialog: newTunnel({ hostId: host.id }) })}>
        + Novo túnel
      </button>
    </>
  );
}

export function TunnelsPanel(): JSX.Element | null {
  const open = useStore((s) => s.overlay === 'tunnels');
  const hosts = useStore((s) => s.config?.hosts.hosts ?? EMPTY);
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent): void => {
      const s = useStore.getState();
      if (e.key === 'Escape' && !s.dialog && !s.tunnelDialog && s.sshPrompts.length === 0) useStore.setState({ overlay: null });
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);
  if (!open) return null;
  return (
    <div className="modal-backdrop">
      <div className="modal settings" role="dialog" aria-modal="true" aria-label="Túneis SSH" data-testid="tunnels-panel">
        <header className="settings-header">
          <h2>Túneis SSH</h2>
          <button aria-label="Fechar túneis" onClick={() => useStore.setState({ overlay: null })}>
            ×
          </button>
        </header>
        <p className="hint">Um túnel ligado mantém a conexão com o host mesmo sem aba aberta. Nada é religado sozinho ao reabrir o app.</p>
        {hosts.length === 0 && <p className="empty">Cadastre um host SSH no painel lateral para criar túneis.</p>}
        {hosts.map((h) => (
          <section key={h.id}>
            <h3>{h.name}</h3>
            <HostTunnels host={h} />
          </section>
        ))}
      </div>
    </div>
  );
}
