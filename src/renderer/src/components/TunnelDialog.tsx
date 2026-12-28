import { useEffect, useState } from 'react';
import { isValidHostAddress, tunnelKinds, type TunnelKind, type TunnelRule } from '@shared/model';
import { formatEndpoint, isLoopback, TUNNEL_KIND_LABELS, tunnelProblem } from '@shared/tunnels';
import { api } from '../api';
import { confirmDialog, EMPTY, useStore } from '../store';

const HINTS: Record<TunnelKind, string> = {
  local: 'Uma porta desta máquina leva a um serviço que o servidor alcança (ssh -L).',
  remote: 'Uma porta do servidor leva a um serviço que esta máquina alcança (ssh -R).',
  dynamic: 'Proxy SOCKS5 nesta máquina: o navegador sai pela rede do servidor (ssh -D).',
};

const validPort = (n: number | undefined): boolean => n !== undefined && Number.isInteger(n) && n >= 1 && n <= 65535;

function PortField({ label, value, onChange }: { label: string; value: number | undefined; onChange(v: number | undefined): void }): JSX.Element {
  return (
    <label className="field">
      <span>{label} *</span>
      <input aria-label={label} inputMode="numeric" value={value || ''} onChange={(e) => onChange(Number(e.target.value.replace(/\D/g, '')) || undefined)} />
    </label>
  );
}

function TunnelForm({ initial }: { initial: TunnelRule }): JSX.Element {
  const hosts = useStore((s) => s.config?.hosts.hosts ?? EMPTY);
  const rules = useStore((s) => s.config?.hosts.tunnels ?? EMPTY);
  const [draft, setDraft] = useState(initial);
  const [error, setError] = useState<string | null>(null);
  const close = (): void => useStore.setState({ tunnelDialog: null });
  const set = (partial: Partial<TunnelRule>): void => {
    setDraft({ ...draft, ...partial });
    setError(null);
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape' && !useStore.getState().dialog) {
        e.stopPropagation();
        close();
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, []);

  const save = async (): Promise<void> => {
    const { targetHost, targetPort, ...base } = draft;
    const rule: TunnelRule = {
      ...base,
      id: draft.id || crypto.randomUUID(),
      name: draft.name.trim(),
      bindAddress: draft.bindAddress.trim(),
      ...(draft.kind === 'dynamic' ? {} : { targetHost: targetHost?.trim(), targetPort }),
    };
    if (!rule.name) return setError('Informe o nome do túnel.');
    if (!hosts.some((h) => h.id === rule.hostId)) return setError('Escolha o host.');
    if (!isValidHostAddress(rule.bindAddress)) return setError('Endereço de escuta inválido.');
    if (!validPort(rule.bindPort)) return setError('Porta de escuta fora de 1–65535.');
    if (rule.kind !== 'dynamic' && !isValidHostAddress(rule.targetHost ?? '')) return setError('Endereço de destino inválido.');
    if (rule.kind !== 'dynamic' && !validPort(rule.targetPort)) return setError('Porta de destino fora de 1–65535.');
    const problem = tunnelProblem(rule, rules, true);
    if (problem) return setError(problem);
    const exposed = !isLoopback(rule.bindAddress);
    if (exposed) {
      const where = formatEndpoint(rule.bindAddress, rule.bindPort);
      const message =
        rule.kind === 'remote'
          ? `Outras máquinas da rede do servidor poderão usar este túnel em ${where} e chegar a ${rule.targetHost} por esta máquina.`
          : `Outras máquinas da sua rede poderão usar este túnel em ${where}, com a sua conexão ao servidor. O firewall do sistema também pode pedir permissão.`;
      if (!(await confirmDialog('Expor o túnel na rede?', message, 'Expor na rede'))) return;
    }
    const result = await api.invoke('tunnels:save', { rule, confirmedExposure: exposed });
    if (result.ok) close();
    else setError(result.error);
  };

  const remote = draft.kind === 'remote';
  return (
    <form
      className="modal wide"
      role="dialog"
      aria-modal="true"
      aria-labelledby="tunnel-form-title"
      data-testid="tunnel-form"
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
    >
      <h2 id="tunnel-form-title">{initial.id ? 'Editar túnel' : 'Novo túnel'}</h2>
      <div className="field-row">
        <label className="field">
          <span>Nome *</span>
          <input autoFocus aria-label="Nome do túnel" placeholder="Postgres homolog" value={draft.name} onChange={(e) => set({ name: e.target.value })} />
        </label>
        <label className="field">
          <span>Host *</span>
          <select aria-label="Host do túnel" value={draft.hostId} onChange={(e) => set({ hostId: e.target.value })}>
            <option value="">— escolha —</option>
            {hosts.map((h) => (
              <option key={h.id} value={h.id}>
                {h.name}
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          <span>Tipo</span>
          <select aria-label="Tipo do túnel" value={draft.kind} onChange={(e) => set({ kind: e.target.value as TunnelKind })}>
            {tunnelKinds.map((k) => (
              <option key={k} value={k}>
                {TUNNEL_KIND_LABELS[k]}
              </option>
            ))}
          </select>
        </label>
      </div>
      <p className="hint">{HINTS[draft.kind]}</p>
      <div className="field-row">
        <label className="field">
          <span>Escutar em ({remote ? 'servidor' : 'esta máquina'})</span>
          <input aria-label="Endereço de escuta" value={draft.bindAddress} onChange={(e) => set({ bindAddress: e.target.value })} />
        </label>
        <PortField label="Porta de escuta" value={draft.bindPort} onChange={(v) => set({ bindPort: v ?? 0 })} />
      </div>
      {draft.kind !== 'dynamic' && (
        <div className="field-row">
          <label className="field">
            <span>Destino (visto {remote ? 'desta máquina' : 'pelo servidor'}) *</span>
            <input aria-label="Endereço de destino" placeholder={remote ? '127.0.0.1' : 'db.interno'} value={draft.targetHost ?? ''} onChange={(e) => set({ targetHost: e.target.value })} />
          </label>
          <PortField label="Porta de destino" value={draft.targetPort} onChange={(v) => set({ targetPort: v })} />
        </div>
      )}
      <label className="checkline">
        <input type="checkbox" checked={draft.autoStart} onChange={(e) => set({ autoStart: e.target.checked })} />
        Ligar ao abrir uma aba deste host
      </label>
      {error && (
        <p className="field-error" role="alert">
          {error}
        </p>
      )}
      <div className="modal-actions">
        <button type="button" onClick={close}>
          Cancelar
        </button>
        <button type="submit" className="primary">
          Salvar
        </button>
      </div>
    </form>
  );
}

export function TunnelDialog(): JSX.Element | null {
  const rule = useStore((s) => s.tunnelDialog);
  if (!rule) return null;
  return (
    <div className="modal-backdrop">
      <TunnelForm key={rule.id || 'novo'} initial={rule} />
    </div>
  );
}
