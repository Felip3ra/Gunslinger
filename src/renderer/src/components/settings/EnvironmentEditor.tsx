import { X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { looksSecret, parseVariablesText, variablesToText, type EnvironmentProfile } from '@shared/env-profiles';
import type { SecretChange, SecretState } from '@shared/model';
import { api } from '../../api';
import { ColorPicker } from '../ColorPicker';

interface SecretRow {
  key: string;
  name: string;
  /** Vazio mantém o valor salvo. */
  value: string;
  saved: boolean;
}

const VAR_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;

export function EnvironmentEditor({ initial, onClose }: { initial: EnvironmentProfile; onClose: () => void }): JSX.Element {
  const [draft, setDraft] = useState(initial);
  const [text, setText] = useState(variablesToText(initial.variables));
  const [secrets, setSecrets] = useState<SecretRow[]>(initial.secrets.map((name) => ({ key: name, name, value: '', saved: true })));
  const [states, setStates] = useState<Record<string, SecretState>>({});
  const [errors, setErrors] = useState<string[]>([]);
  const [moved, setMoved] = useState(false);

  useEffect(() => {
    if (initial.id && initial.secrets.length > 0) void api.invoke('environments:secretStates', { id: initial.id }).then(setStates).catch(() => undefined);
  }, [initial]);

  const plain = parseVariablesText(text).variables;
  const suspicious = Object.keys(plain).filter((name) => looksSecret(name, plain[name]!));
  const patchRow = (key: string, patch: Partial<SecretRow>): void => setSecrets((rows) => rows.map((r) => (r.key === key ? { ...r, ...patch } : r)));

  const moveToSecrets = (): void => {
    setSecrets((rows) => [
      ...rows.filter((r) => !suspicious.includes(r.name)),
      ...suspicious.map((name) => ({ key: crypto.randomUUID(), name, value: plain[name]!, saved: false })),
    ]);
    setText(variablesToText(Object.fromEntries(Object.entries(plain).filter(([name]) => !suspicious.includes(name)))));
    setMoved(true);
  };

  const submit = async (): Promise<void> => {
    const parsed = parseVariablesText(text);
    const problems = [...parsed.errors];
    if (!draft.name.trim()) problems.unshift('Informe o nome.');
    const names = secrets.map((r) => r.name.trim());
    for (const row of secrets) {
      const name = row.name.trim();
      if (!VAR_NAME.test(name)) problems.push(`Nome de variável secreta inválido: ${name || '(vazio)'}`);
      else if (names.filter((n) => n === name).length > 1 || name in parsed.variables) problems.push(`Variável repetida: ${name}`);
      else if (!row.saved && !row.value) problems.push(`Informe o valor da variável secreta ${name}.`);
    }
    if (problems.length > 0) return setErrors([...new Set(problems)]);
    const environment: EnvironmentProfile = { ...draft, id: draft.id || crypto.randomUUID(), name: draft.name.trim(), variables: parsed.variables, secrets: names };
    const changes: Record<string, SecretChange> = Object.fromEntries(
      secrets.map((r) => [r.name.trim(), r.value ? { action: 'set' as const, value: r.value } : { action: 'keep' as const }]),
    );
    const result = await api.invoke('environments:save', { environment, secrets: changes });
    if (!result.ok) return setErrors([result.error]);
    onClose();
  };

  return (
    <form
      className="profile-editor"
      data-testid="environment-editor"
      onSubmit={(e) => {
        e.preventDefault();
        void submit().catch((err: unknown) => setErrors([err instanceof Error ? err.message : String(err)]));
      }}
    >
      <div className="field-row">
        <label className="field">
          <span>Nome *</span>
          <input aria-label="Nome do ambiente" value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} />
        </label>
        <label className="field">
          <span>Cor</span>
          <ColorPicker label="Cor do ambiente" value={draft.color} onChange={(color) => setDraft({ ...draft, color })} />
        </label>
      </div>
      <label className="checkline">
        <input type="checkbox" checked={draft.confirm} onChange={(e) => setDraft({ ...draft, confirm: e.target.checked })} /> Ambiente sensível: pedir
        confirmação ao aplicar
      </label>
      <label className="field">
        <span>Variáveis (uma por linha, NOME=valor; ficam em texto puro no settings.json)</span>
        <textarea aria-label="Variáveis do ambiente" rows={5} spellCheck={false} value={text} onChange={(e) => setText(e.target.value)} />
      </label>
      {suspicious.length > 0 && (
        <p className="warn-text" data-testid="environment-suspicious">
          {suspicious.join(', ')} {suspicious.length === 1 ? 'parece ter' : 'parecem ter'} segredo.{' '}
          <button type="button" onClick={moveToSecrets}>
            Guardar cifrado
          </button>
        </p>
      )}
      <fieldset className="variables">
        <legend>Variáveis secretas (cifradas nesta máquina)</legend>
        {secrets.map((row) => (
          <div className="kv-row" key={row.key} data-testid="environment-secret">
            <input aria-label="Nome da variável secreta" spellCheck={false} value={row.name} disabled={row.saved} onChange={(e) => patchRow(row.key, { name: e.target.value })} />
            <input
              aria-label={`Valor de ${row.name || 'variável secreta'}`}
              type="password"
              autoComplete="off"
              value={row.value}
              placeholder={!row.saved ? 'valor' : states[row.name] === 'unavailable' ? 'ilegível nesta máquina: informe de novo' : 'salvo (deixe vazio para manter)'}
              onChange={(e) => patchRow(row.key, { value: e.target.value })}
            />
            <button className="icon" type="button" title="Remover" aria-label={`Remover ${row.name || 'variável secreta'}`} onClick={() => setSecrets((rows) => rows.filter((r) => r.key !== row.key))}>
              <X />
            </button>
          </div>
        ))}
        <button type="button" onClick={() => setSecrets((rows) => [...rows, { key: crypto.randomUUID(), name: '', value: '', saved: false }])}>
          + Variável secreta
        </button>
      </fieldset>
      {moved && <p className="hint">O valor sai do settings.json ao salvar. Snapshots antigos do histórico e o settings.json.bak ainda podem ter o texto puro.</p>}
      {errors.map((err) => (
        <p key={err} className="field-error">
          {err}
        </p>
      ))}
      <div className="modal-actions">
        <button type="button" onClick={onClose}>
          Cancelar
        </button>
        <button type="submit" className="primary">
          Salvar ambiente
        </button>
      </div>
    </form>
  );
}
