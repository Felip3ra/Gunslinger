import { useState } from 'react';
import type { EnvironmentProfile } from '@shared/env-profiles';
import { confirmDialog, EMPTY, useStore } from '../../store';
import { api } from '../../api';
import { EnvironmentEditor } from './EnvironmentEditor';

export function Environments(): JSX.Element {
  const environments = useStore((s) => s.config?.settings.environments ?? EMPTY);
  const [editing, setEditing] = useState<EnvironmentProfile | null>(null);
  return (
    <>
      <p className="hint">
        Use pela paleta: "Nova aba com ambiente" (variáveis no processo) ou "Aplicar ambiente" (comandos na
        aba ativa).
      </p>
      <ul className="project-list" data-testid="environment-list">
        {environments.map((env) => (
          <li key={env.id}>
            <div>
              <span className="env-dot" style={{ background: env.color }} /> <strong>{env.name}</strong>
              {env.confirm && <small className="warn-text"> sensível</small>}
              <small>{[...Object.keys(env.variables), ...env.secrets.map((n) => `${n} (secreta)`)].join(', ') || 'sem variáveis'}</small>
            </div>
            <div className="row-actions">
              <button onClick={() => setEditing(env)}>Editar</button>
              <button
                onClick={async () => {
                  if (await confirmDialog('Excluir ambiente', `Excluir "${env.name}"?`, 'Excluir')) {
                    const result = await api.invoke('environments:delete', { id: env.id });
                    if (!result.ok) useStore.getState().pushNotice('error', result.error);
                  }
                }}
              >
                Excluir
              </button>
            </div>
          </li>
        ))}
      </ul>
      {editing ? (
        <EnvironmentEditor key={editing.id || 'novo'} initial={editing} onClose={() => setEditing(null)} />
      ) : (
        <button
          onClick={() => setEditing({ id: '', name: '', color: '#58a6ff', confirm: false, variables: {}, secrets: [] })}
        >
          + Ambiente
        </button>
      )}
    </>
  );
}
