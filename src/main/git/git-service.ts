import { createHash, randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { lstat, mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { basename, dirname, isAbsolute, join, relative } from 'node:path';
import { branchNameProblem, formatCommand, insertableCommand, isHunkAction, maskCredentials, planAction, remoteNameProblem, remoteUrlProblem, sourceRef, type GitAction, type GitHunkAction, type GitPlan, type GitPreview } from '@shared/git/actions';
import { DIFF_MAX_BYTES, DIFF_MAX_LINES, parseDiff } from '@shared/git/diff';
import { addIgnore, ignoreLine } from '@shared/git/ignore';
import { parseAuthors, type GitAuthor } from '@shared/git/message';
import { DETAILS_FORMAT, LOG_FORMAT, parseLog, parseRefs, parseStashes, REFS_FORMAT, STASH_FORMAT } from '@shared/git/log';
import { hunkPatch, splitPatch } from '@shared/git/patch';
import { bisectCulprit, parseSubmodules, parseWorktrees, type CleanList, type GitBisect, type GitSubmodule, type GitWorktree } from '@shared/git/repos';
import { REWRITE_DIR, rewriteTodo } from '@shared/git/rewrite';
import { parseNameStatus, parseStatus } from '@shared/git/status';
import { FILE_RISK, parseTyped } from '@shared/git/typed';
import { MIN_GIT_VERSION } from '@shared/git/types';
import type { AutoFetchResult, GitCommitDetails, GitDiff, GitDiffTarget, GitFailure, GitFile, GitFileGroup, GitOpenResult, GitRemote, GitRepoStatus, GitRunResult, GitSnapshot, GitStash, GitUndo } from '@shared/git/types';
import type { ShellType } from '@shared/model';
import type { DesktopPort } from '../ports';
import type { ToolBytesResult } from '../tools/run-tool';
import { decode } from './decode';
import { cleanList, listCleanable } from './git-clean';
import { occupied } from './git-setup';
import { fromGitPath, toGitPath, versionAtLeast, WSL_UNC, type GitRunner, type RepoLocation } from './git-runner';
import { forecastConflicts } from './merge-forecast';
import { RepoState } from './repo-state';
import type { RepoWatcher } from './repo-watcher';

const MAX_FILES = 5000;
/** Coautores: até onde olhar no histórico e quantos oferecer. */
const AUTHOR_COMMITS = 3000;
const MAX_AUTHORS = 50;
/** Conflitos já resolvidos oferecidos para refazer. */
const MAX_RESOLVED = 100;
/** Rede: servidores lentos. Commit: hooks podem rodar testes. */
const TIMEOUTS: Record<GitPlan['kind'], number> = { local: 60_000, network: 5 * 60_000, commit: 15 * 60_000 };
/** Saída de um comando digitado que cabe no painel. */
const MAX_TYPED_OUTPUT = 200_000;
/** Commits listados numa confirmação. */
const LISTED = 20;
/** Linhas que o Git escreve num arquivo com conflito. */
const MARKER = /^(?:<{7}|>{7}|\|{7})(?: |\r?$)/m;
/** Operações que as alterações locais podem impedir; guardá-las num stash libera. */
const BLOCKED_BY_CHANGES: ReadonlySet<GitAction['type']> = new Set(['switch', 'merge', 'rebase', 'revert', 'cherryPick', 'undo', 'pull', 'rewrite', 'bisectStart', 'bisectMark', 'bisectReset']);
/** Mudariam a branch ou o commit em teste no meio de um bisect. */
const NOT_IN_BISECT: ReadonlySet<GitAction['type']> = new Set(['merge', 'rebase', 'reset', 'revert', 'cherryPick', 'rewrite', 'pull', 'bisectStart']);
/** Commits suspeitos entregues ao painel. */
const MAX_SUSPECTS = 5000;

/** Como desfazer cada operação que muda o histórico. */
function undoOf(action: GitAction, ongoing: GitRepoStatus['ongoing']): Pick<GitUndo, 'of' | 'mode'> | null {
  switch (action.type) {
    case 'merge':
    case 'rebase':
    case 'revert':
    case 'cherryPick':
    case 'pull':
      return { of: action.type, mode: 'keep' };
    case 'typed': {
      const typed = parseTyped(action.text);
      return typed.ok ? typed.command.undo : null;
    }
    case 'rewrite':
      return { of: 'rebase', mode: 'keep' };
    case 'amend':
      return { of: 'amend', mode: 'soft' };
    case 'reset':
      return { of: 'reset', mode: action.mode === 'hard' ? 'keep' : action.mode };
    case 'continueOp':
    case 'skipOp':
      return { of: action.op, mode: 'keep' };
    case 'commit':
      // O commit que conclui um merge.
      return ongoing === 'merge' ? { of: 'merge', mode: 'keep' } : null;
    default:
      return null;
  }
}

/** O que o app sabe mostrar. SVG é texto e aparece como diff. */
const IMAGES: Partial<Record<string, string>> = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', bmp: 'image/bmp', ico: 'image/x-icon', avif: 'image/avif' };
const MAX_IMAGE = 5 * 1024 * 1024;
const HASH = /^[0-9a-f]{40,64}$/;
/** Ver um diff não executa programas configurados no repositório. */
const DIFF_FLAGS = [
  '--no-color',
  '--no-ext-diff',
  '--no-textconv',
  // Formato fixo: opções do usuário (`diff.noprefix`, `diff.context`…) mudariam os trechos ou quebrariam o patch.
  '-U3',
  '--inter-hunk-context=0',
  '--src-prefix=a/',
  '--dst-prefix=b/',
  '--submodule=short',
];

interface Repo {
  location: RepoLocation;
  /** Fim da última escrita: a próxima espera por ela. */
  queue: Promise<unknown>;
  state: RepoState;
  /** A última operação que mudou o histórico; só vale se a branch ainda estiver em `head`. */
  undo: GitUndo | null;
  /** Busca automática em andamento e quando foi a última tentativa. */
  background: AbortController | null;
  tried: number;
}

interface Panel {
  repo: Repo;
  unwatch: () => void;
  /** Operação em andamento ou na fila deste painel. */
  running: AbortController | null;
}

export interface GitServiceDeps {
  git: GitRunner;
  watcher: RepoWatcher;
  desktop: Pick<DesktopPort, 'trashItem'>;
  onChanged: (panelId: string) => void;
  /** Intervalo da busca automática; 0 desliga. */
  autoFetchMinutes?: () => number;
  onOpen?: (root: string) => void;
  onFetched?: (panelId: string, result: AutoFetchResult) => void;
}

/** O Git e o sistema podem escrever a mesma pasta com maiúsculas ou barras diferentes. */
const samePath = (a: string, b: string): boolean => relative(a, b) === '';
const diffId = (bytes: Buffer): string => createHash('sha256').update(bytes).digest('hex');

/** Painel Git: leituras do repositório e as operações pedidas, uma escrita por vez em cada repositório. */
export class GitService {
  private readonly panels = new Map<string, Panel>();
  private readonly repos = new Map<string, Repo>();

  constructor(private readonly deps: GitServiceDeps) {}

  async open(cwd: string): Promise<GitOpenResult> {
    const { git } = this.deps;
    const found = await git.locate(cwd);
    if ('problem' in found) return { ok: false, ...found };
    const version = await git.version(cwd);
    if (version && !versionAtLeast(version, MIN_GIT_VERSION)) return { ok: false, problem: 'oldGit', message: version };
    const { location } = found;
    let repo = this.repos.get(location.key);
    if (!repo) {
      repo = { location, queue: Promise.resolve(), state: new RepoState(location.gitDir), undo: null, background: null, tried: 0 };
      this.repos.set(location.key, repo);
    }
    const panelId = randomUUID();
    const unwatch = this.deps.watcher.subscribe(location, () => this.deps.onChanged(panelId));
    this.panels.set(panelId, { repo, unwatch, running: null });
    void this.autoFetch();
    this.deps.onOpen?.(location.toplevel);
    return { ok: true, panelId, root: location.toplevel, name: basename(location.toplevel) || location.toplevel, wslDistro: WSL_UNC.exec(location.toplevel)?.[1] ?? null };
  }

  close(panelId: string): void {
    const panel = this.panels.get(panelId);
    if (!panel) return;
    panel.running?.abort();
    panel.unwatch();
    this.panels.delete(panelId);
    if ([...this.panels.values()].some((p) => p.repo === panel.repo)) return;
    panel.repo.background?.abort();
    this.repos.delete(panel.repo.location.key);
  }

  /** Operações que seriam interrompidas ao fechar o app. */
  busyCount(): number {
    return [...this.panels.values()].filter((p) => p.running).length;
  }

  cancel(panelId: string): void {
    this.panels.get(panelId)?.running?.abort();
  }

  /** Outro serviço que escreve no mesmo repositório entra na mesma fila. */
  exclusive<T>(repoKey: string, work: () => Promise<T>): Promise<T> {
    const repo = this.repos.get(repoKey);
    if (!repo) return work();
    const job = repo.queue.then(work);
    repo.queue = job.catch(() => undefined);
    return job;
  }

  dispose(): void {
    for (const id of [...this.panels.keys()]) this.close(id);
  }

  location(panelId: string): RepoLocation {
    return this.panel(panelId).repo.location;
  }

  private panel(panelId: string): Panel {
    const panel = this.panels.get(panelId);
    if (!panel) throw new Error('O painel Git foi fechado.');
    return panel;
  }

  private read(repo: Repo, args: string[]): Promise<ToolBytesResult> {
    return this.deps.git.run(repo.location.toplevel, args);
  }

  // ---------- leituras ----------

  /** Estado, referências e os `limit` commits mais novos, lidos juntos para o desenho ser coerente. */
  async snapshot(panelId: string, scope: 'all' | 'head', limit: number): Promise<GitSnapshot> {
    const { repo } = this.panel(panelId);
    const [worktrees, submodules, bisect, status, refList, stashes] = await Promise.all([this.worktrees(repo), this.submodules(repo), this.bisect(repo), this.status(repo), this.read(repo, ['for-each-ref', '--sort=-committerdate', `--format=${REFS_FORMAT}`, 'refs/heads', 'refs/remotes', 'refs/tags']), this.stashes(repo)]);
    const revisions = scope === 'all' ? ['--branches', '--remotes', '--tags', ...(status.head ? ['HEAD'] : [])] : ['HEAD'];
    // O intervalo do bisect aparece inteiro, mesmo que só a branch atual esteja à mostra.
    if (bisect?.bad) revisions.push(bisect.bad);
    let commits: GitSnapshot['commits'] = [];
    // Sem commits, `HEAD` ainda não existe.
    if (scope === 'all' || status.head) {
      const log = await this.read(repo, ['log', '-z', '--topo-order', '--no-show-signature', '--no-color', '--encoding=UTF-8', `--max-count=${limit + 1}`, `--format=format:${LOG_FORMAT}`, ...revisions, '--']);
      if (log.exitCode !== 0) throw new Error(this.message(log, 'Não foi possível ler o histórico.'));
      commits = parseLog(log.stdout.toString('utf8'));
    }
    const refs = parseRefs(refList.stdout.toString('utf8'));
    return {
      status,
      refs,
      commits: commits.slice(0, limit),
      hasMore: commits.length > limit,
      stashes,
      sides: repo.state.sides(status, status.ongoing, refs, (hash) => commits.find((c) => c.hash === hash)?.subject),
      resolved: await this.resolved(repo, status),
      undo: this.canUndo(repo, status) ? repo.undo : null,
      worktrees,
      submodules,
      bisect,
    };
  }

  cleanList(panelId: string, ignored: boolean): Promise<CleanList> {
    return cleanList(this.deps.git, this.location(panelId), ignored);
  }

  private async worktrees({ location }: Repo): Promise<GitWorktree[]> {
    const r = await this.deps.git.text(location.toplevel, ['worktree', 'list', '--porcelain']);
    if (r.exitCode !== 0) return [];
    const native = (p: string): string => fromGitPath(location, p);
    return parseWorktrees(r.stdout, native).map((w) => ({ ...w, current: samePath(w.path, location.toplevel), missing: !existsSync(w.path) }));
  }

  private async submodules(repo: Repo): Promise<GitSubmodule[]> {
    // O comando é lento no Windows: só roda onde há submódulos.
    if (!existsSync(join(repo.location.toplevel, '.gitmodules'))) return [];
    const r = await this.read(repo, ['submodule', 'status']);
    return r.exitCode === 0 ? parseSubmodules(r.stdout.toString('utf8')) : [];
  }

  /**
   * Conflitos já resolvidos que o Git ainda sabe refazer. Ele guarda as versões até depois do commit: num
   * rebase, um conflito de um passo anterior seria refeito com o conteúdo errado, então as duas versões têm
   * de ser as da operação de agora.
   */
  private async resolved(repo: Repo, { ongoing, files }: GitRepoStatus): Promise<string[]> {
    if (!ongoing) return [];
    const r = await this.read(repo, ['ls-files', '--resolve-undo', '--full-name', '-z']);
    const found = new Map<string, Record<string, string>>();
    for (const entry of r.stdout.toString('utf8').split('\0')) {
      const m = /^\d+ ([0-9a-f]+) ([123])\t([\s\S]+)$/.exec(entry);
      if (m) found.set(m[3]!, { ...found.get(m[3]!), [m[2]!]: m[1]! });
    }
    const paths = [...found.keys()].filter((p) => found.get(p)!['2'] && found.get(p)!['3'] && !files.some((f) => f.path === p && f.group === 'conflict')).slice(0, MAX_RESOLVED);
    if (paths.length === 0) return [];
    const blobs = async (revision: string): Promise<Map<string, string>> => {
      const tree = await this.read(repo, ['--literal-pathspecs', 'ls-tree', '-r', '-z', '--full-tree', revision, '--', ...paths]);
      const entries = tree.stdout.toString('utf8').split('\0').map((l) => /^\d+ blob ([0-9a-f]+)\t([\s\S]+)$/.exec(l));
      return new Map(entries.flatMap((m) => (m ? [[m[2]!, m[1]!] as const] : [])));
    };
    const [own, other] = await Promise.all([blobs('HEAD'), blobs({ merge: 'MERGE_HEAD', rebase: 'REBASE_HEAD', cherryPick: 'CHERRY_PICK_HEAD', revert: 'REVERT_HEAD^' }[ongoing])]);
    return paths.filter((p) => own.get(p) === found.get(p)!['2'] && other.get(p) === found.get(p)!['3']).sort();
  }

  private async bisect(repo: Repo): Promise<GitBisect | null> {
    if (!repo.state.bisecting()) return null;
    const { start, terms, log } = repo.state.bisect();
    const r = await this.read(repo, ['for-each-ref', '--format=%(objectname) %(refname)', 'refs/bisect']);
    const marks = r.stdout.toString('utf8').split(/\r?\n/).filter(Boolean).map((l) => l.split(' refs/bisect/') as [string, string]);
    const hashes = (accept: (name: string) => boolean): string[] => marks.filter(([, name]) => accept(name)).map(([hash]) => hash);
    const bad = hashes((n) => n === terms.bad)[0] ?? null;
    const good = hashes((n) => n.startsWith(`${terms.good}-`));
    const skipped = hashes((n) => n.startsWith('skip-'));
    let suspects: string[] = [];
    if (bad && good.length > 0) {
      const list = await this.read(repo, ['rev-list', bad, '--not', ...good, '--']);
      suspects = list.stdout.toString('utf8').split(/\r?\n/).filter((h) => h && !skipped.includes(h));
    }
    // O Git anota a conclusão no registro; ela só vale para a última marca.
    const found = bisectCulprit(log);
    const culprit = found === bad ? found : null;
    return { bad, good, skipped, start, remaining: suspects.slice(0, MAX_SUSPECTS), count: suspects.length, culprit, unclear: !culprit && /^# only skipped commits left/m.test(log) };
  }

  /** O que se perde ao remover a worktree. */
  private async worktreeLoss(repo: Repo, tree: GitWorktree): Promise<NonNullable<GitPreview['worktree']>> {
    let [files, ignored]: [string[], number] = [[], 0];
    if (!tree.missing) {
      const r = await this.deps.git.text(tree.path, ['status', '--porcelain=v2', '-z', '--untracked-files=all', '--ignored=matching'], { timeoutMs: 60_000 });
      if (r.exitCode !== 0) throw new Error(r.stderr.trim() || 'Não foi possível conferir a worktree.');
      const records = r.stdout.split('\0');
      ignored = records.filter((l) => l.startsWith('! ')).length;
      files = [...new Set(parseStatus(records.filter((l) => !l.startsWith('! ')).join('\0')).files.map((f) => f.path))];
      const state = files.length > 0 ? diffId(Buffer.from(records.filter((l) => !l.startsWith('! ')).join('\0'))) : null;
      return { state, files, ignored, lost: await this.detachedCommits(repo, tree) };
    }
    return { state: null, files, ignored, lost: await this.detachedCommits(repo, tree) };
  }

  /** Commits feitos sem branch numa worktree: o registro que permitiria achá-los sai com ela. */
  private async detachedCommits(repo: Repo, tree: GitWorktree): Promise<number> {
    if (tree.branch || !tree.head) return 0;
    const r = await this.read(repo, ['rev-list', '--count', tree.head, '--not', '--branches', '--tags', '--remotes', '--']);
    return r.exitCode === 0 ? Number(r.stdout.toString('utf8').trim()) : 0;
  }

  private canUndo({ undo }: Repo, status: GitRepoStatus): boolean {
    return !!undo && !status.ongoing && status.branch === undo.branch && status.head === undo.head;
  }

  /** Do mais novo ao mais antigo: a posição é o número do stash. */
  private async stashes(repo: Repo): Promise<GitStash[]> {
    const r = await this.read(repo, ['stash', 'list', '-z', '--no-show-signature', '--no-color', '--encoding=UTF-8', `--format=${STASH_FORMAT}`]);
    return r.exitCode === 0 ? parseStashes(r.stdout.toString('utf8')) : [];
  }

  /** `stash@{n}` do stash escolhido agora, ou null se ele não existe mais. */
  private async stashName(repo: Repo, hash: string): Promise<string | null> {
    const at = (await this.stashes(repo)).findIndex((s) => s.hash === hash);
    return at < 0 ? null : `stash@{${at}}`;
  }

  private async planFor(repo: Repo, action: GitAction, branch: string | null): Promise<GitPlan> {
    const name = action.type === 'stashApply' || action.type === 'stashPop' || action.type === 'stashDrop' ? await this.stashName(repo, action.hash) : undefined;
    if (name === null) throw new Error('Esse stash não existe mais.');
    if (action.type === 'addWorktree' || action.type === 'removeWorktree') {
      const path = toGitPath(repo.location, action.path);
      if (!path) throw new Error('A pasta precisa ficar na mesma distribuição do WSL.');
      return planAction({ ...action, path }, branch);
    }
    if (action.type === 'bisectMark' && action.as !== 'skip') {
      const command = ['bisect', repo.state.bisect().terms[action.as], action.hash];
      return { args: command, display: command, kind: 'local' };
    }
    return planAction(action, branch, name);
  }

  private async status(repo: Repo): Promise<GitRepoStatus> {
    const [r, remotes] = await Promise.all([this.read(repo, ['status', '--porcelain=v2', '--branch', '-z', '--untracked-files=all']), this.read(repo, ['remote'])]);
    if (r.exitCode !== 0) throw new Error(this.message(r, 'Não foi possível ler o repositório.'));
    return {
      ...parseStatus(r.stdout.toString('utf8'), MAX_FILES),
      ongoing: repo.state.ongoing(),
      remotes: remotes.stdout.toString('utf8').split(/\r?\n/).filter(Boolean),
    };
  }

  async details(panelId: string, hash: string): Promise<GitCommitDetails> {
    const { repo } = this.panel(panelId);
    if (!HASH.test(hash)) throw new Error('Commit inválido.');
    const common = ['--no-show-signature', '--no-color', '--encoding=UTF-8'];
    const [info, files, stashes] = await Promise.all([
      this.read(repo, ['show', '-s', ...common, `--format=format:${DETAILS_FORMAT}`, hash, '--']),
      // Merge: o que mudou em relação ao primeiro pai.
      this.read(repo, ['show', '-m', '--first-parent', '-z', '--name-status', ...common, '--format=format:', hash, '--']),
      this.stashes(repo),
    ]);
    if (info.exitCode !== 0) throw new Error(this.message(info, 'Não foi possível ler o commit.'));
    const [id, parents, author, email, date, message] = info.stdout.toString('utf8').split('\0') as [string, string, string, string, string, string];
    const names = (r: ToolBytesResult) => parseNameStatus(r.stdout.toString('utf8').replace(/^[\0\n]+/, ''));
    const all: GitCommitDetails['files'] = names(files);
    let parentList = parents.split(' ').filter(Boolean);
    const stash = stashes.some((s) => s.hash === id);
    if (stash) {
      // O terceiro pai tem os arquivos novos; o segundo é o que estava preparado.
      const untracked = parentList[2];
      if (untracked) all.push(...names(await this.read(repo, ['show', '-z', '--name-status', ...common, '--format=format:', untracked, '--'])).map((f) => ({ ...f, commit: untracked })));
      parentList = parentList.slice(0, 1);
    }
    return { ...(stash ? { stash } : {}), hash: id, parents: parentList, author, email, date: Number(date), message: message.trim(), files: all.slice(0, MAX_FILES), truncated: all.length > MAX_FILES };
  }

  /** `force`: mostra mesmo um diff grande. `ignoreSpace`: sem as mudanças que são só de espaços. */
  async diff(panelId: string, target: GitDiffTarget, force: boolean, ignoreSpace = false): Promise<GitDiff> {
    const { repo } = this.panel(panelId);
    const flags = [...DIFF_FLAGS, ...(ignoreSpace ? ['--ignore-all-space'] : [])];
    let oldPath: string | undefined;
    let r: ToolBytesResult;
    if (target.kind === 'compare') {
      ({ oldPath } = target);
      r = await this.read(repo, ['--literal-pathspecs', 'diff', ...flags, '--find-renames', target.from, target.to, '--', ...(target.oldPath ? [target.oldPath] : []), target.path]);
    } else if (target.kind === 'commit') {
      if (!HASH.test(target.hash)) return { kind: 'error', message: 'Commit inválido.' };
      const file = (await this.details(panelId, target.hash)).files.find((f) => f.path === target.path);
      if (!file) return { kind: 'error', message: 'O arquivo não faz parte deste commit.' };
      ({ oldPath } = file);
      // Os dois nomes: só com o novo, uma renomeação pareceria um arquivo inteiro acrescentado.
      r = await this.read(repo, ['--literal-pathspecs', 'show', '-m', '--first-parent', '-p', ...flags, '--no-show-signature', '--format=format:', target.hash, '--', ...(file.oldPath ? [file.oldPath] : []), file.path]);
    } else {
      const file = (await this.status(repo)).files.find((f) => f.path === target.path && f.group === target.group);
      if (!file) return { kind: 'error', message: 'O arquivo não tem mais essa alteração.' };
      ({ oldPath } = file);
      if (file.group === 'untracked') {
        if (file.path.endsWith('/')) return { kind: 'error', message: 'Esta pasta é outro repositório Git.' };
        r = await this.read(repo, ['diff', ...flags, '--no-index', '--', '/dev/null', file.path]);
        // `--no-index` sai com 1 quando há diferença.
        if (r.exitCode === 1) r = { ...r, exitCode: 0 };
      } else {
        r = await this.localDiff(repo, file, flags);
      }
    }
    if (r.exitCode === null && !r.timedOut && !r.cancelled && r.stdout.length > DIFF_MAX_BYTES) return { kind: 'tooLarge', bytes: r.stdout.length, lines: 0, forced: true };
    if (r.exitCode !== 0) return { kind: 'error', message: this.message(r, 'Não foi possível ler as alterações.') };
    let lines = 0;
    for (const b of r.stdout) if (b === 10) lines++;
    if (!force && (r.stdout.length > DIFF_MAX_BYTES || lines > DIFF_MAX_LINES)) return { kind: 'tooLarge', bytes: r.stdout.length, lines, forced: false };
    const diff = parseDiff(decode(r.stdout));
    if (diff.kind === 'binary') {
      const images = await this.images(repo, target, oldPath ?? target.path);
      return images ? { ...diff, images } : diff;
    }
    const byHunk = target.kind === 'local' && (target.group === 'staged' || target.group === 'unstaged');
    // Sem os espaços, os trechos não são os do arquivo.
    return diff.kind === 'text' && byHunk && !ignoreSpace && splitPatch(r.stdout.toString('latin1')) ? { ...diff, id: diffId(r.stdout) } : diff;
  }

  /** Os dois lados de uma imagem; null se o arquivo não é uma ou se é grande demais. */
  private async images(repo: Repo, target: GitDiffTarget, oldPath: string): Promise<{ before: string | null; after: string | null } | null> {
    const mime = IMAGES[/\.([^./]+)$/.exec(target.path)?.[1]?.toLowerCase() ?? ''];
    if (!mime) return null;
    const url = (bytes: Buffer | null): string | null => bytes && `data:${mime};base64,${bytes.toString('base64')}`;
    const blob = async (object: string): Promise<Buffer | null> => {
      const size = await this.read(repo, ['cat-file', '-s', object]);
      if (size.exitCode !== 0) return null;
      if (Number(size.stdout.toString('utf8')) > MAX_IMAGE) throw new Error('grande');
      return (await this.read(repo, ['cat-file', 'blob', object])).stdout;
    };
    const file = async (): Promise<Buffer | null> => {
      const path = join(repo.location.toplevel, target.path);
      const info = await stat(path).catch(() => null);
      if (!info?.isFile()) return null;
      if (info.size > MAX_IMAGE) throw new Error('grande');
      return readFile(path);
    };
    try {
      const [before, after] = await Promise.all(
        target.kind === 'commit'
          ? [blob(`${target.hash}^:${oldPath}`), blob(`${target.hash}:${target.path}`)]
          : target.kind === 'compare'
            ? [blob(`${target.from}:${oldPath}`), blob(`${target.to}:${target.path}`)]
            : target.group === 'staged'
            ? [blob(`HEAD:${oldPath}`), blob(`:${target.path}`)]
            : [target.group === 'untracked' ? null : target.group === 'conflict' ? blob(`HEAD:${target.path}`) : blob(`:${target.path}`), file()],
      );
      return before || after ? { before: url(before), after: url(after) } : null;
    } catch {
      return null;
    }
  }

  /** Num conflito, contra o commit atual: o formato combinado do Git não tem trechos comuns. */
  private localDiff(repo: Repo, file: Pick<GitFile, 'path' | 'oldPath' | 'group'>, flags = DIFF_FLAGS): Promise<ToolBytesResult> {
    return this.read(repo, ['--literal-pathspecs', 'diff', ...flags, ...(file.group === 'staged' ? ['--cached'] : file.group === 'conflict' ? ['HEAD'] : []), '--', ...(file.oldPath ? [file.oldPath] : []), file.path]);
  }

  async remotes(panelId: string): Promise<GitRemote[]> {
    const { repo } = this.panel(panelId);
    const r = await this.read(repo, ['config', '-z', '--get-regexp', '^remote\\..*\\.url$']);
    const found = new Map<string, string>();
    for (const entry of r.stdout.toString('utf8').split('\0')) {
      const at = entry.indexOf('\n');
      const name = entry.slice('remote.'.length, at - '.url'.length);
      if (at > 0 && !found.has(name)) found.set(name, maskCredentials(entry.slice(at + 1)));
    }
    return [...found].map(([name, url]) => ({ name, url }));
  }

  // ---------- operações ----------

  async preview(panelId: string, action: GitAction): Promise<GitPreview> {
    const { repo } = this.panel(panelId);
    const wsl = repo.location.remote;
    if (action.type === 'ignore' || ((action.type === 'trash' || action.type === 'clean') && !wsl)) return { command: null, permanent: false };
    const plan = await this.planFor(repo, action, null);
    const preview: GitPreview = { command: [plan, ...(plan.then ? [plan.then] : [])].map((p) => formatCommand(p.display)).join('\n'), permanent: action.type === 'discard' || action.type === 'discardHunk' || action.type === 'trash' || action.type === 'clean' };
    if (plan.insert) preview.insert = formatCommand(plan.insert);
    if (action.type === 'deleteBranch' || action.type === 'deleteRemoteBranch' || action.type === 'deleteTag') preview.lost = await this.lostCommits(repo, action);
    if (action.type === 'amend') preview.pushed = (await this.read(repo, ['for-each-ref', '--count=1', `--contains=${action.head}`, '--format=x', 'refs/remotes'])).stdout.length > 0;
    if (action.type === 'merge') preview.compare = { own: await this.count(repo, action.intoHash, action.hash), other: await this.count(repo, action.hash, action.intoHash) };
    if (action.type === 'merge') preview.conflicts = await this.forecast(repo, preview.compare!, action.intoHash, action.hash);
    if (action.type === 'pull' && action.mode !== 'ff') {
      const { head, upstream } = await this.status(repo);
      preview.conflicts = head && upstream ? await forecastConflicts(this.deps.git, repo.location.toplevel, head, `refs/remotes/${upstream}`) : null;
    }
    if (action.type === 'rebase') {
      const own = await this.count(repo, action.branchHash, action.hash);
      preview.compare = { own, other: await this.count(repo, action.hash, action.branchHash) };
      preview.conflicts = await this.forecast(repo, preview.compare, action.hash, action.branchHash);
      preview.pushed = (await this.count(repo, action.branchHash, action.hash, '--remotes')) < own;
      preview.merges = own > 0 ? await this.count(repo, '--merges', action.branchHash, action.hash) : 0;
    }
    if (action.type === 'reset') {
      const leaving = await this.leaving(repo, action.head, action.hash);
      preview.leaving = leaving;
      preview.pushed = (await this.count(repo, action.head, action.hash, '--remotes')) < leaving.count;
      if (action.mode === 'hard') preview.losing = await this.losing(repo, action.hash);
    }
    if (action.type === 'pushForce') {
      preview.leaving = await this.leaving(repo, action.hash, `refs/heads/${action.branch}`);
      const reflog = await this.read(repo, ['log', '-g', '--no-show-signature', '--format=%H', `refs/heads/${action.branch}`, '--']);
      preview.rewritten = reflog.stdout.toString('utf8').split('\n').includes(action.hash);
    }
    if (action.type === 'removeWorktree') {
      const tree = (await this.worktrees(repo)).find((w) => w.path === action.path);
      if (!tree) throw new Error('Essa worktree não existe mais.');
      const loss = await this.worktreeLoss(repo, tree);
      preview.worktree = loss;
      preview.command = formatCommand((await this.planFor(repo, { ...action, state: loss.state }, null)).display);
    }
    if (action.type === 'typed') {
      const risk = await this.typedRisk(repo, action.text);
      if (risk) preview.risk = risk;
    }
    if (action.type === 'markResolved') preview.markers = await this.withMarkers(repo, action.paths);
    return preview;
  }

  private async typedRisk(repo: Repo, text: string): Promise<string | null> {
    const typed = parseTyped(text);
    if (!typed.ok) return null;
    const { risk, maybeFile } = typed.command;
    if (risk || !maybeFile) return risk;
    return (await this.read(repo, ['ls-files', '--error-unmatch', '--', maybeFile])).exitCode === 0 ? FILE_RISK : null;
  }

  /** Quando um dos lados só avança, não há o que conflitar. */
  private async forecast(repo: Repo, { own, other }: NonNullable<GitPreview['compare']>, ours: string, theirs: string): Promise<string[] | null> {
    return own === 0 || other === 0 ? [] : forecastConflicts(this.deps.git, repo.location.toplevel, ours, theirs);
  }

  /** Commits alcançados pela primeira revisão e por nenhuma das outras (`--merges` antes dela conta só merges). */
  private async count(repo: Repo, ...revisions: string[]): Promise<number> {
    const at = revisions[0] === '--merges' ? 2 : 1;
    const r = await this.read(repo, ['rev-list', '--count', ...revisions.slice(0, at), '--not', ...revisions.slice(at), '--']);
    if (r.exitCode !== 0) throw new Error(this.message(r, 'Não foi possível comparar os commits.'));
    return Number(r.stdout.toString('utf8').trim());
  }

  /** O que sai ao trocar `from` por `to`. */
  private async leaving(repo: Repo, from: string, to: string): Promise<NonNullable<GitPreview['leaving']>> {
    const [count, gained, log] = await Promise.all([
      this.count(repo, from, to),
      this.count(repo, to, from),
      this.read(repo, ['log', '-z', '--topo-order', '--no-show-signature', '--no-color', '--encoding=UTF-8', `--max-count=${LISTED}`, `--format=format:${LOG_FORMAT}`, from, '--not', to, '--']),
    ]);
    return { count, gained, commits: parseLog(log.stdout.toString('utf8')) };
  }

  /** Alterações que `reset --hard` apagaria, inclusive arquivos novos com o nome de um que o commit tem. */
  private async losing(repo: Repo, hash: string): Promise<NonNullable<GitPreview['losing']>> {
    const { files } = await this.status(repo);
    const tracked = files.filter((f) => f.group !== 'untracked').map((f) => f.path);
    const fresh = files.filter((f) => f.group === 'untracked').map((f) => f.path);
    let clobbered: string[] = [];
    if (fresh.length > 0) {
      const tree = await this.read(repo, ['ls-tree', '-r', '-z', '--name-only', '--full-tree', hash]);
      if (tree.exitCode !== 0) throw new Error(this.message(tree, 'Não foi possível conferir os arquivos do commit.'));
      const names = new Set(tree.stdout.toString('utf8').split('\0'));
      clobbered = fresh.filter((f) => names.has(f));
    }
    return { files: [...new Set([...tracked, ...clobbered])], untracked: clobbered.length > 0 };
  }

  private async withMarkers(repo: Repo, paths: string[]): Promise<string[]> {
    const { files } = await this.status(repo);
    const known = paths.filter((p) => files.some((f) => f.path === p && f.group === 'conflict'));
    const found = await Promise.all(known.map(async (p) => MARKER.test(await readFile(join(repo.location.toplevel, p), 'latin1').catch(() => ''))));
    return known.filter((_, i) => found[i]);
  }

  /** Commits que só a referência a excluir alcança. */
  private async lostCommits(repo: Repo, action: Extract<GitAction, { type: 'deleteBranch' | 'deleteRemoteBranch' | 'deleteTag' }>): Promise<number> {
    const kinds = { deleteBranch: '--branches', deleteRemoteBranch: '--remotes', deleteTag: '--tags' } as const;
    const name = action.type === 'deleteRemoteBranch' ? `${action.remote}/${action.name}` : action.name;
    // `--exclude` vale só para a próxima opção de referências. `HEAD` conta quando não há branch atual.
    const others = Object.entries(kinds).flatMap(([type, option]) => (type === action.type ? [`--exclude=${name}`, option] : [option]));
    const { head } = await this.status(repo);
    const r = await this.read(repo, ['rev-list', '--count', action.hash, '--not', ...others, ...(head ? ['HEAD'] : []), '--']);
    if (r.exitCode !== 0) throw new Error(this.message(r, 'Não foi possível contar os commits.'));
    return Number(r.stdout.toString('utf8').trim());
  }

  /** Linha para escrever no prompt de um terminal, ou null se não der para representá-la com segurança. */
  async insertable(panelId: string, action: GitAction, shell: ShellType): Promise<string | null> {
    const { repo } = this.panel(panelId);
    if (action.type === 'ignore' || ((action.type === 'trash' || action.type === 'clean') && !repo.location.remote)) return null;
    return insertableCommand(await this.planFor(repo, action, (await this.status(repo)).branch), shell);
  }

  async run(panelId: string, action: GitAction): Promise<GitRunResult> {
    const panel = this.panel(panelId);
    if (panel.running) return this.refused('invalid', 'Já há uma operação em andamento neste painel.');
    const abort = new AbortController();
    panel.running = abort;
    const { repo } = panel;
    repo.background?.abort();
    const job = repo.queue.then(() => this.execute(repo, action, abort.signal));
    repo.queue = job.catch(() => undefined);
    try {
      return await job;
    } catch (err) {
      return this.refused('git', err instanceof Error ? err.message : String(err));
    } finally {
      panel.running = null;
      // A observação avisa os outros casos; no WSL ela não existe.
      for (const [id, p] of this.panels) if (p.repo === repo && p !== panel) this.deps.onChanged(id);
    }
  }

  private refused(failure: GitFailure, output: string, command = ''): GitRunResult {
    return { ok: false, command, output, failure, exitCode: null };
  }

  private async execute(repo: Repo, action: GitAction, signal: AbortSignal): Promise<GitRunResult> {
    if (signal.aborted) return this.refused('cancelled', 'Cancelado antes de começar.');
    const status = await this.status(repo);
    const problem = await this.validate(repo, action, status);
    if (problem) return problem;

    if ((action.type === 'trash' || action.type === 'clean') && !repo.location.remote) return this.trash(repo, action.paths, signal);

    if (action.type === 'ignore') return this.ignore(repo, action);

    const plan = await this.planFor(repo, action, status.branch);
    // Lido antes: concluir a operação apaga estes dados.
    const undo = undoOf(action, status.ongoing);
    const start = undo && repo.state.start(status, status.ongoing);
    if (isHunkAction(action)) {
      const patch = await this.patchOf(repo, action, status);
      if (!patch) return this.refused('stale', 'O arquivo mudou desde que o diff foi mostrado. Nada foi feito; confira o diff novo.');
      plan.input = patch;
    }
    if (action.type === 'rewrite') await this.writeRewrite(repo, action);
    let command = `${formatCommand(plan.display)}${isHunkAction(action) ? ` (${action.lines ? `${action.lines.length} linha(s) do ` : ''}trecho ${action.hunk + 1} de ${action.path})` : ''}`;
    const step = ({ args, input, env }: Pick<GitPlan, 'args' | 'input' | 'env'>): Promise<ToolBytesResult> =>
      this.deps.git.run(repo.location.toplevel, args, { write: true, timeoutMs: TIMEOUTS[plan.kind], signal, ...(input !== undefined ? { input } : {}), ...(env ? { extraEnv: env } : {}) });
    let r = await step(plan);
    if (plan.then && r.exitCode === 0) {
      command += `\n${formatCommand(plan.then.display)}`;
      r = await step(plan.then);
    }
    // Num conflito, as mensagens ainda serão usadas ao continuar.
    if (['rewrite', 'continueOp', 'skipOp', 'abortOp'].includes(action.type) && !repo.state.ongoing()) await rm(join(repo.location.gitDir, REWRITE_DIR), { recursive: true, force: true }).catch(() => undefined);
    // Um começo que falhou no meio não deixa uma busca pela metade.
    if (action.type === 'bisectStart' && r.exitCode !== 0 && repo.state.bisecting()) await this.deps.git.run(repo.location.toplevel, ['bisect', 'reset'], { write: true });
    // Só restam commits pulados: o Git sai com 2, mas a marca foi feita.
    if (action.type === 'bisectMark' && r.exitCode === 2 && (await this.bisect(repo))?.unclear) r = { ...r, exitCode: 0 };
    const stdout = action.type === 'typed' ? r.stdout.subarray(0, MAX_TYPED_OUTPUT * 4) : r.stdout;
    const output = maskCredentials([stdout.toString('utf8'), r.stderr].map((t) => t.trim()).filter(Boolean).join('\n'));
    if (r.exitCode === 0) {
      if (undo && start) {
        const after = await this.status(repo);
        if (!after.ongoing && after.branch === start.branch && after.head && after.head !== start.head) repo.undo = { ...undo, branch: start.branch, head: after.head, to: start.head };
      }
      return { ok: true, command, output: this.cut(output), exitCode: 0 };
    }

    if (action.type === 'typed' && r.truncated) return { ok: true, command, output: this.cut(output), exitCode: 0 };

    const lock = join(repo.location.gitDir, 'index.lock');
    const interrupted = r.cancelled || r.timedOut;
    if (interrupted) {
      const reason = r.cancelled ? 'Operação cancelada.' : 'O Git demorou demais e foi interrompido.';
      const left = existsSync(lock) ? `\nO Git deixou um bloqueio em ${lock}. Se nenhum outro programa estiver usando o repositório, apague esse arquivo.` : '';
      return { ok: false, command, output: [reason + left, output].filter(Boolean).join('\n'), failure: r.cancelled ? 'cancelled' : 'timeout', exitCode: null };
    }
    return { ok: false, command, output: output || this.message(r, 'O Git falhou sem explicar o motivo.'), failure: await this.failureOf(repo, action, lock, output, status), exitCode: r.exitCode };
  }

  private cut(output: string): string {
    return output.length > MAX_TYPED_OUTPUT ? `${output.slice(0, MAX_TYPED_OUTPUT)}\n… cortado aqui. Para ver tudo, use a linha de comando.` : output;
  }

  private async ignore(repo: Repo, { path, rule }: Extract<GitAction, { type: 'ignore' }>): Promise<GitRunResult> {
    const line = ignoreLine(path, rule);
    if (!line) return this.refused('invalid', 'Este arquivo não pode ser ignorado dessa forma.');
    const target = join(repo.location.toplevel, '.gitignore');
    const info = await lstat(target).catch(() => null);
    // O Git não segue um atalho, e a escrita iria parar em outro lugar.
    if (info && !info.isFile()) return this.refused('invalid', 'O .gitignore deste repositório não é um arquivo comum.');
    // latin1: os bytes que já estão lá voltam iguais, seja qual for a codificação.
    const next = addIgnore(info ? await readFile(target, 'latin1') : '', Buffer.from(line).toString('latin1'));
    if (next !== null) await writeFile(target, next, 'latin1');
    const check = await this.read(repo, ['check-ignore', '-q', '--', path]);
    return check.exitCode === 0
      ? { ok: true, command: `.gitignore: ${line}`, output: '', exitCode: 0 }
      : this.refused('git', `${line} está no .gitignore, mas outra regra do projeto mantém ${path} na lista.`);
  }

  /** Quem já fez commits aqui, para citar como coautor. */
  async authors(panelId: string): Promise<GitAuthor[]> {
    const { repo } = this.panel(panelId);
    const [log, own] = await Promise.all([this.read(repo, ['log', '--branches', '--remotes', '--no-show-signature', '--no-color', '--encoding=UTF-8', `--max-count=${AUTHOR_COMMITS}`, '--format=%aN%x00%aE', '--']), this.read(repo, ['config', 'user.email'])]);
    return parseAuthors(log.stdout.toString('utf8'), own.stdout.toString('utf8').trim() || null).slice(0, MAX_AUTHORS);
  }

  /**
   * Busca automática: cada repositório com painel aberto cuja última busca (a nossa ou a de qualquer outro
   * programa) já passou do intervalo. Nunca pede senha e cede a vez assim que a pessoa pede uma operação.
   */
  async autoFetch(): Promise<void> {
    const minutes = this.deps.autoFetchMinutes?.() ?? 0;
    if (minutes > 0) await Promise.all([...this.repos.values()].map((repo) => this.fetchQuietly(repo, minutes * 60_000)));
  }

  private async fetchQuietly(repo: Repo, interval: number): Promise<void> {
    const panels = [...this.panels].filter(([, p]) => p.repo === repo);
    if (repo.background || panels.some(([, p]) => p.running) || repo.state.ongoing()) return;
    const fetched = (await stat(join(repo.location.gitDir, 'FETCH_HEAD')).catch(() => null))?.mtimeMs ?? 0;
    if (Date.now() - Math.max(fetched, repo.tried) < interval || repo.background) return;
    repo.tried = Date.now();
    const abort = new AbortController();
    repo.background = abort;
    const job = repo.queue.then(async () => {
      const before = await this.status(repo);
      if (before.remotes.length === 0 || abort.signal.aborted) return;
      const r = await this.deps.git.run(repo.location.toplevel, ['-c', 'credential.interactive=false', 'fetch', '--all', '--quiet'], { write: true, timeoutMs: 120_000, signal: abort.signal, extraEnv: { GCM_INTERACTIVE: 'never', SSH_ASKPASS_REQUIRE: 'never' } });
      if (r.cancelled) return void (repo.tried = 0);
      const after = await this.status(repo);
      const news = (after.behind ?? 0) - (before.behind ?? 0);
      const result: AutoFetchResult = { at: Date.now(), error: r.exitCode === 0 ? null : maskCredentials(r.timedOut ? 'O remoto não respondeu a tempo.' : r.stderr.trim() || 'O Git não respondeu.'), news: news > 0 && after.upstream ? { count: news, upstream: after.upstream } : null };
      for (const [id, p] of this.panels) if (p.repo === repo) this.deps.onFetched?.(id, result);
    });
    repo.queue = job.catch(() => undefined);
    await job.catch(() => undefined).finally(() => (repo.background = null));
  }

  private async writeRewrite(repo: Repo, action: Extract<GitAction, { type: 'rewrite' }>): Promise<void> {
    const dir = join(repo.location.gitDir, REWRITE_DIR);
    await rm(dir, { recursive: true, force: true });
    await mkdir(dir);
    const { todo, messages } = rewriteTodo(action.groups, action.drop);
    await Promise.all([writeFile(join(dir, 'todo'), todo), ...messages.map((m, i) => writeFile(join(dir, `message-${i}`), m))]);
  }

  /** Patch do trecho, refeito com os bytes atuais; null se o diff não é mais o que a pessoa viu. */
  private async patchOf(repo: Repo, action: GitHunkAction, status: GitRepoStatus): Promise<Buffer | null> {
    const file = status.files.find((f) => f.path === action.path && f.group === (action.type === 'unstageHunk' ? 'staged' : 'unstaged'));
    if (!file) return null;
    const r = await this.localDiff(repo, file);
    if (r.exitCode !== 0 || diffId(r.stdout) !== action.diffId) return null;
    const patch = hunkPatch(r.stdout.toString('latin1'), action.hunk, action.type !== 'stageHunk', action.lines);
    return patch === null ? null : Buffer.from(patch, 'latin1');
  }

  /** O motivo sai do estado do repositório: a mensagem do Git muda com o idioma. */
  private async failureOf(repo: Repo, action: GitAction, lock: string, output: string, before: GitRepoStatus): Promise<GitFailure> {
    // Formato de `--porcelain`, igual em qualquer idioma.
    if (planAction(action, null).args[1] === '--porcelain' && /^!\t.*\t\[rejected\]/m.test(output)) return 'rejected';
    if (action.type !== 'fetch' && existsSync(lock)) return 'locked';
    const after = await this.status(repo).catch(() => null);
    if (!after) return 'git';
    if (action.type === 'pull' && action.mode === 'ff' && after.ahead && after.behind) return 'diverged';
    if (after.files.some((f) => f.group === 'conflict')) return 'conflict';
    return BLOCKED_BY_CHANGES.has(action.type) && !after.ongoing && after.head === before.head && after.files.length > 0 ? 'dirty' : 'git';
  }

  /** Confere o pedido com o estado atual; o renderer pode estar com uma lista velha. */
  private async validate(repo: Repo, action: GitAction, status: GitRepoStatus): Promise<GitRunResult | null> {
    if (NOT_IN_BISECT.has(action.type) && repo.state.bisecting()) return this.refused('invalid', 'Encerre o bisect em andamento antes.');
    switch (action.type) {
      case 'typed': {
        const typed = parseTyped(action.text);
        if (!typed.ok) return this.refused('invalid', typed.problem);
        return !action.confirmed && (await this.typedRisk(repo, action.text)) ? this.refused('invalid', 'Este comando pode apagar algo e precisa ser confirmado.') : null;
      }
      case 'stage':
      case 'unstage':
      case 'discard':
      case 'trash': {
        const groups: Record<typeof action.type, GitFileGroup[]> = { stage: ['unstaged', 'untracked'], unstage: ['staged'], discard: ['unstaged'], trash: ['untracked'] };
        const known = new Set(status.files.filter((f) => groups[action.type].includes(f.group)).flatMap((f) => (f.oldPath ? [f.path, f.oldPath] : [f.path])));
        if (action.paths.every((p) => known.has(p) && (action.type !== 'trash' || !p.endsWith('/')))) return null;
        return this.refused('stale', 'Os arquivos mudaram desde que a lista foi mostrada. Confira e tente de novo.');
      }
      case 'ignore':
        return status.files.some((f) => f.group === 'untracked' && f.path === action.path) ? null : this.refused('stale', 'O arquivo não está mais entre os novos. Confira e tente de novo.');
      case 'commit':
        if (!action.message.trim()) return this.refused('invalid', 'Escreva a mensagem do commit.');
        if (status.files.some((f) => f.group === 'conflict')) return this.refused('invalid', 'Resolva os conflitos antes do commit.');
        return status.ongoing === 'merge' || status.files.some((f) => f.group === 'staged') ? null : this.refused('invalid', 'Nada preparado para o commit.');
      case 'amend':
        if (!action.message.trim()) return this.refused('invalid', 'Escreva a mensagem do commit.');
        if (status.ongoing) return this.refused('invalid', 'Termine a operação em andamento antes de corrigir um commit.');
        return status.head === action.head ? null : this.refused('stale', 'O último commit mudou. Confira e tente de novo.');
      case 'renameBranch': {
        const problem = branchNameProblem(action.to);
        if (problem) return this.refused('invalid', problem);
        if (action.from.startsWith('-') || !(await this.refHash(repo, `refs/heads/${action.from}`))) return this.refused('stale', `A branch ${action.from} não existe mais.`);
        return this.checkRefName(repo, `refs/heads/${action.to}`);
      }
      case 'deleteBranch':
        if (action.name.startsWith('-')) return this.refused('invalid', 'Nome de branch inválido.');
        if (action.name === status.branch) return this.refused('invalid', 'Troque de branch antes de excluir esta.');
        return this.sameRef(repo, `refs/heads/${action.name}`, action.hash);
      case 'deleteRemoteBranch':
        if (!status.remotes.includes(action.remote) || action.remote.startsWith('-')) return this.refused('stale', 'Esse remoto não existe mais.');
        return this.sameRef(repo, `refs/remotes/${action.remote}/${action.name}`, action.hash);
      case 'deleteTag':
        if (action.name.startsWith('-')) return this.refused('invalid', 'Nome de tag inválido.');
        return this.sameRef(repo, `refs/tags/${action.name}`, action.hash);
      case 'createTag': {
        const problem = branchNameProblem(action.name)?.replace('de branch', 'de tag').replace('da branch', 'da tag') ?? (action.message !== null && !action.message.trim() ? 'Escreva a mensagem da tag.' : null);
        return problem ? this.refused('invalid', problem) : this.checkRefName(repo, `refs/tags/${action.name}`);
      }
      case 'pushTag':
        if (!status.remotes.includes(action.remote) || action.remote.startsWith('-')) return this.refused('stale', 'Esse remoto não existe mais.');
        return (await this.refHash(repo, `refs/tags/${action.name}`)) ? null : this.refused('stale', `A tag ${action.name} não existe mais.`);
      case 'addRemote':
      case 'setRemoteUrl': {
        const problem = (action.type === 'addRemote' ? remoteNameProblem(action.name) : null) ?? remoteUrlProblem(action.url);
        if (problem) return this.refused('invalid', problem);
        return action.type === 'addRemote' ? null : this.hasRemote(status, action.name);
      }
      case 'renameRemote': {
        const problem = remoteNameProblem(action.to);
        return problem ? this.refused('invalid', problem) : this.hasRemote(status, action.from);
      }
      case 'removeRemote':
        return this.hasRemote(status, action.name);
      case 'createBranch': {
        const problem = branchNameProblem(action.name) ?? (action.start && !HASH.test(action.start) ? 'Commit inválido.' : null);
        if (problem) return this.refused('invalid', problem);
        const check = await this.read(repo, ['check-ref-format', '--branch', action.name]);
        return check.exitCode === 0 ? null : this.refused('invalid', 'O Git não aceita esse nome de branch.');
      }
      case 'switch': {
        const ref = `refs/${action.remote ? 'remotes' : 'heads'}/${action.branch}`;
        const exists = !action.branch.startsWith('-') && (await this.read(repo, ['show-ref', '--verify', '--quiet', ref])).exitCode === 0;
        return exists ? null : this.refused('stale', `A branch ${action.branch} não existe mais.`);
      }
      case 'push':
        if (!status.head) return this.refused('invalid', 'Ainda não há commits para enviar.');
        if (!action.setUpstream) return null;
        if (!status.branch) return this.refused('invalid', 'Crie uma branch para enviar estes commits.');
        return status.remotes.includes(action.setUpstream) && !action.setUpstream.startsWith('-') ? null : this.refused('stale', 'Esse remoto não existe mais.');
      case 'stashPush': {
        const has = (groups: GitFileGroup[]): boolean => status.files.some((f) => groups.includes(f.group));
        if (!status.head) return this.refused('invalid', 'O stash precisa de ao menos um commit.');
        if (has(['conflict'])) return this.refused('invalid', 'Resolva os conflitos antes de guardar.');
        return has(action.untracked ? ['staged', 'unstaged', 'untracked'] : ['staged', 'unstaged']) ? null : this.refused('invalid', action.untracked ? 'Não há alterações para guardar.' : 'Só há arquivos novos. Marque a opção de incluí-los.');
      }
      case 'stashApply':
      case 'stashPop':
      case 'stashDrop':
        return (await this.stashName(repo, action.hash)) ? null : this.refused('stale', 'Esse stash não existe mais. A lista foi atualizada.');
      case 'takeSide': {
        const file = status.files.find((f) => f.path === action.path && f.group === 'conflict');
        return file?.sides && file.sides[action.side] !== action.remove ? null : this.refused('stale', 'O conflito mudou desde que a lista foi mostrada. Confira e tente de novo.');
      }
      case 'takeSides':
        return action.paths.every((p) => status.files.some((f) => f.path === p && f.group === 'conflict' && f.sides?.[action.side])) ? null : this.refused('stale', 'Os conflitos mudaram desde que a lista foi mostrada. Confira e tente de novo.');
      case 'redoConflict':
        return (await this.resolved(repo, status)).includes(action.path) ? null : this.refused('stale', 'O conflito deste arquivo não pode mais ser refeito.');
      case 'markResolved':
        return action.paths.every((p) => status.files.some((f) => f.path === p && f.group === 'conflict')) ? null : this.refused('stale', 'Os arquivos mudaram desde que a lista foi mostrada. Confira e tente de novo.');
      case 'continueOp':
      case 'skipOp':
      case 'abortOp':
        if (status.ongoing !== action.op) return this.refused('stale', 'Essa operação não está mais em andamento.');
        if (action.type === 'skipOp' && action.op === 'merge') return this.refused('invalid', 'Um merge não tem etapas para pular.');
        return action.type === 'continueOp' && status.files.some((f) => f.group === 'conflict') ? this.refused('invalid', 'Resolva os conflitos antes de continuar.') : null;
      case 'merge':
        return this.idle(status) ?? this.isCurrent(status, action.into, action.intoHash) ?? this.sameRef(repo, sourceRef(action.source), action.hash);
      case 'rebase':
        return this.idle(status) ?? this.isCurrent(status, action.branch, action.branchHash) ?? this.sameRef(repo, sourceRef(action.onto), action.hash);
      case 'reset':
        return this.idle(status) ?? this.isCurrent(status, action.branch, action.head) ?? ((await this.refHash(repo, action.hash)) ? null : this.refused('stale', 'Esse commit não existe mais.'));
      case 'revert':
      case 'cherryPick': {
        const busy = this.idle(status);
        if (busy) return busy;
        const log = await this.read(repo, ['log', '--no-walk=unsorted', '--no-show-signature', '--format=%P', ...action.commits, '--']);
        if (log.exitCode !== 0) return this.refused('stale', 'Um dos commits não existe mais.');
        const parents = log.stdout.toString('utf8').replace(/\n$/, '').split('\n').map((l) => l.split(' ').filter(Boolean).length);
        const merges = parents.some((n) => n > 1);
        if (merges && action.commits.length > 1) return this.refused('invalid', 'Há um merge entre os commits. Escolha-o sozinho.');
        if (merges ? !action.mainline || action.mainline > parents[0]! : action.mainline) return this.refused('invalid', 'Escolha em relação a qual dos pais do merge.');
        // No meio de vários commits, alterações locais deixariam a operação pela metade.
        const dirty = action.commits.length > 1 && status.files.some((f) => f.group !== 'untracked');
        return dirty ? this.refused('dirty', 'Há alterações não commitadas. Faça um commit ou guarde-as antes.') : null;
      }
      case 'rewrite': {
        const busy = this.idle(status) ?? this.isCurrent(status, action.branch, action.head);
        if (busy) return busy;
        if (action.groups.some((g) => g.message !== null && !g.message.trim())) return this.refused('invalid', 'Escreva a mensagem do commit.');
        const log = await this.read(repo, ['rev-list', '--parents', action.head, ...(action.base ? ['--not', action.base] : []), '--']);
        if (log.exitCode !== 0) return this.refused('stale', 'Um dos commits não existe mais.');
        const range = log.stdout.toString('utf8').trim().split('\n').map((l) => l.split(' '));
        if (range.some((c) => c.length > 2)) return this.refused('invalid', 'Há um merge entre os commits. Use a linha de comando para reorganizá-los.');
        // Cada commit do intervalo aparece uma vez: nenhum some sem ter sido removido de propósito.
        const asked = [...action.groups.flatMap((g) => g.commits), ...action.drop].sort().join();
        return asked === range.map((c) => c[0]!).sort().join() ? null : this.refused('stale', 'Os commits mudaram desde que a tela foi aberta. Abra de novo.');
      }
      case 'undo': {
        const { undo } = repo;
        if (!undo || !this.canUndo(repo, status) || undo.to !== action.to || undo.mode !== action.mode || undo.head !== action.head) return this.refused('stale', 'A branch mudou depois dessa operação. Nada foi desfeito.');
        const staged = action.mode === 'mixed' && status.files.some((f) => f.group === 'staged');
        return staged ? this.refused('invalid', 'Há arquivos preparados, e desfazer tiraria o preparo deles. Faça o commit ou desfaça o preparo antes.') : null;
      }
      case 'pushForce':
        if (!status.remotes.includes(action.remote) || action.remote.startsWith('-')) return this.refused('stale', 'Esse remoto não existe mais.');
        if (status.branch !== action.branch) return this.refused('stale', `${action.branch} não é mais a branch atual.`);
        return this.sameRef(repo, `refs/remotes/${action.remote}/${action.name}`, action.hash);
      case 'addWorktree': {
        if (!isAbsolute(action.path)) return this.refused('invalid', 'Informe o caminho completo da pasta.');
        if (!existsSync(dirname(action.path))) return this.refused('invalid', `A pasta ${dirname(action.path)} não existe.`);
        const busy = await occupied(action.path);
        if (busy) return this.refused('invalid', busy);
        if (!action.start) return !action.branch.startsWith('-') && (await this.refHash(repo, `refs/heads/${action.branch}`)) ? null : this.refused('stale', `A branch ${action.branch} não existe mais.`);
        const problem = branchNameProblem(action.branch);
        return problem ? this.refused('invalid', problem) : this.checkRefName(repo, `refs/heads/${action.branch}`);
      }
      case 'removeWorktree': {
        const tree = (await this.worktrees(repo)).find((w) => w.path === action.path);
        if (!tree) return this.refused('stale', 'Essa worktree não existe mais.');
        if (tree.main || tree.current) return this.refused('invalid', 'Esta é a pasta do repositório ou a deste painel, e não pode ser removida por aqui.');
        if (tree.locked) return this.refused('invalid', 'Esta worktree está travada. Para liberá-la: git worktree unlock.');
        return (await this.worktreeLoss(repo, tree)).state === action.state ? null : this.refused('stale', 'Os arquivos da worktree mudaram depois da confirmação. Nada foi removido; confira de novo.');
      }
      case 'updateSubmodules': {
        const known = new Set((await this.submodules(repo)).map((s) => s.path));
        return action.paths.every((p) => known.has(p)) ? null : this.refused('stale', 'A lista de submódulos mudou. Confira e tente de novo.');
      }
      case 'bisectStart': {
        const busy = this.idle(status);
        if (busy) return busy;
        if (action.good === action.bad) return this.refused('invalid', 'O commit bom e o ruim precisam ser diferentes.');
        if (!(await this.refHash(repo, action.good)) || !(await this.refHash(repo, action.bad))) return this.refused('stale', 'Um dos commits não existe mais.');
        // A busca troca de commit várias vezes: alterações locais atrapalhariam os testes e as trocas.
        return status.files.some((f) => f.group !== 'untracked') ? this.refused('dirty', 'Há alterações não commitadas. Faça um commit ou guarde-as antes.') : null;
      }
      case 'bisectMark':
        if (!repo.state.bisecting()) return this.refused('stale', 'O bisect já foi encerrado.');
        return (await this.refHash(repo, action.hash)) ? null : this.refused('stale', 'Esse commit não existe mais.');
      case 'bisectReset':
        return repo.state.bisecting() ? null : this.refused('stale', 'O bisect já foi encerrado.');
      case 'clean': {
        const known = new Set((await listCleanable(this.deps.git, repo.location)).map((f) => f.path));
        return action.paths.every((p) => known.has(p)) ? null : this.refused('stale', 'Os arquivos mudaram desde que a lista foi mostrada. Confira e tente de novo.');
      }
      default:
        return null;
    }
  }

  private idle(status: GitRepoStatus): GitRunResult | null {
    return status.ongoing ? this.refused('invalid', 'Termine ou aborte a operação em andamento antes.') : null;
  }

  private isCurrent(status: GitRepoStatus, branch: string, hash: string): GitRunResult | null {
    return status.branch === branch && status.head === hash ? null : this.refused('stale', `A branch ${branch} mudou desde que o grafo foi mostrado. Confira e tente de novo.`);
  }

  private hasRemote(status: GitRepoStatus, name: string): GitRunResult | null {
    return status.remotes.includes(name) && !name.startsWith('-') ? null : this.refused('stale', 'Esse remoto não existe mais.');
  }

  /** Commit para o qual a referência aponta (o da tag anotada, não o objeto dela). */
  private async refHash(repo: Repo, ref: string): Promise<string | null> {
    const r = await this.read(repo, ['rev-parse', '--verify', '--quiet', `${ref}^{}`]);
    return r.exitCode === 0 ? r.stdout.toString('utf8').trim() : null;
  }

  private async sameRef(repo: Repo, ref: string, hash: string): Promise<GitRunResult | null> {
    return (await this.refHash(repo, ref)) === hash ? null : this.refused('stale', 'Ela mudou desde que a lista foi mostrada. Confira e tente de novo.');
  }

  private async checkRefName(repo: Repo, ref: string): Promise<GitRunResult | null> {
    return (await this.read(repo, ['check-ref-format', ref])).exitCode === 0 ? null : this.refused('invalid', 'O Git não aceita esse nome.');
  }

  private async trash(repo: Repo, paths: string[], signal: AbortSignal): Promise<GitRunResult> {
    const command = `(Lixeira) ${paths.slice(0, 3).join(', ')}${paths.length > 3 ? ` e mais ${paths.length - 3}` : ''}`;
    const failed: string[] = [];
    for (const [i, path] of paths.entries()) {
      if (signal.aborted) return { ok: false, command, output: `Cancelado: ${i} de ${paths.length} já foram para a Lixeira.`, failure: 'cancelled', exitCode: null };
      try {
        await this.deps.desktop.trashItem(join(repo.location.toplevel, path.replace(/\/$/, '')));
      } catch {
        failed.push(path);
      }
    }
    if (failed.length === 0) return { ok: true, command, output: '', exitCode: 0 };
    return { ok: false, command, output: `Não foi possível mover para a Lixeira: ${failed.join(', ')}`, failure: 'git', exitCode: null };
  }

  private message(r: ToolBytesResult, fallback: string): string {
    if (!r.found) return 'O Git não foi encontrado.';
    if (r.timedOut) return 'O Git demorou demais para responder.';
    return maskCredentials(r.stderr.trim()) || fallback;
  }
}
