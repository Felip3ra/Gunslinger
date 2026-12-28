import type { EnvironmentProfile } from '@shared/env-profiles';
import type { SaveResult, SecretChange, SecretState } from '@shared/model';
import type { SecretStore } from '../ssh/secret-store';

export const ENVIRONMENT_SECRETS_FILE = 'environment-secrets.json';

export interface EnvironmentsConfig {
  environments(): EnvironmentProfile[];
  save(list: EnvironmentProfile[]): Promise<SaveResult>;
}

const secretId = (envId: string, name: string): string => `${envId}/${name}`;

/**
 * Variáveis secretas dos ambientes: o settings.json guarda só os nomes, e os valores ficam cifrados pelo
 * cofre do sistema. Os valores nunca voltam ao renderer; entram apenas no ambiente do shell.
 */
export class EnvironmentSecrets {
  constructor(
    private readonly config: EnvironmentsConfig,
    private readonly store: SecretStore,
  ) {}

  start(): Promise<void> {
    return this.store.load();
  }

  async save(env: EnvironmentProfile, changes: Record<string, SecretChange>): Promise<SaveResult> {
    const names = new Set(env.secrets);
    for (const name of names) {
      if (changes[name]?.action === 'clear') return { ok: false, error: `Remova ${name} da lista em vez de apagar o valor.` };
      if (changes[name]?.action !== 'set' && this.store.state(secretId(env.id, name)) !== 'saved') return { ok: false, error: `Informe o valor da variável secreta ${name}.` };
    }
    const toSet = [...names].flatMap((name) => {
      const change = changes[name];
      return change?.action === 'set' ? [[name, change.value] as const] : [];
    });
    const error = toSet.length > 0 ? this.store.storeError() : null;
    if (error) return { ok: false, error };
    try {
      // Segredo antes do settings.json: se a gravação falhar, nenhum nome fica sem valor.
      for (const [name, value] of toSet) await this.store.put(secretId(env.id, name), value);
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) };
    }
    const list = this.config.environments();
    const old = list.find((e) => e.id === env.id);
    // Uma variável secreta não pode continuar também em texto puro.
    const clean = { ...env, variables: Object.fromEntries(Object.entries(env.variables).filter(([n]) => !names.has(n))) };
    const saved = await this.config.save(old ? list.map((e) => (e.id === env.id ? clean : e)) : [...list, clean]);
    if (saved.ok) await this.store.remove((old?.secrets ?? []).filter((n) => !names.has(n)).map((n) => secretId(env.id, n)));
    return saved;
  }

  async delete(envId: string): Promise<SaveResult> {
    const list = this.config.environments();
    const old = list.find((e) => e.id === envId);
    if (!old) return { ok: false, error: 'Ambiente não encontrado.' };
    const saved = await this.config.save(list.filter((e) => e.id !== envId));
    if (saved.ok) await this.store.remove(old.secrets.map((n) => secretId(envId, n)));
    return saved;
  }

  states(envId: string): Record<string, SecretState> {
    const env = this.config.environments().find((e) => e.id === envId);
    return Object.fromEntries((env?.secrets ?? []).map((n) => [n, this.store.state(secretId(envId, n))]));
  }

  /** Variáveis para o processo do shell. Lança se um segredo não puder ser lido: rodar sem ele poderia acertar o banco errado. */
  variables(envId: string): Record<string, string> | undefined {
    const env = this.config.environments().find((e) => e.id === envId);
    if (!env) return undefined;
    const out = { ...env.variables };
    for (const name of env.secrets) {
      const value = this.store.get(secretId(envId, name));
      if (value === null) throw new Error(`A variável secreta ${name} do ambiente "${env.name}" não pôde ser lida. Defina o valor de novo em Configurações > Ambientes.`);
      out[name] = value;
    }
    return out;
  }
}
