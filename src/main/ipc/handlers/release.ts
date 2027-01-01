import type { ReleaseService } from '../../release/release-service';
import type { IpcRegistry } from '../registry';

/** Janela "Nova release". */
export function registerReleaseHandlers(ipc: IpcRegistry, { release }: { release: ReleaseService }): void {
  ipc.handle('release:view', ({ cwd, start, source, branch }) => release.view(cwd, start, source, branch));
  ipc.handle('release:save', ({ cwd, draft }) => release.saveDraft(cwd, draft));
  ipc.handle('release:check', ({ cwd, request }) => release.check(cwd, request));
  ipc.handle('release:start', ({ cwd, request, draft, seen }) => release.start(cwd, request, draft, seen));
  ipc.handle('release:resume', ({ cwd, publish, head }) => release.resume(cwd, publish, head));
  ipc.handle('release:toPull', ({ cwd, pull }) => release.toPull(cwd, pull));
  ipc.handle('release:stop', ({ cwd }) => release.stop(cwd));
  ipc.handle('release:cancel', ({ cwd, seen, merge }) => release.cancel(cwd, seen, merge));
  ipc.handle('release:finish', ({ cwd, removeFolder }) => release.finish(cwd, removeFolder));
  ipc.handle('release:page', ({ cwd }) => release.page(cwd));
  ipc.handle('release:publish', ({ cwd, ...options }) => release.publish(cwd, options));
  ipc.handle('release:saveNotes', ({ cwd, version, text }) => release.saveNotes(cwd, version, text));
}
