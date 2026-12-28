import type { CompletionService } from '../../completion/completion-service';
import type { IpcRegistry } from '../registry';

/** Fontes de sugestão que dependem do disco e do Git. */
export function registerCompletionHandlers(ipc: IpcRegistry, deps: { completion: CompletionService }): void {
  ipc.handle('complete:paths', ({ cwd, prefix }) => deps.completion.paths(cwd, prefix));
  ipc.handle('complete:gitBranches', ({ cwd }) => deps.completion.gitBranches(cwd));
}
