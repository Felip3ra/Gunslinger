import type { GitInquiry } from '../../git/git-inquiry';
import type { GitMerge } from '../../git/git-merge';
import type { GitService } from '../../git/git-service';
import type { GitSetup } from '../../git/git-setup';
import type { IpcRegistry } from '../registry';

/** Painel Git: leituras do repositório e operações nomeadas. */
export function registerGitHandlers(ipc: IpcRegistry, deps: { git: GitService; inquiry: GitInquiry; merge: GitMerge; setup: GitSetup }): void {
  const { git, inquiry, merge, setup } = deps;
  ipc.handle('git:open', ({ cwd }) => git.open(cwd));
  ipc.handle('git:close', ({ panelId }) => {
    merge.forget(panelId);
    git.close(panelId);
  });
  ipc.handle('git:snapshot', ({ panelId, scope, limit }) => git.snapshot(panelId, scope, limit));
  ipc.handle('git:details', ({ panelId, hash }) => git.details(panelId, hash));
  ipc.handle('git:diff', ({ panelId, target, force, ignoreSpace }) => git.diff(panelId, target, force, ignoreSpace));
  ipc.handle('git:query', ({ panelId, query }) => inquiry.query(panelId, query));
  ipc.handle('git:blame', ({ panelId, path, hash }) => inquiry.blame(panelId, path, hash));
  ipc.handle('git:compare', ({ panelId, from, to, direct }) => inquiry.compare(panelId, from, to, direct));
  ipc.handle('git:range', ({ panelId, hash }) => inquiry.range(panelId, hash));
  ipc.handle('git:authors', ({ panelId }) => git.authors(panelId));
  ipc.handle('git:remotes', ({ panelId }) => git.remotes(panelId));
  ipc.handle('git:preview', ({ panelId, action }) => git.preview(panelId, action));
  ipc.handle('git:insertable', ({ panelId, action, shell }) => git.insertable(panelId, action, shell));
  ipc.handle('git:run', ({ panelId, action }) => git.run(panelId, action));
  ipc.handle('git:cancel', ({ panelId }) => git.cancel(panelId));
  ipc.handle('git:mergeRead', ({ panelId, path }) => merge.read(panelId, path));
  ipc.handle('git:mergeSave', ({ panelId, ...request }) => merge.save(panelId, request));
  ipc.handle('git:mergeDraft', ({ panelId, path, draft }) => merge.keep(panelId, path, draft));
  ipc.handle('git:cleanList', ({ panelId, ignored }) => git.cleanList(panelId, ignored));
  ipc.handle('git:init', ({ cwd }) => setup.init(cwd));
  ipc.handle('git:clone', (request) => setup.clone(request));
  ipc.handle('git:cancelClone', () => setup.cancel());
}
