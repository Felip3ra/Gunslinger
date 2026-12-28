import type { GitStatus } from '@shared/model';
import type { GitRunner, RepoLocation } from '../git/git-runner';
import { parseGitStatusV2 } from './git-parse';

const GIT_TIMEOUT_MS = 5000;

/** Consultas rápidas ao Git para a barra de status e o autocompletar, com timeout. */
export class GitStatusProvider {
  constructor(private readonly git: GitRunner) {}

  async locate(cwd: string): Promise<RepoLocation | null> {
    const r = await this.git.locate(cwd, GIT_TIMEOUT_MS);
    return 'location' in r ? r.location : null;
  }

  /** Branches locais (o mais recente primeiro), ou null se não deu para listar. */
  async branches(cwd: string, timeoutMs: number): Promise<string[] | null> {
    const r = await this.git.text(cwd, ['for-each-ref', '--sort=-committerdate', '--format=%(refname:short)', 'refs/heads'], { timeoutMs });
    return r.exitCode === 0 ? r.stdout.split(/\r?\n/).filter(Boolean) : null;
  }

  /** Status completo; com timeout (repositório grande), devolve só a branch. */
  async status(cwd: string): Promise<GitStatus | null> {
    const r = await this.git.text(cwd, ['status', '--porcelain=v2', '--branch', '--untracked-files=normal'], { timeoutMs: GIT_TIMEOUT_MS });
    if (r.exitCode === 0) return parseGitStatusV2(r.stdout);
    if (!r.timedOut) return null;
    const h = await this.git.text(cwd, ['symbolic-ref', '--short', '-q', 'HEAD'], { timeoutMs: GIT_TIMEOUT_MS });
    return h.exitCode === 0 ? { branch: h.stdout.trim(), detachedSha: null, dirty: false, partial: true } : null;
  }
}
