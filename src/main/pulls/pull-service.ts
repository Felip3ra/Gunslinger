import { homedir } from 'node:os';
import { titleProblem } from '@shared/pulls/draft';
import { parseRemote, repoLabel } from '@shared/pulls/remote';
import type { HostRepo, Pull, PullChecksResult, PullCreated, PullRequest, PullsView } from '@shared/pulls/types';
import type { RunJobsResult, RunLogResult, RunRerunResult, RunsView } from '@shared/pulls/runs';
import type { ReleasePageResult } from '@shared/release/types';
import type { Env } from '../env/env-utils';
import type { GitRunner } from '../git/git-runner';
import type { PlatformAdapter } from '../platform';
import { runTool } from '../tools/run-tool';
import { azureHost } from './azure';
import { githubHost } from './github';
import { HostError, type HostTool, type PullHost, type NewRelease, type ReleaseHost, type RunHost } from './host';

const TIMEOUT_MS = 60_000;
const UNKNOWN = 'O app reconhece remotos do GitHub e do Azure DevOps.';

/** Pull requests do repositório de uma pasta. Nunca aprova, completa nem fecha: isso é na página do serviço. */
export class PullService {
  private readonly hosts: { github: PullHost<Extract<HostRepo, { host: 'github' }>>; azure: PullHost<Extract<HostRepo, { host: 'azure' }>> };

  constructor(
    private readonly git: GitRunner,
    platform: PlatformAdapter,
    env: () => Env,
  ) {
    const tool =
      (name: string): HostTool =>
      (args, { env: extraEnv, ...options }) =>
        // Fora do repositório: ele é sempre informado por extenso, e uma pasta do WSL não serve de pasta atual.
        runTool(platform, name, args, { cwd: homedir(), env: env(), extraEnv, timeoutMs: TIMEOUT_MS, ...options });
    this.hosts = { github: githubHost(tool('gh')), azure: azureHost(tool('az')) };
  }

  private hostOf(repo: HostRepo): PullHost {
    return this.hosts[repo.host] as PullHost;
  }

  private async remotes(root: string): Promise<Map<string, HostRepo | null>> {
    const names = (await this.git.text(root, ['remote'])).stdout.split(/\r?\n/).filter(Boolean);
    // `get-url` aplica os atalhos (`insteadOf`) da configuração do usuário.
    const urls = await Promise.all(names.map((name) => this.git.text(root, ['remote', 'get-url', name])));
    return new Map(names.map((name, i) => [name, parseRemote(urls[i]!.stdout.trim())]));
  }

  private async repo(root: string, remote: string): Promise<HostRepo> {
    const found = (await this.remotes(root)).get(remote);
    if (found === undefined) throw new HostError('noRemote', `O remoto ${remote} não existe mais.`);
    if (!found) throw new HostError('unknownHost', `${remote} não é do GitHub nem do Azure DevOps. ${UNKNOWN}`);
    return found;
  }

  private async answer<T>(work: () => Promise<T>): Promise<T | ReturnType<HostError['toFailure']>> {
    try {
      return await work();
    } catch (err) {
      return (err instanceof HostError ? err : new HostError('error', err instanceof Error ? err.message : String(err))).toFailure();
    }
  }

  /** `remote` null: `upstream`, de quem trabalha num fork, `origin` ou o primeiro reconhecido. */
  list(root: string, remote: string | null): Promise<PullsView> {
    return this.answer(async () => {
      const { repo, chosen, known } = await this.choose(root, remote);
      const [pulls, base] = await Promise.all([this.hostOf(repo).list(repo), this.base(root, chosen)]);
      return { ok: true as const, host: repo.host, label: repoLabel(repo), remote: chosen, remotes: known, base, pulls };
    });
  }

  private async choose(root: string, remote: string | null): Promise<{ repo: HostRepo; chosen: string; known: string[] }> {
    const all = await this.remotes(root);
    if (all.size === 0) throw new HostError('noRemote', 'Este repositório ainda não tem um remoto.');
    const known = [...all].flatMap(([name, repo]) => (repo ? [name] : []));
    const chosen = remote && all.has(remote) ? remote : ['upstream', 'origin'].find((n) => known.includes(n)) ?? known[0];
    if (!chosen) throw new HostError('unknownHost', `O remoto deste repositório não é do GitHub nem do Azure DevOps. ${UNKNOWN}`);
    return { repo: await this.repo(root, chosen), chosen, known };
  }

  private async base(root: string, remote: string): Promise<string | null> {
    const prefix = `refs/remotes/${remote}/`;
    const head = (await this.git.text(root, ['symbolic-ref', '--quiet', `${prefix}HEAD`])).stdout.trim();
    if (head.startsWith(prefix)) return head.slice(prefix.length);
    const refs = (await this.git.text(root, ['for-each-ref', '--format=%(refname)', `${prefix}main`, `${prefix}master`, `${prefix}develop`])).stdout.split(/\r?\n/);
    return ['main', 'master', 'develop'].find((name) => refs.includes(prefix + name)) ?? null;
  }

  checks(root: string, remote: string, id: number): Promise<PullChecksResult> {
    return this.answer(async () => {
      const repo = await this.repo(root, remote);
      return { ok: true as const, checks: await this.hostOf(repo).checks(repo, id) };
    });
  }

  create(root: string, request: PullRequest): Promise<PullCreated> {
    return this.answer(async () => ({ ok: true as const, ...(await this.open(root, request)) }));
  }

  /** Abre o pull request ou devolve o que já existe da mesma origem para o mesmo destino. Lança `HostError`. */
  async open(root: string, { remote, sourceRemote, source, target, title, body, draft }: PullRequest, signal?: AbortSignal): Promise<{ id: number; url: string }> {
    const problem = titleProblem(title) ?? (remote === sourceRemote && source === target ? 'A origem e o destino são a mesma branch.' : null);
    if (problem) throw new HostError('error', problem);
    const repo = await this.repo(root, remote);
    let from = source;
    if (sourceRemote !== remote) {
      const other = await this.repo(root, sourceRemote);
      if (repo.host !== 'github' || other.host !== 'github') throw new HostError('error', 'Entre dois repositórios, o app só abre pull requests no GitHub. Envie a branch para o mesmo remoto do destino.');
      if (other.owner !== repo.owner) from = `${other.owner}:${source}`;
    } else {
      const [existing] = (await this.hostOf(repo).list(repo, { source, target })).filter((p) => !p.fork);
      if (existing) return { id: existing.id, url: existing.url };
    }
    return this.hostOf(repo).create(repo, { source: from, target, title: title.trim(), body, draft }, signal);
  }

  /** Lança `HostError` se não der para falar com o serviço. */
  async view(root: string, remote: string, id: number): Promise<Pull> {
    const repo = await this.repo(root, remote);
    const pull = await this.hostOf(repo).view(repo, id);
    return pull.checks || pull.state !== 'open' ? pull : { ...pull, checks: await this.hostOf(repo).checks(repo, id).catch(() => null) };
  }

  private runsOf(repo: HostRepo): RunHost {
    const { runs } = this.hostOf(repo);
    if (!runs) throw new HostError('unknownHost', 'Por enquanto, o painel só acompanha os testes do GitHub. No Azure DevOps, eles aparecem em cada pull request.');
    return runs;
  }

  runs(root: string, remote: string | null, branch: string | null): Promise<RunsView> {
    return this.answer(async () => {
      const { repo, chosen, known } = await this.choose(root, remote);
      return { ok: true as const, label: repoLabel(repo), remote: chosen, remotes: known, runs: await this.runsOf(repo).list(repo, branch) };
    });
  }

  jobs(root: string, remote: string, id: number): Promise<RunJobsResult> {
    return this.answer(async () => {
      const repo = await this.repo(root, remote);
      return { ok: true as const, jobs: await this.runsOf(repo).jobs(repo, id) };
    });
  }

  log(root: string, remote: string, job: number): Promise<RunLogResult> {
    return this.answer(async () => {
      const repo = await this.repo(root, remote);
      return { ok: true as const, steps: await this.runsOf(repo).log(repo, job) };
    });
  }

  rerun(root: string, remote: string, id: number, failed: boolean): Promise<RunRerunResult> {
    return this.answer(async () => {
      const repo = await this.repo(root, remote);
      await this.runsOf(repo).rerun(repo, id, failed);
      return { ok: true as const };
    });
  }

  private releasesOf(repo: HostRepo): ReleaseHost {
    const { releases } = this.hostOf(repo);
    if (!releases) throw new HostError('unknownHost', 'Só o GitHub tem uma página para as versões.');
    return releases;
  }

  /** Página da versão desta tag no serviço. */
  releasePage(root: string, remote: string, tag: string): Promise<ReleasePageResult> {
    return this.answer(async () => {
      const repo = await this.repo(root, remote);
      return { ok: true as const, page: await this.releasesOf(repo).find(repo, tag) };
    });
  }

  publishRelease(root: string, remote: string, release: NewRelease): Promise<ReleasePageResult> {
    return this.answer(async () => {
      const problem = titleProblem(release.title);
      if (problem) throw new HostError('error', problem);
      const repo = await this.repo(root, remote);
      const { url } = await this.releasesOf(repo).create(repo, release);
      return { ok: true as const, page: { url, draft: release.draft } };
    });
  }

  /** Por que não daria para abrir um pull request neste remoto agora, ou null. */
  async unavailable(root: string, remote: string): Promise<string | null> {
    try {
      const repo = await this.repo(root, remote);
      await this.hostOf(repo).list(repo, { source: 'gunslinger-verificacao', target: 'gunslinger-verificacao' });
      return null;
    } catch (err) {
      return err instanceof HostError ? err.fullText : String(err);
    }
  }
}
