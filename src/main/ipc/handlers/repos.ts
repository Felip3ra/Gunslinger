import type { RecentRepos } from '../../session/recent-repos';
import type { IpcRegistry } from '../registry';

/** Repositórios recentes da tela inicial. */
export function registerRepoHandlers(ipc: IpcRegistry, { repos }: { repos: RecentRepos }): void {
  ipc.handle('repos:recent', () => repos.list());
  ipc.handle('repos:status', ({ path }) => repos.status(path));
  ipc.handle('repos:forget', ({ path }) => repos.remove(path));
}
