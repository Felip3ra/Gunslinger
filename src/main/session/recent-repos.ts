import { stat } from 'node:fs/promises';
import { basename, dirname, relative } from 'node:path';
import type { RecentRepo, RecentRepoStatus } from '@shared/repos';
import type { GitStatusProvider } from '../status/git-status-provider';

const MAX_RECENT = 20;
const same = (a: string, b: string): boolean => relative(a, b) === '';

export interface RecentReposDeps {
  read: () => string[];
  write: (paths: string[]) => Promise<void>;
  git: Pick<GitStatusProvider, 'status'>;
}

/** Repositórios por onde a pessoa passou, no terminal ou no painel Git, do mais recente ao mais antigo. */
export class RecentRepos {
  constructor(private readonly deps: RecentReposDeps) {}

  list(): RecentRepo[] {
    return this.deps.read().map((path) => ({ path, name: basename(path) || path, folder: dirname(path) }));
  }

  add(path: string): void {
    const now = this.deps.read();
    if (now[0] && same(now[0], path)) return;
    void this.deps.write([path, ...now.filter((p) => !same(p, path))].slice(0, MAX_RECENT)).catch(() => undefined);
  }

  /** Só sai da lista; a pasta não é tocada. */
  async remove(path: string): Promise<RecentRepo[]> {
    await this.deps.write(this.deps.read().filter((p) => !same(p, path)));
    return this.list();
  }

  /** Só responde pelos repositórios da lista. */
  async status(path: string): Promise<RecentRepoStatus> {
    if (!this.deps.read().includes(path)) return { state: 'missing' };
    const folder = await stat(path).catch(() => null);
    if (!folder?.isDirectory()) return { state: 'missing' };
    const git = await this.deps.git.status(path).catch(() => null);
    return git ? { state: 'ok', branch: git.branch, sha: git.detachedSha, dirty: git.dirty, partial: git.partial } : { state: 'unknown' };
  }
}
