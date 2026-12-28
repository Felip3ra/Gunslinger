import { FILE_FORMAT, parseBlame, parseFileHistory, parseReflog, REFLOG_FORMAT, searchArgs, type GitBlame, type GitInquiryResult, type GitQuery } from '@shared/git/inquiry';
import { LOG_FORMAT, parseLog } from '@shared/git/log';
import type { GitRange, RewriteCommit } from '@shared/git/rewrite';
import { parseNameStatus } from '@shared/git/status';
import type { GitCompare } from '@shared/git/types';
import type { ToolBytesResult } from '../tools/run-tool';
import { decode } from './decode';
import type { GitRunner, RepoLocation } from './git-runner';

const LIMIT = 300;
const MAX_FILES = 5000;
/** Procurar em conteúdo e autoria percorrem o histórico inteiro. */
const TIMEOUT_MS = 90_000;
/** Commits num rebase interativo. */
const MAX_REWRITE = 100;
const LOG = ['--no-show-signature', '--no-color', '--encoding=UTF-8'];

/** Investigação do histórico: pesquisa, arquivo, autoria e reflog. Só lê. */
export class GitInquiry {
  constructor(
    private readonly git: GitRunner,
    private readonly locate: (panelId: string) => RepoLocation,
  ) {}

  private run(panelId: string, args: string[]): Promise<ToolBytesResult> {
    return this.git.run(this.locate(panelId).toplevel, args, { timeoutMs: TIMEOUT_MS });
  }

  private problem(r: ToolBytesResult): string | null {
    if (r.exitCode === 0) return null;
    if (r.timedOut) return 'O Git demorou demais para responder. Tente algo mais específico ou use a linha de comando.';
    if (r.found && r.exitCode === null) return 'O resultado é grande demais para o painel. Use a linha de comando.';
    return r.stderr.trim() || 'O Git não respondeu.';
  }

  async query(panelId: string, query: GitQuery): Promise<GitInquiryResult> {
    const max = `--max-count=${LIMIT + 1}`;
    let args: string[];
    if (query.kind === 'reflog') args = ['log', '-g', '--date=unix', ...LOG, max, `--format=${REFLOG_FORMAT}`, 'HEAD', '--'];
    else if (query.kind === 'file') args = ['--literal-pathspecs', 'log', '--follow', '-z', '--name-status', '--no-ext-diff', ...LOG, max, `--format=${FILE_FORMAT}`, query.hash ?? 'HEAD', '--', query.path];
    else if (query.kind === 'between') args = ['log', '-z', '--topo-order', ...LOG, max, `--format=format:${LOG_FORMAT}`, query.to, '--not', query.from, '--'];
    else {
      const { options, paths } = searchArgs(query);
      args = ['log', '-z', '--no-ext-diff', '--no-textconv', ...LOG, max, `--format=format:${LOG_FORMAT}`, ...options, '--branches', '--remotes', '--tags', 'HEAD', '--', ...paths];
    }
    const r = await this.run(panelId, args);
    const message = this.problem(r);
    if (message) return { ok: false, message };
    const output = r.stdout.toString('utf8');
    const all = query.kind === 'reflog' ? parseReflog(output) : query.kind === 'file' ? parseFileHistory(output, query.path) : parseLog(output);
    const found = all.slice(0, LIMIT);
    if (query.kind === 'reflog' && found.length > 0) {
      const r = await this.run(panelId, ['rev-list', ...new Set(found.map((f) => f.hash)), '--not', '--branches', '--remotes', '--tags', '--']);
      const set = new Set(r.exitCode === 0 ? r.stdout.toString('utf8').split('\n') : []);
      return { ok: true, found: found.map((f) => ({ ...f, lost: set.has(f.hash) })), more: all.length > LIMIT };
    }
    return { ok: true, found, more: all.length > LIMIT };
  }

  /** `direct`: os arquivos dos dois commits como estão; senão, só o que `to` mudou desde que se separou de `from`. */
  async compare(panelId: string, from: string, to: string, direct: boolean): Promise<GitCompare> {
    const [common, counts] = await Promise.all([this.run(panelId, ['merge-base', from, to]), this.run(panelId, ['rev-list', '--left-right', '--count', `${from}...${to}`, '--'])]);
    const problem = this.problem(counts);
    if (problem) return { ok: false, message: problem };
    // Sem um commit em comum, o Git sai com 1.
    const shared = common.exitCode === 0 ? common.stdout.toString('utf8').trim() : null;
    const base = direct || !shared ? from : shared;
    const names = await this.run(panelId, ['diff', '-z', '--name-status', '--no-ext-diff', '--find-renames', base, to, '--']);
    const message = this.problem(names);
    if (message) return { ok: false, message };
    const files = parseNameStatus(names.stdout.toString('utf8'));
    const [onlyFrom, onlyTo] = counts.stdout.toString('utf8').trim().split(/\s+/).map(Number) as [number, number];
    return { ok: true, base, unrelated: !shared, files: files.slice(0, MAX_FILES), truncated: files.length > MAX_FILES, onlyFrom, onlyTo };
  }

  /** `hash` null: o arquivo como está na pasta, com as linhas ainda não commitadas. */
  async blame(panelId: string, path: string, hash: string | null): Promise<GitBlame> {
    const r = await this.run(panelId, ['--literal-pathspecs', 'blame', '--porcelain', '--no-textconv', '--encoding=UTF-8', ...(hash ? [hash] : []), '--', path]);
    const message = this.problem(r);
    if (message) return { ok: false, message };
    if (r.stdout.includes(0)) return { ok: false, message: 'Arquivo binário: não há linhas para mostrar.' };
    return parseBlame(r.stdout.toString('latin1'), (raw) => Buffer.from(raw, 'latin1').toString('utf8'), (raw) => decode(Buffer.from(raw, 'latin1')));
  }

  /** Commits do escolhido até o atual, do mais antigo ao mais novo, para reorganizar. */
  async range(panelId: string, from: string): Promise<GitRange> {
    const [branchName, headHash, outside] = await Promise.all([
      this.run(panelId, ['symbolic-ref', '--quiet', '--short', 'HEAD']),
      this.run(panelId, ['rev-parse', '--verify', 'HEAD']),
      this.run(panelId, ['rev-list', from, '--not', 'HEAD', '--']),
    ]);
    if (branchName.exitCode !== 0) return { ok: false, message: 'Troque para uma branch antes de reorganizar commits.' };
    if (headHash.exitCode !== 0 || outside.exitCode !== 0 || outside.stdout.length > 0) return { ok: false, message: 'Esse commit não faz parte da branch atual.' };
    const head = headHash.stdout.toString('utf8').trim();
    const [log, local] = await Promise.all([
      // `^from^@`: tudo que vem antes dele, também quando é o primeiro commit.
      this.run(panelId, ['log', '-z', '--topo-order', '--reverse', ...LOG, '--format=format:%H%x00%P%x00%s%x00%B', head, '--not', `${from}^@`, '--']),
      this.run(panelId, ['rev-list', head, '--not', '--remotes', '--']),
    ]);
    const message = this.problem(log) ?? this.problem(local);
    if (message) return { ok: false, message };
    const parts = log.stdout.toString('utf8').split('\0');
    const unpushed = new Set(local.stdout.toString('utf8').split('\n'));
    const commits: RewriteCommit[] = [];
    let base: string | null = null;
    for (let i = 0; i + 3 < parts.length; i += 4) {
      const [hash, parents, subject, body] = parts.slice(i, i + 4) as [string, string, string, string];
      const list = parents.split(' ').filter(Boolean);
      if (list.length > 1) return { ok: false, message: 'Há um merge entre este commit e o atual. O painel só reorganiza commits em linha reta; para este caso, use git rebase -i na linha de comando.' };
      if (i === 0) base = list[0] ?? null;
      commits.push({ hash, subject, message: body.trim(), pushed: !unpushed.has(hash) });
    }
    if (commits.length > MAX_REWRITE) return { ok: false, message: `São ${commits.length} commits daqui até o atual. O painel reorganiza até ${MAX_REWRITE} de uma vez.` };
    return { ok: true, base, branch: branchName.stdout.toString('utf8').trim(), head, commits };
  }
}
