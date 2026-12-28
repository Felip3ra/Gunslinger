import { basename } from 'node:path';
import { parseRefs, REFS_FORMAT } from '@shared/git/log';
import { parseStatus } from '@shared/git/status';
import type { GitRepoStatus } from '@shared/git/types';
import { buildHistory, copiedFrom, HISTORY_FORMAT, parseHistory } from '@shared/release/history';
import type { LastVersion, ReleaseCommit, VersionFile } from '@shared/release/types';
import { lastVersion } from '@shared/release/version';
import type { GitRunner } from '../git/git-runner';
import { readDeclared, VERSION_FILES } from './project-version';

/** Contando os que vieram por merges. */
const MAX_COMMITS = 2000;
const TIMEOUT_MS = 90_000;
const LOG = ['--no-show-signature', '--no-color', '--encoding=UTF-8'];

export type RepoStatus = Omit<GitRepoStatus, 'ongoing' | 'remotes'>;
export interface RepoData {
  root: string;
  name: string;
  status: RepoStatus;
  last: LastVersion | null;
  tags: string[];
  commits: ReleaseCommit[];
  truncated: boolean;
  files: VersionFile[];
  remotes: string[];
}

/** Leituras do repositório para montar uma release. */
export class ReleaseReader {
  constructor(private readonly git: GitRunner) {}

  /** Saída do comando; lança com a mensagem do Git se ele falhar. */
  async text(cwd: string, args: string[]): Promise<string> {
    const r = await this.git.text(cwd, args, { timeoutMs: TIMEOUT_MS });
    if (r.exitCode !== 0) throw new Error(r.timedOut ? 'O Git demorou demais para responder.' : r.stderr.trim() || 'O Git não respondeu.');
    return r.stdout;
  }

  async ok(cwd: string, args: string[]): Promise<boolean> {
    return (await this.git.run(cwd, args, { timeoutMs: TIMEOUT_MS })).exitCode === 0;
  }

  /** Hash do commit, ou null se a referência não existe. `ref` nunca vem de fora sem o prefixo `refs/`. */
  async commitOf(cwd: string, ref: string): Promise<string | null> {
    const r = await this.git.text(cwd, ['rev-parse', '--verify', '--quiet', `${ref}^{commit}`]);
    return r.exitCode === 0 ? r.stdout.trim() : null;
  }

  async status(cwd: string): Promise<RepoStatus> {
    return parseStatus(await this.text(cwd, ['status', '--porcelain=v2', '--branch', '-z']));
  }

  async read(root: string, start: string | null): Promise<RepoData> {
    const [status, refs, remotes, listed] = await Promise.all([
      this.status(root),
      this.text(root, ['for-each-ref', `--format=${REFS_FORMAT}`, 'refs/tags']),
      this.text(root, ['remote']),
      this.text(root, ['ls-files', '-z', '--', ...VERSION_FILES]),
    ]);
    const tags = parseRefs(refs).filter((r) => r.kind === 'tag');
    const last = lastVersion(tags);
    const history = status.head ? await this.history(root, status.head, last?.hash ?? null, last ? null : start) : { commits: [], truncated: false };
    const files: VersionFile[] = [];
    for (const path of listed.split('\0').filter(Boolean).slice(0, 200)) {
      const version = await readDeclared(root, path);
      if (version) files.push({ path, version });
    }
    return { root, name: basename(root) || root, status, last, tags: tags.map((t) => t.name), ...history, files, remotes: remotes.split(/\r?\n/).filter(Boolean) };
  }

  private async history(root: string, head: string, last: string | null, start: string | null): Promise<Pick<RepoData, 'commits' | 'truncated'>> {
    const range = last ? ['--cherry-mark', '--right-only', `${last}...${head}`] : [start ? `${start}..${head}` : head];
    const [output, other] = await Promise.all([
      this.text(root, ['log', '-z', '--topo-order', '--name-only', '--no-renames', '--no-ext-diff', '--no-textconv', ...LOG, `--max-count=${MAX_COMMITS + 1}`, `--format=${HISTORY_FORMAT}`, ...range, '--']),
      // O que só existe na última versão: as cópias de uma release parcial dizem de qual commit vieram.
      last ? this.text(root, ['log', ...LOG, '--format=commit %H%n%B', `${head}..${last}`, '--']) : '',
    ]);
    const records = parseHistory(output);
    const released = new Set([...copiedFrom(other), ...[...other.matchAll(/^commit ([0-9a-f]{40,64})$/gm)].map((m) => m[1]!)]);
    return { commits: buildHistory(records.slice(0, MAX_COMMITS), head, released), truncated: records.length > MAX_COMMITS };
  }

  /** Versão declarada em um arquivo de um commit. */
  async fileAt(root: string, ref: string, path: string): Promise<Buffer | null> {
    const r = await this.git.run(root, ['show', '--no-textconv', `${ref}:${path}`]);
    return r.exitCode === 0 ? r.stdout : null;
  }

}
