import type { EnvironmentSecrets } from '../../env/environment-secrets';
import type { IpcRegistry } from '../registry';

/** Perfis de ambiente com variáveis secretas (os valores só entram; nunca voltam ao renderer). */
export function registerEnvironmentHandlers(ipc: IpcRegistry, deps: { environments: EnvironmentSecrets }): void {
  const { environments } = deps;
  ipc.handle('environments:save', ({ environment, secrets }) => environments.save(environment, secrets));
  ipc.handle('environments:delete', ({ id }) => environments.delete(id));
  ipc.handle('environments:secretStates', ({ id }) => environments.states(id));
}
