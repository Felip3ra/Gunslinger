import { useEffect, useMemo, useState } from 'react';
import { formatTarget } from '@shared/ssh-hosts';
import { EMPTY, activeTab, useStore } from '../store';
import { panesOf } from '../layout/layout';
import type { RunnableCommand } from '@shared/runnable';
import { initialValues, planMultiTarget, type MultiTarget } from '../run-plan';
import { runInTargets } from '../run-command';
import { profileName } from '../tabs';
import { useArmedAfterKeyup, useBlockUnarmedKeys } from './use-armed';

const idOf = (t: MultiTarget): string => (t.kind === 'pane' ? t.key : `host:${t.hostId}`);

function RunInForm({ command }: { command: RunnableCommand }): JSX.Element {
  const tabs = useStore((s) => s.tabs);
  const groups = useStore((s) => s.groups);
  const profiles = useStore((s) => s.profiles);
  const hosts = useStore((s) => s.config?.hosts.hosts ?? EMPTY);
  const projects = useStore((s) => s.config?.projects.projects ?? EMPTY);
  const active = useStore(activeTab);
  const [chosen, setChosen] = useState<string[]>([]);
  const [values, setValues] = useState(() => initialValues(command, projects.find((p) => p.id === command.projectId)?.variables ?? {}).values);
  const armed = useArmedAfterKeyup(true);
  useBlockUnarmedKeys(true, armed);
  const close = (): void => useStore.setState({ runIn: null });
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') close();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  /** Terminais vivos, por aba da barra. */
  const byTab = useMemo(
    () =>
      groups.map((g) =>
        panesOf(g.root).flatMap((key): (MultiTarget & { kind: 'pane' })[] => {
          const tab = tabs.find((t) => t.key === key);
          if (!tab || tab.kind === 'sftp' || tab.kind === 'git' || tab.status !== 'running' || !tab.sessionId) return [];
          return [{ kind: 'pane', key, label: profileName(tab), cwd: tab.cwd, profileId: tab.kind === 'local' ? tab.profileId : null, projectId: tab.projectId, busy: tab.commandRunning }];
        }),
      ),
    [groups, tabs],
  );
  const openHosts = new Set(tabs.filter((t) => t.kind === 'ssh' && t.status === 'running').map((t) => (t.sshTarget?.kind === 'host' ? t.sshTarget.hostId : '')));
  const closedHosts = hosts.filter((h) => !openHosts.has(h.id)).map((h): MultiTarget => ({ kind: 'host', hostId: h.id, label: h.name }));
  const targets = [...byTab.flat(), ...closedHosts].filter((t) => chosen.includes(idOf(t)));
  const plan = planMultiTarget(command, targets, { profiles, projects }, values);
  const ready = targets.length > 0 && plan.missing.length === 0;

  const option = (t: MultiTarget, detail: string | null): JSX.Element => {
    const id = idOf(t);
    return (
      <label key={id} className="checkline" data-testid="run-in-target">
        <input type="checkbox" checked={chosen.includes(id)} onChange={(e) => setChosen(e.target.checked ? [...chosen, id] : chosen.filter((c) => c !== id))} />
        <span>
          {t.label}
          {t.kind === 'pane' && t.key === active?.key && <em className="hint"> (ativo)</em>}
          {detail && <small className="hint"> {detail}</small>}
        </span>
      </label>
    );
  };

  return (
    <form
      className="modal wide"
      role="dialog"
      aria-modal="true"
      aria-labelledby="run-in-title"
      data-testid="run-in-dialog"
      onSubmit={(e) => {
        e.preventDefault();
        if (!ready) return;
        close();
        void runInTargets(command, plan.items);
      }}
    >
      <h2 id="run-in-title">Executar em… {command.title}</h2>
      <div className="run-in-targets">
        {byTab.map((panes, i) => panes.length > 0 && (
          <fieldset key={groups[i]!.id}>
            <legend>Aba {i + 1}</legend>
            {panes.map((p) => option(p, p.cwd))}
          </fieldset>
        ))}
        {closedHosts.length > 0 && (
          <fieldset>
            <legend>Hosts sem aba aberta</legend>
            {closedHosts.map((t) => {
              const h = hosts.find((x) => t.kind === 'host' && x.id === t.hostId)!;
              return option(t, formatTarget(h.username ?? null, h.address, h.port ?? 22));
            })}
          </fieldset>
        )}
      </div>
      {plan.ask.map((name) => {
        const def = command.variables[name];
        const label = def?.label || name;
        const set = (value: string): void => setValues({ ...values, [name]: value });
        return (
          <label key={name} className="field">
            <span>{label}</span>
            {def && def.options.length > 0 ? (
              <select value={values[name] ?? ''} onChange={(e) => set(e.target.value)}>
                {!def.options.includes(values[name] ?? '') && <option value={values[name] ?? ''}>{values[name] || '— escolha —'}</option>}
                {def.options.map((o) => (
                  <option key={o}>{o}</option>
                ))}
              </select>
            ) : (
              <input value={values[name] ?? ''} aria-invalid={!values[name]?.trim()} onChange={(e) => set(e.target.value)} />
            )}
          </label>
        );
      })}
      {plan.items.length > 0 && (
        <ul className="run-in-preview" aria-label="Prévia por alvo">
          {plan.items.map((item) => (
            <li key={idOf(item.target)} data-testid="run-in-preview">
              <strong>{item.target.label}</strong>
              <pre className="dialog-detail">{[item.cd, item.text].filter(Boolean).join('\n')}</pre>
              {item.warnings.map((w) => (
                <small key={w} className="warning-text">
                  ⚠ {w}
                </small>
              ))}
            </li>
          ))}
        </ul>
      )}
      <div className="modal-actions">
        <button type="button" onClick={close}>
          Cancelar
        </button>
        <button type="submit" className="primary" disabled={!ready}>
          Executar em {targets.length} {targets.length === 1 ? 'alvo' : 'alvos'}
        </button>
      </div>
    </form>
  );
}

/** "Executar em…": escolhe painéis e hosts, mostra o texto de cada um e só envia ao confirmar. */
export function RunInDialog(): JSX.Element | null {
  const command = useStore((s) => s.runIn);
  if (!command) return null;
  return (
    <div className="modal-backdrop">
      <RunInForm key={command.id} command={command} />
    </div>
  );
}
