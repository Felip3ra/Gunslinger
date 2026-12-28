import type { TunnelService } from '../../tunnels/tunnel-service';
import type { IpcRegistry } from '../registry';

/** Regras de túnel SSH e o estado delas. */
export function registerTunnelHandlers(ipc: IpcRegistry, deps: { tunnels: TunnelService }): void {
  const { tunnels } = deps;
  ipc.handle('tunnels:list', () => tunnels.list());
  ipc.handle('tunnels:save', ({ rule, confirmedExposure }) => tunnels.save(rule, confirmedExposure));
  ipc.handle('tunnels:delete', ({ id }) => tunnels.delete(id));
  ipc.handle('tunnels:start', ({ id }) => tunnels.start(id));
  ipc.handle('tunnels:stop', ({ id }) => tunnels.stop(id));
}
