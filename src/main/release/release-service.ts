import { writeFile } from 'node:fs/promises';
import { join, relative } from 'node:path';
import { maskCredentials, type GitSource } from '@shared/git/actions';
import { parseWorktrees, worktreeFolder } from '@shared/git/repos';
import { checksText, titleProblem } from '@shared/pulls/draft';
import { copiedFrom } from '@shared/release/history';
import { selectionOf, selectionProblem } from '@shared/release/selection';
import { isFinal, planSteps, pullSteps, releaseArgs, releaseBranch } from '@shared/release/steps';
import type { ReleaseCheck, ReleaseCommit, ReleaseDraft, ReleaseMerge, ReleasePageResult, ReleasePullRequest, ReleaseRequest, ReleaseResult, ReleaseRun, ReleaseRunView, ReleaseSeen, ReleaseStep, ReleaseViewResult } from '@shared/release/types';
import { tagFor, versionProblem } from '@shared/release/version';
import { fromGitPath, toGitPath, type GitRunner, type GitRunOptions, type RepoLocation } from '../git/git-runner';
import { occupied } from '../git/git-setup';
import { RepoState } from '../git/repo-state';
import { forecastConflicts } from '../git/merge-forecast';
import type { DialogPort } from '../ports';
import { HostError } from '../pulls/host';
import type { PullService } from '../pulls/pull-service';
import { declaredVersion, writeVersion } from './project-version';
import { ReleaseReader, type RepoData } from './release-reader';
import type { ReleaseEntry, ReleaseStore } from './release-store';

const LOCAL_TIMEOUT_MS = 10 * 60_000;
const NETWORK_TIMEOUT_MS = 15 * 60_000;
const TAGS_TIMEOUT_MS = 15_000;
const CHANGED = 'O repositório mudou depois da conferência. Nada foi feito; confira de novo.';
const OUTPUT_LINES = 20;
const NOT_SENT: ReleasePageResult = { ok: false, problem: 'error', message: 'Envie a tag antes de publicar a release.', command: null };

export interface ReleaseServiceDeps {
  git: GitRunner;
  store: ReleaseStore;
  dialogs: Pick<DialogPort, 'saveFile'>;
  pulls: Pick<PullService, 'open' | 'view' | 'unavailable' | 'releasePage' | 'publishRelease'>;
  /** Espera as operações do painel Git neste repositório e segura as próximas. */
  exclusive: <T>(repoKey: string, job: () => Promise<T>) => Promise<T>;
  onProgress: (root: string, run: ReleaseRunView) => void;
}

interface Checked extends ReleaseCheck {
  data: RepoData;
  branch: string;
  tag: string;
  copies: ReleaseCommit[];
  base: string;
  /** Branch que será juntada. */
  source: GitSource | null;
}

/** Etapa que não deu certo, com o que mostrar. */
class StepError extends Error {}

const plural = (n: number, one: string, many: string): string => (n === 1 ? `1 ${one}` : `${n} ${many}`);
const PROTECTED = /TF402455|protected branch|GH006|GH013/i;
/** O que fazer quando o remoto recusa. */
function pushAdvice(output: string, branch: string): string {
  // GitHub e GitLab dizem "protected branch"; o Azure DevOps, TF402455.
  if (PROTECTED.test(output)) return `${branch} é protegida no remoto e não aceita envio direto. Use “Enviar por pull request”.\n\n`;
  if (/\[rejected\]|non-fast-forward|fetch first/.test(output)) return 'O remoto tem commits que você ainda não tem. Faça Pull no painel Git e continue.\n\n';
  return '';
}
const isDone = (s: ReleaseStep): boolean => s.state === 'done' || s.state === 'skipped';
/** Tem uma pasta só dela, criada pela primeira etapa. */
const hasFolder = (run: ReleaseRun): boolean => run.partial || run.apart;
/** A branch foi criada por esta release. */
const ownBranch = (run: ReleaseRun): boolean => run.partial || run.pull !== null;
const samePath = (a: string, b: string): boolean => relative(a, b) === '';

/** Monta e executa a release: tudo é conferido de novo aqui, e só etapas mostradas antes são executadas. */
export class ReleaseService {
  private readonly reader: ReleaseReader;
  private readonly running = new Map<string, AbortController>();
  private readonly failures = new Map<string, string>();

  constructor(private readonly deps: ReleaseServiceDeps) {
    this.reader = new ReleaseReader(deps.git);
  }

  busyCount(): number {
    return this.running.size;
  }

  stopAll(): void {
    for (const abort of this.running.values()) abort.abort();
  }

  // ---------- leitura ----------

  private async locate(cwd: string): Promise<{ key: string; location: RepoLocation }> {
    const found = await this.deps.git.locate(cwd);
    if ('problem' in found) throw new Error(found.problem === 'noGit' ? 'O Git não foi encontrado.' : found.problem === 'timeout' ? 'O Git demorou demais para responder.' : 'Esta pasta não está em um repositório Git.');
    const { location } = found;
    // Todas as worktrees do repositório veem a mesma release.
    return { key: location.commonDir.includes('\\') ? location.commonDir.toLowerCase() : location.commonDir, location };
  }

  /** O repositório de onde a release parte, mesmo quando pedida de dentro da pasta dela. */
  private async open(cwd: string): Promise<{ key: string; location: RepoLocation; entry: ReleaseEntry | null }> {
    const { key, location } = await this.locate(cwd);
    const entry = await this.deps.store.get(key);
    if (!entry?.run || samePath(entry.root, location.toplevel)) return { key, location, entry };
    const origin = await this.locate(entry.root).catch(() => null);
    return origin?.key === key ? { key, location: origin.location, entry } : { key, location, entry };
  }

  /** null se dá para montar uma release agora. */
  private blocked(location: RepoLocation, { status, chosen }: Pick<RepoData, 'status' | 'chosen'>): string | null {
    const state = new RepoState(location.gitDir);
    const ongoing = state.ongoing();
    if (!status.head) return 'Este repositório ainda não tem commits.';
    if (ongoing) return `Há uma operação do Git em andamento (${ongoing === 'cherryPick' ? 'cópia de commits' : ongoing}). Termine ou cancele antes de montar uma release.`;
    if (state.bisecting()) return 'Há uma busca (bisect) em andamento. Encerre-a antes de montar uma release.';
    if (!chosen.branch) return 'Nenhuma branch está selecionada. Troque para a branch que será lançada.';
    return null;
  }

  /** `source` e `branch` ausentes: as da montagem salva; null: nenhuma outra e a que está aberta. */
  async view(cwd: string, start: string | null, source?: GitSource | null, branch?: string | null): Promise<ReleaseViewResult> {
    try {
      const { key, location, entry } = await this.open(cwd);
      const root = location.toplevel;
      const from = source === undefined ? (entry?.draft?.source ?? null) : source;
      const base = branch === undefined ? (entry?.draft?.branch ?? null) : branch;
      const data = await this.reader.read(root, start ?? entry?.draft?.start ?? null, from, base).catch((err) => {
        // O ponto de partida salvo pode ter deixado de existir.
        if (start || !entry?.draft?.start) throw err;
        return this.reader.read(root, null, from, base);
      });
      const problem = entry?.run ? null : this.blocked(location, data);
      if (problem) return { ok: false, message: problem };
      const { status, chosen, source: found, ...rest } = data;
      // Uma sugestão que não deu para calcular não impede de montar.
      const hint = found || entry?.run ? null : await this.reader.hint(root, data).catch(() => null);
      return { ok: true, view: { ...rest, source: found && { kind: found.kind, name: found.name }, hint, branch: chosen.branch, upstream: chosen.upstream, remoteBranches: await this.remoteBranches(root, rest.remotes), current: status.branch, head: chosen.head!, draft: entry?.draft ?? null, run: entry?.run ? await this.describe(key, entry.run) : null } };
    } catch (err) {
      return { ok: false, message: err instanceof Error ? err.message : String(err) };
    }
  }

  private async remoteBranches(root: string, remotes: readonly string[]): Promise<Record<string, string[]>> {
    const refs = (await this.deps.git.text(root, ['for-each-ref', '--format=%(refname)', 'refs/remotes'])).stdout.split(/\r?\n/);
    return Object.fromEntries(remotes.map((remote) => [remote, refs.flatMap((r) => (r.startsWith(`refs/remotes/${remote}/`) ? [r.slice(`refs/remotes/${remote}/`.length)] : [])).filter((b) => b !== 'HEAD')]));
  }

  private async describe(key: string, run: ReleaseRun): Promise<ReleaseRunView> {
    const assembled = run.steps.every((s) => isFinal(s.kind) || isDone(s));
    const stopped = run.steps.find((s) => s.state === 'conflict');
    let folder: ReleaseRunView['folder'] = null;
    let conflict: ReleaseRunView['conflict'] = null;
    if (hasFolder(run)) {
      const status = await this.reader.status(run.path).catch(() => null);
      if (status?.head) {
        // Fora da parcial, os commits da pasta são da própria branch e continuam nela.
        const count = ownBranch(run) ? Number(await this.reader.text(run.path, ['rev-list', '--first-parent', '--count', `${run.base}..${status.head}`])) : 0;
        const made = run.steps.filter((s) => s.state === 'done' && (s.kind === 'copy' || s.kind === 'version' || s.kind === 'merge')).length;
        folder = { head: status.head, dirty: status.files.length, extra: assembled ? Math.max(0, count - made) : 0 };
        if (stopped && ownBranch(run)) conflict = { subject: stopped.label, files: status.files.filter((f) => f.group === 'conflict').map((f) => f.path) };
      }
    }
    // Cancelar apaga a branch criada para a release, e o merge vai junto.
    const merge = ownBranch(run) ? null : await this.mergeState(run);
    if (stopped && merge) {
      const status = await this.reader.status(run.path).catch(() => null);
      if (status) conflict = { subject: stopped.label, files: status.files.filter((f) => f.group === 'conflict').map((f) => f.path) };
    }
    const running = this.running.has(key);
    // O app fechou no meio de uma etapa: ela não está mais rodando.
    const steps = running ? run.steps : run.steps.map((s) => (s.state === 'running' ? { ...s, state: 'pending' as const } : s));
    const failure = this.failures.get(key) ?? null;
    return { ...run, steps, running, failure, protectedBranch: !!failure && PROTECTED.test(failure), conflict, assembled, finished: run.steps.every(isDone), folder, merge };
  }

  /** Onde está o merge desta release, pelo repositório: ele pode ter sido concluído ou desfeito no painel Git. */
  private async mergeState(run: ReleaseRun): Promise<ReleaseMerge | null> {
    const step = run.steps.find((s) => s.kind === 'merge');
    if (!step) return null;
    const cwd = run.path;
    const [head, merging, branch] = await Promise.all([this.reader.commitOf(cwd, 'HEAD'), this.reader.commitOf(cwd, 'MERGE_HEAD'), this.currentBranch(cwd)]);
    if (!head) return null;
    if (branch !== run.branch) return { head, undo: step.state === 'pending' ? 'none' : 'kept' };
    if (head === run.base) return { head, undo: merging === step.hash ? 'abort' : 'none' };
    // Com outros commits por cima, ou já em um remoto, voltar a branch apagaria mais do que esta release fez.
    const own = step.state === 'done' ? head === run.commit : await this.joined(run, step.hash!, head);
    if (!own && step.state === 'pending') return { head, undo: 'none' };
    const sent = own && (await this.reader.text(cwd, ['for-each-ref', '--count=1', '--format=x', `--contains=${head}`, 'refs/remotes'])).trim() !== '';
    return { head, undo: own && !sent && !merging ? 'reset' : 'kept' };
  }

  private async currentBranch(cwd: string): Promise<string> {
    return (await this.deps.git.text(cwd, ['symbolic-ref', '--quiet', '--short', 'HEAD'])).stdout.trim();
  }

  /** `commit` é o merge de `hash` no ponto de partida da release. */
  private async joined(run: ReleaseRun, hash: string, commit: string): Promise<boolean> {
    return (await this.reader.text(run.path, ['rev-list', '--parents', '-n', '1', commit])).trim() === `${commit} ${run.base} ${hash}`;
  }

  // ---------- montagem ----------

  async saveDraft(cwd: string, draft: ReleaseDraft | null): Promise<void> {
    const { key, location, entry } = await this.open(cwd);
    if (entry?.run) return;
    await this.deps.store.set(key, draft && { root: location.toplevel, draft, run: null });
  }

  async check(cwd: string, request: ReleaseRequest): Promise<ReleaseCheck> {
    const { location } = await this.open(cwd);
    const { problems, warnings, steps, partial, path, seen } = await this.examine(location, request);
    return { problems, warnings, steps, partial, path, seen };
  }

  private async examine(location: RepoLocation, request: ReleaseRequest): Promise<Checked> {
    const root = location.toplevel;
    const data = await this.reader.read(root, request.start, request.source, request.branch);
    const { status, chosen, last, source } = data;
    const selection = selectionOf(data.commits, request.opened, request.selected);
    const { partial } = selection;
    const problems: string[] = [];
    const warnings: string[] = [];
    const need = (problem: string | null | false): void => void (problem && problems.push(problem));

    need(this.blocked(location, data));
    need(selectionProblem(selection, data, request.start));
    need(request.branch !== null && request.branch !== chosen.branch && `A branch ${request.branch} não existe mais.`);
    need(request.source && !source && `A branch ${request.source.name} não existe mais.`);
    const badVersion = versionProblem(request.version, data.tags);
    need(badVersion);
    const missing = request.remote && !data.remotes.includes(request.remote);
    need(missing && `O remoto ${request.remote} não existe mais.`);
    const known = new Set(data.files.map((f) => f.path));
    need(request.files.some((f) => !known.has(f)) && 'Um dos arquivos de versão não existe mais.');

    const { version, target, remote } = request;
    const tag = tagFor(version, last);
    const pull = target === 'pull' ? request.pull : null;
    need(target === 'pull' && !pull && 'Escolha a branch de destino do pull request.');
    const created = partial || pull !== null;
    const branch = created ? releaseBranch(version) : (chosen.branch ?? '');
    const first = data.commits[0]?.hash ?? '';
    const base = partial ? (last?.hash ?? request.start ?? first) : (chosen.head ?? '');
    // Sem versão anterior, a release parcial nasce no primeiro commit, que então não precisa ser copiado.
    const copies = partial ? selection.included.filter((c) => c.hash !== base) : [];

    // Se nada dela falta aqui, não há o que juntar.
    const merge = !partial && source && selection.included.some((c) => c.incoming) ? source : null;

    const files: string[] = [];
    if (!badVersion && base) {
      for (const file of request.files.filter((f) => known.has(f))) {
        const declared = partial ? await this.reader.fileAt(root, base, file).then((c) => c && declaredVersion(file, c)) : data.files.find((f) => f.path === file)!.version;
        // O merge pode trazer outro número: o arquivo só fica de fora se os dois lados já têm a versão.
        const brought = merge && (await this.reader.fileAt(root, merge.hash, file));
        const other = brought && declaredVersion(file, brought);
        if ((declared && declared !== version) || (other && other !== version)) files.push(file);
      }
    }
    // Só para a tag não é preciso abrir a branch.
    const apart = !partial && (pull !== null || (!chosen.current && (merge !== null || files.length > 0)));
    const path = partial || apart ? worktreeFolder(root, releaseBranch(version)) : root;
    if ((partial || apart) && !badVersion) {
      if (created && (await this.reader.commitOf(root, `refs/heads/${branch}`))) problems.push(`A branch ${branch} já existe. Escolha outra versão ou exclua a branch.`);
      need(await occupied(path));
      need(toGitPath(location, path) === null && 'A pasta da release não fica visível para o Git do WSL.');
      const open = apart && !created && (await this.worktrees(location)).find((w) => w.branch === branch);
      need(!!open && `${branch} está aberta em ${open.path}. Monte a release a partir dessa pasta, ou feche-a antes.`);
    } else if (!partial && chosen.current) {
      const dirty = files.filter((f) => status.files.some((s) => s.path === f));
      need(dirty.length > 0 && `${dirty.join(', ')}: há alterações não commitadas neste arquivo, que entrariam no commit da versão. Faça um commit ou guarde-as antes.`);
    }
    if (merge) {
      const clash = await forecastConflicts(this.deps.git, root, base, merge.hash);
      if (clash?.length) warnings.push(`O merge de ${merge.name} vai dar conflito em ${clash.slice(0, 5).join(', ')}${clash.length > 5 ? ` e mais ${clash.length - 5}` : ''}. A release para nele, para você resolver no painel Git.`);
    }
    if (merge && !created && chosen.current && status.head) {
      const changed = new Set((await this.reader.text(root, ['diff', '--name-only', '--no-renames', '-z', `${status.head}...${merge.hash}`, '--'])).split('\0').filter(Boolean));
      const touched = [...new Set(status.files.flatMap((f) => (changed.has(f.path) ? [f.path] : [])))];
      need(touched.length > 0 && `${touched.slice(0, 5).join(', ')}${touched.length > 5 ? ` e mais ${touched.length - 5}` : ''}: há alterações locais em arquivos que o merge de ${merge.name} muda. Faça um commit ou guarde-as antes.`);
      need(touched.length === 0 && status.files.some((f) => f.group === 'staged') && 'Há arquivos preparados para commit, e o Git não faz um merge assim. Faça o commit ou tire-os da preparação.');
    }
    if (source?.upstream) {
      const behind = await this.behind(root, { head: source.hash, upstream: source.upstream });
      if (behind > 0) warnings.push(`${source.name} está ${plural(behind, 'commit', 'commits')} atrás de ${source.upstream}. Eles ficam fora desta release.`);
    }
    if (pull) {
      need(!remote && 'Escolha o remoto que recebe o pull request.');
      need(titleProblem(pull.title));
      if (remote && !missing) {
        const there = await this.reader.commitOf(root, `refs/remotes/${remote}/${pull.base}`);
        need(!there && `A branch ${pull.base} não existe em ${remote}. Use Buscar no painel Git ou escolha outro destino.`);
        need(!!there && files.length === 0 && copies.length === 0 && !merge && !!chosen.head && (await this.behind(root, { head: `refs/remotes/${remote}/${pull.base}`, upstream: null, tip: chosen.head })) === 0 && `${remote}/${pull.base} já tem tudo desta release: não há o que levar por pull request.`);
        need(await this.deps.pulls.unavailable(root, remote));
      }
    }
    if (target !== 'prepare' && remote && !missing && !badVersion) {
      const r = await this.deps.git.text(root, ['ls-remote', '--tags', remote, `refs/tags/${tag}`], { write: true, timeoutMs: TAGS_TIMEOUT_MS });
      if (r.exitCode === 0) need(r.stdout.trim() !== '' && `A tag ${tag} já existe em ${remote}. Use Buscar no painel Git para trazê-la.`);
      else warnings.push(`Não foi possível consultar ${remote} agora. Se a tag ${tag} já existir lá, o envio será recusado.`);
    }

    const local = status.files.length;
    if (local > 0) warnings.push(`${plural(local, 'arquivo com alterações locais fica', 'arquivos com alterações locais ficam')} fora da release.`);
    const late = partial ? 0 : chosen.current ? status.behind : await this.behind(root, chosen);
    if (late) warnings.push(`${chosen.branch} está ${plural(late, 'commit', 'commits')} atrás de ${chosen.upstream}. ${target === 'tag' && remote ? 'O envio deve ser recusado: faça Pull antes.' : 'Eles ficam fora desta release.'}`);
    if (partial && files.length > 0) warnings.push(`O commit com a versão fica só em ${branch}; ${chosen.branch} continua com o número atual.`);

    const steps = planSteps({ pull: pull?.base ?? null, version, tag, partial, apart, target, remote, branch, remoteBranch: this.remoteBranch(chosen.upstream, remote, branch, partial), path, base: (partial && last?.tag) || base.slice(0, 8), copies, merge: merge && { source: { kind: merge.kind, name: merge.name }, hash: merge.hash }, files });
    if (steps.length === 0) problems.push(`Não há nada a preparar: a versão já é ${version}. Escolha criar a tag ou desmarque um commit.`);
    return { problems, warnings, steps, partial, path, seen: { head: chosen.head ?? '', last: last?.hash ?? null, source: source?.hash ?? null, apart }, data, branch, tag, copies, base, source: merge && { kind: merge.kind, name: merge.name } };
  }

  /** Commits do upstream que faltam na branch, como na última busca. */
  private async behind(root: string, { head, upstream, tip = upstream && `refs/remotes/${upstream}` }: { head: string | null; upstream: string | null; tip?: string | null }): Promise<number> {
    return head && tip ? Number((await this.deps.git.text(root, ['rev-list', '--count', `${head}..${tip}`, '--'])).stdout.trim()) : 0;
  }

  private remoteBranch(upstream: string | null, remote: string | null, branch: string, partial: boolean): string {
    return !partial && upstream && remote && upstream.startsWith(`${remote}/`) ? upstream.slice(remote.length + 1) : branch;
  }

  // ---------- execução ----------

  async start(cwd: string, request: ReleaseRequest, draft: ReleaseDraft, seen: ReleaseSeen): Promise<ReleaseResult> {
    const { key, location, entry } = await this.open(cwd);
    if (entry?.run) return { ok: false, changed: true, message: 'Já há uma release em andamento neste repositório.' };
    return this.execute(key, location, async () => {
      const checked = await this.examine(location, request);
      if (checked.seen.head !== seen.head || checked.seen.last !== seen.last || checked.seen.source !== seen.source || checked.seen.apart !== seen.apart) return { changed: true, message: CHANGED };
      if (checked.problems.length > 0) return { changed: true, message: checked.problems.join('\n') };
      const { partial, steps, tag, branch, path, base, source, seen: { apart } } = checked;
      const run: ReleaseRun = { version: request.version, tag, partial, apart, target: request.target, remote: request.target === 'prepare' ? null : request.remote, branch, path, base, source, files: request.files, notes: request.notes, pull: request.target === 'pull' && request.pull ? { ...request.pull, id: null, url: null, checks: null, from: null } : null, steps, commit: partial ? null : base, adjusted: [] };
      const next: ReleaseEntry = { root: location.toplevel, draft, run };
      await this.deps.store.set(key, next);
      return next;
    }, false);
  }

  /** Continua de onde parou. `publish`: também a tag e o envio de uma release parcial já montada em `head`. */
  async resume(cwd: string, publish: boolean, head: string | null): Promise<ReleaseResult> {
    const { key, location, entry } = await this.open(cwd);
    if (!entry?.run) return { ok: false, changed: true, message: 'Não há release em andamento neste repositório.' };
    const { run } = entry;
    return this.execute(key, location, async () => {
      if (publish && run.partial && !run.commit && (await this.reader.commitOf(run.path, 'HEAD')) !== head) return { changed: true, message: 'A pasta da release mudou depois da conferência. Nada foi feito; confira de novo.' };
      return entry;
    }, publish);
  }

  /** O remoto não aceita envio direto: o que já foi montado passa a ir por um pull request, com a tag só depois do merge. */
  async toPull(cwd: string, pull: ReleasePullRequest): Promise<ReleaseResult> {
    const { key, location, entry } = await this.open(cwd);
    const run = entry?.run;
    const push = run?.steps.find((s) => s.kind === 'push');
    if (!run || run.pull || !run.remote || !run.commit || !push || push.state === 'done' || !run.steps.every((s) => isFinal(s.kind) || isDone(s))) return { ok: false, changed: true, message: 'Esta release não está em um ponto que possa ir por pull request.' };
    const problem = titleProblem(pull.title);
    if (problem) return { ok: false, changed: false, message: problem };
    return this.execute(key, location, async () => {
      const root = location.toplevel;
      const [commit, branch] = [run.commit!, releaseBranch(run.version)];
      if (!(await this.reader.commitOf(root, `refs/remotes/${run.remote}/${pull.base}`))) return { changed: false, message: `A branch ${pull.base} não existe em ${run.remote}.` };
      if (!run.partial) {
        if (await this.reader.commitOf(root, `refs/heads/${branch}`)) return { changed: false, message: `A branch ${branch} já existe. Exclua-a no painel Git e tente de novo.` };
        // Na pasta só dela, a branch nova é aberta ali; na do usuário, só é criada.
        if (run.apart) await this.folder(run);
        await this.must(run.path, run.apart ? ['switch', '--no-track', '-c', branch, commit] : ['branch', '--no-track', branch, commit]);
      }
      // Ela está no commit de antes do merge, e nunca saiu daqui.
      if ((await this.reader.commitOf(root, `refs/tags/${run.tag}`)) === commit) await this.must(root, ['tag', '-d', run.tag]);
      const made: ReleaseStep[] = run.partial ? [] : [{ id: 'branch', kind: 'branch', label: `Criar a branch ${branch} com o que foi montado`, command: `git branch ${branch} ${commit.slice(0, 8)}`, remote: false, state: 'done' }];
      entry.run = {
        ...run,
        target: 'pull',
        branch,
        pull: { ...pull, id: null, url: null, checks: null, from: run.partial ? null : run.branch },
        steps: [...run.steps.filter((s) => !isFinal(s.kind) && (run.partial || s.kind !== 'branch')), ...made, ...pullSteps({ remote: run.remote!, branch, tag: run.tag, base: pull.base })],
      };
      await this.deps.store.set(key, entry);
      return entry;
    }, true);
  }

  stop(cwd: string): Promise<void> {
    return this.open(cwd).then(({ key }) => this.running.get(key)?.abort());
  }

  private async execute(key: string, location: RepoLocation, prepare: () => Promise<ReleaseEntry | { changed: boolean; message: string }>, publish: boolean): Promise<ReleaseResult> {
    if (this.running.has(key)) return { ok: false, changed: false, message: 'A release já está em andamento.' };
    const abort = new AbortController();
    this.running.set(key, abort);
    this.failures.delete(key);
    const job = async (): Promise<ReleaseResult> => {
      const entry = await prepare();
      if ('changed' in entry) return { ok: false, ...entry };
      const run = entry.run!;
      const save = async (): Promise<void> => {
        await this.deps.store.set(key, entry);
        this.deps.onProgress(entry.root, await this.describe(key, run));
      };
      for (const step of run.steps) {
        if (isDone(step)) continue;
        // A parcial para depois de montada: é a hora de testar.
        if (isFinal(step.kind) && run.partial && !publish) break;
        if (abort.signal.aborted) return this.failed(key, step, save, 'Parado antes desta etapa. Continue quando quiser.', 'pending');
        const before = step.state;
        step.state = 'running';
        await save();
        try {
          step.state = await this.perform(location, run, step, before, abort.signal);
        } catch (err) {
          return this.failed(key, step, save, err instanceof HostError ? err.fullText : err instanceof Error ? err.message : String(err), 'failed');
        }
        await save();
        if (step.state === 'conflict' || step.state === 'waiting') return { ok: true };
      }
      if (run.partial && !run.commit && run.steps.every(isDone)) {
        run.commit = await this.reader.commitOf(run.path, 'HEAD');
        await save();
      }
      return { ok: true };
    };
    try {
      return await this.deps.exclusive(location.key, job);
    } catch (err) {
      return { ok: false, changed: false, message: err instanceof Error ? err.message : String(err) };
    } finally {
      this.running.delete(key);
      const entry = await this.deps.store.get(key);
      if (entry?.run) this.deps.onProgress(entry.root, await this.describe(key, entry.run));
    }
  }

  private async failed(key: string, step: ReleaseStep, save: () => Promise<void>, message: string, state: 'failed' | 'pending'): Promise<ReleaseResult> {
    step.state = state;
    this.failures.set(key, message);
    await save();
    return { ok: false, changed: false, message };
  }

  /** Git que muda algo; lança com a saída dele se falhar. */
  private async must(cwd: string, args: string[], options: GitRunOptions = {}): Promise<void> {
    const r = await this.deps.git.text(cwd, args, { write: true, timeoutMs: LOCAL_TIMEOUT_MS, ...options });
    if (r.exitCode === 0) return;
    if (r.cancelled) throw new StepError('Parado. Continue quando quiser.');
    if (r.timedOut) throw new StepError('O Git demorou demais e foi interrompido.');
    const output = maskCredentials(`${r.stdout}\n${r.stderr}`).split(/[\r\n]+/).map((l) => l.trimEnd()).filter(Boolean);
    throw new StepError(output.slice(-OUTPUT_LINES).join('\n') || 'O Git não conseguiu concluir a etapa.');
  }

  private async perform(location: RepoLocation, run: ReleaseRun, step: ReleaseStep, before: ReleaseStep['state'], signal: AbortSignal): Promise<ReleaseStep['state']> {
    switch (step.kind) {
      case 'branch':
        return this.makeBranch(location, run);
      case 'merge':
        return this.join(location, run, step);
      case 'copy':
        return this.copy(run, step, before);
      case 'version':
        return this.writeVersion(run);
      case 'tag':
        return this.makeTag(location, run);
      case 'push':
        return run.pull ? this.sendTag(location, run, signal) : this.push(run, signal);
      case 'send':
        return this.send(location, run, signal);
      case 'pull':
        return this.openPull(location, run, signal);
      case 'wait':
        return this.merged(location, run);
    }
  }

  private async worktrees(location: RepoLocation): Promise<ReturnType<typeof parseWorktrees>> {
    return parseWorktrees(await this.reader.text(location.toplevel, ['worktree', 'list', '--porcelain']), (p) => fromGitPath(location, p));
  }

  private async worktree(location: RepoLocation, run: ReleaseRun): Promise<boolean> {
    return (await this.worktrees(location)).some((w) => samePath(w.path, run.path) && w.branch === run.branch);
  }

  private async makeBranch(location: RepoLocation, run: ReleaseRun): Promise<'done'> {
    if (await this.worktree(location, run)) return 'done';
    const root = location.toplevel;
    const path = toGitPath(location, run.path)!;
    if (!ownBranch(run)) {
      await this.must(root, releaseArgs.open(run.branch, path));
      return 'done';
    }
    const ref = `refs/heads/${run.branch}`;
    if (await this.reader.commitOf(root, ref)) throw new StepError(`A branch ${run.branch} já existe, e não foi criada por esta release.`);
    try {
      await this.must(root, releaseArgs.branch(run.branch, path, run.base));
    } catch (err) {
      // O Git cria a branch antes da pasta: se a pasta falhou, ela sobra. Só sai se ainda estiver onde nasceu.
      if (!(await this.worktree(location, run))) await this.deps.git.run(root, ['update-ref', '-d', ref, run.base], { write: true });
      throw err;
    }
    return 'done';
  }

  private async folder(run: ReleaseRun): Promise<RepoLocation> {
    const { location } = await this.locate(run.path).catch(() => {
      throw new StepError(`A pasta da release (${run.path}) não existe mais. Cancele esta release e monte de novo.`);
    });
    const branch = await this.deps.git.text(location.toplevel, ['symbolic-ref', '--quiet', '--short', 'HEAD']);
    if (branch.stdout.trim() !== run.branch) throw new StepError(`A pasta ${run.path} não está mais na branch ${run.branch}. Volte para ela e continue.`);
    return location;
  }

  /** Junta a branch trazida na atual. Um merge cancelado no painel Git é feito de novo; um concluído lá vale. */
  private async join(location: RepoLocation, run: ReleaseRun, step: ReleaseStep): Promise<ReleaseStep['state']> {
    const cwd = run.path;
    const hash = step.hash!;
    const { gitDir } = run.apart ? await this.folder(run) : location;
    if ((await this.currentBranch(cwd)) !== run.branch) throw new StepError(`${run.branch} não está mais selecionada em ${cwd}. Volte para ela e continue.`);
    const conflicts = async (): Promise<boolean> => (await this.reader.status(cwd)).files.some((f) => f.group === 'conflict');
    const merging = async (): Promise<boolean> => (await this.reader.commitOf(cwd, 'MERGE_HEAD')) === hash;
    const head = (await this.reader.commitOf(cwd, 'HEAD'))!;
    if (head !== run.base) {
      if (!(await this.joined(run, hash, head))) throw new StepError(`${run.branch} mudou depois da conferência. Cancele esta release e monte de novo.`);
    } else if (await merging()) {
      if (await conflicts()) return 'conflict';
      await this.must(cwd, ['commit', '--no-edit', '--cleanup=strip']);
    } else {
      if (new RepoState(gitDir).ongoing()) throw new StepError('Há outra operação do Git em andamento. Termine-a e continue.');
      try {
        await this.must(cwd, releaseArgs.merge(run.source!, run.branch, hash));
      } catch (err) {
        if ((await merging()) && (await conflicts())) return 'conflict';
        throw err;
      }
    }
    run.commit = await this.reader.commitOf(cwd, 'HEAD');
    return 'done';
  }

  private async copy(run: ReleaseRun, step: ReleaseStep, before: ReleaseStep['state']): Promise<ReleaseStep['state']> {
    const { gitDir } = await this.folder(run);
    const cwd = run.path;
    const hash = step.hash!;
    const copied = async (): Promise<boolean> => copiedFrom(await this.reader.text(cwd, ['log', '--no-show-signature', '--format=%B', `${run.base}..HEAD`])).includes(hash);
    const state = new RepoState(gitDir);
    const picking = async (): Promise<boolean> => (await this.reader.commitOf(cwd, 'CHERRY_PICK_HEAD')) === hash;
    if (await copied()) {
      if (before === 'conflict') run.adjusted.push(step.label);
      return 'done';
    }
    if (state.ongoing()) {
      if (!(await picking())) throw new StepError('Há outra operação do Git em andamento na pasta da release. Termine-a e continue.');
      if ((await this.reader.status(cwd)).files.some((f) => f.group === 'conflict')) return 'conflict';
      // Tudo resolvido. Se a solução não mudou nada, o Git se recusaria a continuar sem dizer que pode ficar vazio.
      const empty = await this.reader.ok(cwd, ['diff', '--cached', '--quiet']);
      await this.must(cwd, empty ? ['commit', '--allow-empty', '--no-edit'] : ['cherry-pick', '--continue']);
      run.adjusted.push(step.label);
      return 'done';
    }
    // Pulado ou cancelado no painel Git enquanto estava em conflito.
    if (before === 'conflict') return 'skipped';
    const merge = (await this.reader.text(cwd, ['rev-list', '--parents', '-n', '1', hash])).trim().split(' ').length > 2;
    try {
      await this.must(cwd, releaseArgs.copy(hash, merge));
    } catch (err) {
      if ((await picking()) && (await this.reader.status(cwd)).files.some((f) => f.group === 'conflict')) return 'conflict';
      throw err;
    }
    return 'done';
  }

  private async writeVersion(run: ReleaseRun): Promise<'done'> {
    await this.folder(run);
    const cwd = run.path;
    const head = await this.reader.commitOf(cwd, 'HEAD');
    if (!run.partial && head !== run.commit) throw new StepError(`${run.branch} mudou depois da conferência. Cancele esta release e monte de novo.`);
    const undo = await writeVersion(cwd, run.files, run.version);
    const changed = (await this.reader.status(cwd)).files.map((f) => f.path).filter((p) => run.files.includes(p));
    if (changed.length > 0) {
      try {
        await this.must(cwd, releaseArgs.version(run.version, changed));
      } catch (err) {
        await undo();
        throw err;
      }
    }
    if (!run.partial) run.commit = await this.reader.commitOf(cwd, 'HEAD');
    return 'done';
  }

  /** Leva a branch da release, com o que tiver sido corrigido nela. */
  private async send(location: RepoLocation, run: ReleaseRun, signal: AbortSignal): Promise<'done'> {
    const root = location.toplevel;
    const commit = await this.reader.commitOf(root, `refs/heads/${run.branch}`);
    if (!commit) throw new StepError(`A branch ${run.branch} não existe mais. Cancele esta release e monte de novo.`);
    await this.must(root, releaseArgs.send(run.remote!, run.branch), { timeoutMs: NETWORK_TIMEOUT_MS, signal });
    run.commit = commit;
    return 'done';
  }

  private async openPull(location: RepoLocation, run: ReleaseRun, signal: AbortSignal): Promise<'done'> {
    const pull = run.pull!;
    const { id, url } = await this.deps.pulls.open(location.toplevel, { remote: run.remote!, sourceRemote: run.remote!, source: run.branch, target: pull.base, title: pull.title, body: pull.body, draft: false }, signal);
    run.pull = { ...pull, id, url };
    return 'done';
  }

  /** O commit da tag é o que ficou na branch de destino: com squash ou rebase, ele não é nenhum dos enviados. */
  private async merged(location: RepoLocation, run: ReleaseRun): Promise<ReleaseStep['state']> {
    const [pull, root, remote] = [run.pull!, location.toplevel, run.remote!];
    const now = await this.deps.pulls.view(root, remote, pull.id!);
    run.pull = { ...pull, checks: now.checks?.length ? checksText(now.checks) : null };
    if (now.state === 'open') return 'waiting';
    if (now.state === 'closed') throw new StepError('O pull request foi fechado sem merge. Reabra-o na página dele e continue, ou cancele a release.');
    const ref = `refs/remotes/${remote}/${pull.base}`;
    await this.must(root, ['fetch', '--no-tags', remote, `+refs/heads/${pull.base}:${ref}`], { timeoutMs: NETWORK_TIMEOUT_MS });
    if (!now.merged || !(await this.reader.ok(root, ['merge-base', '--is-ancestor', now.merged, ref]))) throw new StepError(`O pull request recebeu o merge, mas o commit dele não está em ${remote}/${pull.base}. Confira a branch de destino e continue.`);
    run.commit = now.merged;
    return 'done';
  }

  private async sendTag(location: RepoLocation, run: ReleaseRun, signal: AbortSignal): Promise<'done'> {
    await this.must(location.toplevel, releaseArgs.sendTag(run.remote!, run.tag), { timeoutMs: NETWORK_TIMEOUT_MS, signal });
    return 'done';
  }

  private async makeTag(location: RepoLocation, run: ReleaseRun): Promise<'done'> {
    // Com pull request, a pasta da release já pode ter sido removida.
    const cwd = run.pull ? location.toplevel : run.path;
    if (run.partial && !run.commit) {
      await this.folder(run);
      run.commit = await this.reader.commitOf(run.path, 'HEAD');
    }
    const commit = run.commit!;
    const existing = await this.reader.commitOf(cwd, `refs/tags/${run.tag}`);
    if (existing === commit) return 'done';
    if (existing) throw new StepError(`A tag ${run.tag} já existe em outro commit (${existing.slice(0, 8)}) e não será trocada.`);
    await this.must(cwd, releaseArgs.tag(run.tag, commit), { input: `${run.tag}\n${run.notes ? `\n${run.notes}\n` : ''}` });
    return 'done';
  }

  private async push(run: ReleaseRun, signal: AbortSignal): Promise<'done'> {
    const cwd = run.path;
    const remote = run.remote!;
    const upstream = await this.deps.git.text(cwd, ['rev-parse', '--abbrev-ref', '--symbolic-full-name', `${run.branch}@{upstream}`]);
    const branch = this.remoteBranch(upstream.exitCode === 0 ? upstream.stdout.trim() : null, remote, run.branch, run.partial);
    const there = await this.reader.commitOf(cwd, `refs/remotes/${remote}/${branch}`);
    const local = await this.reader.commitOf(cwd, `refs/heads/${run.branch}`);
    const contains = (outer: string, inner: string): Promise<boolean> => this.reader.ok(cwd, ['merge-base', '--is-ancestor', inner, outer]);
    let args = releaseArgs.push(remote, run.commit!, branch, run.tag);
    if (there && !(await contains(run.commit!, there))) {
      // O remoto andou. Se já tem a release, falta só a tag; se a branch daqui juntou os dois (pull), vai ela.
      if (await contains(there, run.commit!)) args = ['push', remote, `refs/tags/${run.tag}`];
      else if (local && (await contains(local, there)) && (await contains(local, run.commit!))) args = releaseArgs.push(remote, local, branch, run.tag);
    }
    const send = (list: string[]): Promise<void> => this.must(cwd, list, { timeoutMs: NETWORK_TIMEOUT_MS, signal });
    try {
      try {
        await send(args);
      } catch (err) {
        if (!/does not support --atomic/.test(String(err))) throw err;
        // Servidor sem envio conjunto: a branch vai primeiro, e a tag só se ela for aceita.
        const refs = args.filter((a) => a.includes('refs/'));
        for (const ref of refs) await send(['push', remote, ref]);
      }
    } catch (err) {
      const text = err instanceof Error ? err.message : String(err);
      throw new StepError(pushAdvice(text, branch) + text);
    }
    return 'done';
  }

  // ---------- fim ----------

  /** Desfaz o que esta release criou aqui. `seen` e `merge`: o estado que a pergunta mostrou. */
  async cancel(cwd: string, seen: { head: string; dirty: number } | null, merge: ReleaseMerge | null): Promise<ReleaseResult> {
    const { key, location, entry } = await this.open(cwd);
    const run = entry?.run;
    if (!run) return { ok: true };
    if (this.running.has(key)) return { ok: false, changed: false, message: 'Pare a release antes de cancelar.' };
    const done = (kind: ReleaseStep['kind']): boolean => run.steps.some((s) => s.kind === kind && s.state === 'done');
    if (done('push')) return { ok: false, changed: false, message: 'A release já foi enviada ao remoto e não pode ser cancelada daqui.' };
    const root = location.toplevel;
    try {
      const folder = hasFolder(run) && done('branch');
      if (folder) {
        const now = (await this.describe(key, run)).folder;
        if (now?.head !== seen?.head || now?.dirty !== seen?.dirty) return { ok: false, changed: true, message: 'A pasta da release mudou depois da pergunta. Nada foi apagado.' };
      }
      if (merge) {
        const same = await this.deps.exclusive(location.key, () => this.unjoin(run, merge));
        if (!same) return { ok: false, changed: true, message: `${run.branch} mudou depois da pergunta. Nada foi desfeito.` };
      }
      // Depois do merge, que é desfeito dentro dela. Só a pasta que o Git conhece como sendo desta release.
      if (folder && (await this.worktree(location, run))) await this.must(root, ['worktree', 'remove', '--force', toGitPath(location, run.path)!]);
      if (done('tag') && run.commit && (await this.reader.commitOf(root, `refs/tags/${run.tag}`)) === run.commit) await this.must(root, ['tag', '-d', run.tag]);
      if (ownBranch(run) && done('branch') && (await this.reader.commitOf(root, `refs/heads/${run.branch}`))) await this.must(root, ['branch', '-D', run.branch]);
      await this.deps.store.set(key, { ...entry, run: null });
      this.failures.delete(key);
      return { ok: true };
    } catch (err) {
      return { ok: false, changed: false, message: err instanceof Error ? err.message : String(err) };
    }
  }

  /** Volta a branch para antes do merge, sem tocar em alterações locais; false se não é mais o que a pessoa viu. */
  private async unjoin(run: ReleaseRun, seen: ReleaseMerge): Promise<boolean> {
    const now = await this.mergeState(run);
    if (now?.head !== seen.head || now.undo !== seen.undo) return false;
    if (now.undo === 'abort') await this.must(run.path, ['merge', '--abort']);
    if (now.undo === 'reset') await this.must(run.path, ['reset', '--keep', run.base]);
    return true;
  }

  /** Encerra uma release concluída; a pasta só sai se não tiver nada por salvar. */
  async finish(cwd: string, removeFolder: boolean): Promise<ReleaseResult> {
    const { key, location, entry } = await this.open(cwd);
    if (!entry?.run) return { ok: true };
    if (!entry.run.steps.every(isDone)) return { ok: false, changed: true, message: 'A release ainda não terminou.' };
    try {
      if (removeFolder && hasFolder(entry.run) && (await this.worktree(location, entry.run))) await this.must(location.toplevel, ['worktree', 'remove', toGitPath(location, entry.run.path)!]);
      await this.deps.store.set(key, null);
      return { ok: true };
    } catch (err) {
      return { ok: false, changed: false, message: err instanceof Error ? err.message : String(err) };
    }
  }

  /** A release pronta e enviada deste repositório; só a tag dela pode ser publicada. */
  private async sent(cwd: string): Promise<{ root: string; run: ReleaseRun; remote: string } | null> {
    const { location, entry } = await this.open(cwd);
    const run = entry?.run;
    return run?.remote && run.steps.every(isDone) && run.steps.some((s) => s.kind === 'push' && s.state === 'done') ? { root: location.toplevel, run, remote: run.remote } : null;
  }

  async page(cwd: string): Promise<ReleasePageResult> {
    const sent = await this.sent(cwd);
    return sent ? this.deps.pulls.releasePage(sent.root, sent.remote, sent.run.tag) : NOT_SENT;
  }

  /** Cria a página da versão no GitHub, com as notas da release. */
  async publish(cwd: string, options: { title: string; draft: boolean; prerelease: boolean }): Promise<ReleasePageResult> {
    const sent = await this.sent(cwd);
    return sent ? this.deps.pulls.publishRelease(sent.root, sent.remote, { ...options, tag: sent.run.tag, body: sent.run.notes }) : NOT_SENT;
  }

  /** Salva as notas onde a pessoa escolher; false se ela desistiu. */
  async saveNotes(cwd: string, version: string, text: string): Promise<boolean> {
    const path = await this.deps.dialogs.saveFile({ title: 'Salvar notas da versão', defaultPath: join(cwd, `notas-${version}.md`), filters: [{ name: 'Markdown', extensions: ['md'] }] });
    if (path) await writeFile(path, `${text}\n`, 'utf8');
    return path !== null;
  }
}
