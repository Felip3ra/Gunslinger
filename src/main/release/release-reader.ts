import { basename } from 'node:path';
import { sourceRef, type GitSource } from '@shared/git/actions';
import { parseRefs, REFS_FORMAT } from '@shared/git/log';
import { parseStatus } from '@shared/git/status';
import type { GitRef, GitRepoStatus } from '@shared/git/types';
import { buildHistory, copiedFrom, HISTORY_FORMAT, parseHistory } from '@shared/release/history';
import { integrationSources, sameSource, sourcesOf } from '@shared/release/sources';
import type { LastVersion, ReleaseCommit, SourceHint, VersionFile } from '@shared/release/types';
import { lastVersion } from '@shared/release/version';
import type { GitRunner } from '../git/git-runner';
import { declaredVersion, isVersionFile, readDeclared, VERSION_FILES } from './project-version';

/** Contando os que vieram por merges. */
const MAX_COMMITS = 2000;
const TIMEOUT_MS = 90_000;
const MAX_FILES = 200;
const READS_AT_ONCE = 8;
const LOG = ['--no-show-signature', '--no-color', '--encoding=UTF-8'];

export type RepoStatus = Omit<GitRepoStatus, 'ongoing' | 'remotes'>;
/** Branch que será lançada. */
export interface ChosenBranch {
  /** null: nenhuma está aberta nem foi escolhida. */
  branch: string | null;
  head: string | null;
  upstream: string | null;
  /** É a que está aberta: os arquivos dela são os da pasta. */
  current: boolean;
}
export interface RepoData {
  root: string;
  name: string;
  status: RepoStatus;
  chosen: ChosenBranch;
  branches: string[];
  last: LastVersion | null;
  tags: string[];
  commits: ReleaseCommit[];
  truncated: boolean;
  files: VersionFile[];
  remotes: string[];
  sources: GitSource[];
  /** A branch trazida, se ela existe. */
  source: (GitSource & { hash: string; upstream: string | null }) | null;
}
type History = Pick<RepoData, 'commits' | 'truncated'>;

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

  async read(root: string, start: string | null, from: GitSource | null, branch: string | null): Promise<RepoData> {
    const [status, refs, remotes] = await Promise.all([
      this.status(root),
      this.text(root, ['for-each-ref', `--format=${REFS_FORMAT}`, 'refs/tags', 'refs/heads', 'refs/remotes']),
      this.text(root, ['remote']),
    ]);
    const all = parseRefs(refs);
    const tags = all.filter((r) => r.kind === 'tag');
    const locals = all.filter((r) => r.kind === 'branch');
    const other = branch !== status.branch && locals.find((r) => r.name === branch);
    const chosen: ChosenBranch = other ? { branch: other.name, head: other.hash, upstream: other.upstream ?? null, current: false } : { branch: status.branch, head: status.head, upstream: status.upstream, current: true };
    const { head } = chosen;
    const sources = sourcesOf(all, chosen.branch);
    const source = this.find(all, sources, from);
    const last = lastVersion(tags);
    const since = last ? null : start;
    const [files, own, brought] = await Promise.all([
      chosen.current ? this.filesHere(root) : this.filesAt(root, head!),
      head ? this.history(root, head, last?.hash ?? null, since) : { commits: [], truncated: false },
      head && source ? this.incoming(root, head, source.hash, last?.hash ?? null, since) : { commits: [], truncated: false },
    ]);
    return { root, name: basename(root) || root, status, chosen, branches: locals.map((r) => r.name), last, tags: tags.map((t) => t.name), commits: [...own.commits, ...brought.commits], truncated: own.truncated || brought.truncated, files, remotes: remotes.split(/\r?\n/).filter(Boolean), sources, source };
  }

  private async filesHere(root: string): Promise<VersionFile[]> {
    const listed = await this.text(root, ['ls-files', '-z', '--', ...VERSION_FILES]);
    const files: VersionFile[] = [];
    for (const path of listed.split('\0').filter(Boolean).slice(0, MAX_FILES)) {
      const version = await readDeclared(root, path);
      if (version) files.push({ path, version });
    }
    return files;
  }

  /** Os de uma branch que não está aberta. */
  private async filesAt(root: string, commit: string): Promise<VersionFile[]> {
    const paths = (await this.text(root, ['ls-tree', '-r', '-z', '--name-only', '--full-tree', commit])).split('\0').filter(isVersionFile).slice(0, MAX_FILES);
    const files: VersionFile[] = [];
    for (let i = 0; i < paths.length; i += READS_AT_ONCE) {
      const read = await Promise.all(paths.slice(i, i + READS_AT_ONCE).map(async (path) => ({ path, content: await this.fileAt(root, commit, path) })));
      for (const { path, content } of read) {
        const version = content && declaredVersion(path, content);
        if (version) files.push({ path, version });
      }
    }
    return files;
  }

  private find(refs: readonly GitRef[], sources: readonly GitSource[], from: GitSource | null): RepoData['source'] {
    if (!from || !sources.some((s) => sameSource(s, from))) return null;
    const ref = refs.find((r) => r.kind === from.kind && r.name === from.name)!;
    return { ...from, hash: ref.hash, upstream: ref.upstream ?? null };
  }

  /** A branch de integração com mais commits que faltam na principal. */
  async hint(root: string, { chosen, sources, remotes }: Pick<RepoData, 'chosen' | 'sources' | 'remotes'>): Promise<SourceHint | null> {
    const found = await Promise.all(
      integrationSources(sources, chosen.branch, remotes).map(async (s) => ({ ...s, commits: Number(await this.text(root, ['rev-list', '--count', '--no-merges', '--cherry-pick', '--right-only', `${chosen.head}...${sourceRef(s)}`, '--'])) })),
    );
    // Empate fica com a local, que vem antes.
    return found.filter((s) => s.commits > 0).sort((a, b) => b.commits - a.commits)[0] ?? null;
  }

  private log(root: string, range: string[]): Promise<string> {
    return this.text(root, ['log', '-z', '--topo-order', '--name-only', '--no-renames', '--no-ext-diff', '--no-textconv', ...LOG, `--max-count=${MAX_COMMITS + 1}`, `--format=${HISTORY_FORMAT}`, ...range, '--']);
  }

  /** O que `other` já tem e `head` não: as cópias dizem de qual commit vieram. */
  private async releasedIn(root: string, head: string, other: string[]): Promise<Set<string>> {
    const output = await this.text(root, ['log', ...LOG, '--format=commit %H%n%B', ...other, `^${head}`, '--']);
    return new Set([...copiedFrom(output), ...[...output.matchAll(/^commit ([0-9a-f]{40,64})$/gm)].map((m) => m[1]!)]);
  }

  /** Commits de outra branch que faltam na atual e na última versão, inclusive como cópia. */
  private async incoming(root: string, head: string, source: string, last: string | null, start: string | null): Promise<History> {
    const unreleased = (other: string): string[] => ['--cherry-mark', '--right-only', `${other}...${source}`];
    const [missing, fresh, released] = await Promise.all([
      this.log(root, unreleased(head)),
      last || start ? this.log(root, last ? unreleased(last) : [`${start}..${source}`]) : null,
      this.releasedIn(root, source, last ? [head, last] : [head]),
    ]);
    const records = parseHistory(missing);
    const since = fresh === null ? null : new Map(parseHistory(fresh).map((r) => [r.commit.hash, r.same]));
    const wanted = records.slice(0, MAX_COMMITS).filter((r) => !since || since.has(r.commit.hash)).map((r) => ({ ...r, same: r.same || !!since?.get(r.commit.hash) }));
    const commits = buildHistory(wanted, source, released).map((c) => ({ ...c, incoming: true }));
    return { commits, truncated: records.length > MAX_COMMITS || (since?.size ?? 0) > MAX_COMMITS };
  }

  private async history(root: string, head: string, last: string | null, start: string | null): Promise<History> {
    const range = last ? ['--cherry-mark', '--right-only', `${last}...${head}`] : [start ? `${start}..${head}` : head];
    const [output, released] = await Promise.all([this.log(root, range), last ? this.releasedIn(root, head, [last]) : new Set<string>()]);
    const records = parseHistory(output);
    return { commits: buildHistory(records.slice(0, MAX_COMMITS), head, released), truncated: records.length > MAX_COMMITS };
  }

  /** Versão declarada em um arquivo de um commit. */
  async fileAt(root: string, ref: string, path: string): Promise<Buffer | null> {
    const r = await this.git.run(root, ['show', '--no-textconv', `${ref}:${path}`]);
    return r.exitCode === 0 ? r.stdout : null;
  }

}
