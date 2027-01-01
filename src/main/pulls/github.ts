import { GITHUB_FIELDS, githubPull } from '@shared/pulls/parse';
import { link, obj } from '@shared/pulls/json';
import { parseJobs, parseLog, parseRuns, RUN_FIELDS } from '@shared/pulls/runs';
import type { HostRepo } from '@shared/pulls/types';
import { HostError, lastLines, parseJson, type HostTool, type PullHost } from './host';

type Repo = Extract<HostRepo, { host: 'github' }>;
const ENV = { GH_PROMPT_DISABLED: '1', GH_NO_UPDATE_NOTIFIER: '1', NO_COLOR: '1', CLICOLOR_FORCE: '0', GH_PAGER: '' };
/** O `gh` sai com ele quando falta entrar na conta. */
const NEEDS_LOGIN = 4;
const LIMIT = '100';
const RUNS = '30';

/** Pull requests e execuções do GitHub pelo `gh`. */
export function githubHost(tool: HostTool): PullHost<Repo> {
  // O repositório é sempre informado: o `gh` não precisa adivinhar pela pasta.
  const run = async (repo: Repo, args: string[], options: { input?: string; signal?: AbortSignal } = {}): Promise<string> => {
    const r = await tool([...args, '--repo', `${repo.server}/${repo.owner}/${repo.name}`], { env: ENV, ...options });
    if (!r.found) throw new HostError('noTool', 'Para falar com o GitHub, instale o GitHub CLI (gh) e recarregue o ambiente.', 'winget install --id GitHub.cli');
    if (r.exitCode === 0 || r.truncated) return r.stdout;
    if (r.exitCode === NEEDS_LOGIN || /gh auth login|HTTP 401|Bad credentials/i.test(r.stderr)) throw new HostError('noLogin', 'O GitHub CLI não está conectado a uma conta.', `gh auth login${repo.server === 'github.com' ? '' : ` --hostname ${repo.server}`}`);
    throw new HostError('error', r.timedOut ? 'O GitHub demorou demais para responder.' : lastLines(r.stderr) || 'O GitHub CLI falhou sem explicar o motivo.');
  };
  return {
    async list(repo, only) {
      const found = parseJson(await run(repo, ['pr', 'list', '--state', 'open', '--limit', LIMIT, '--json', GITHUB_FIELDS, ...(only ? ['--head', only.source, '--base', only.target] : [])]));
      return Array.isArray(found) ? found.map(githubPull) : [];
    },
    async view(repo, id) {
      return githubPull(parseJson(await run(repo, ['pr', 'view', String(id), '--json', GITHUB_FIELDS])));
    },
    async checks(repo, id) {
      return (await this.view(repo, id)).checks ?? [];
    },
    async create(repo, { source, target, title, body, draft }, signal) {
      const output = await run(repo, ['pr', 'create', '--head', source, '--base', target, '--title', title, '--body-file', '-', ...(draft ? ['--draft'] : [])], { input: body, ...(signal ? { signal } : {}) });
      const found = /https?:\/\/\S+\/pull\/(\d+)/.exec(output);
      if (!found) throw new HostError('error', 'O pull request foi pedido, mas o GitHub não disse qual é. Confira na página do repositório.');
      return { id: Number(found[1]), url: found[0] };
    },
    releases: {
      async find(repo, tag) {
        try {
          const found = obj(parseJson(await run(repo, ['release', 'view', tag, '--json', 'url,isDraft'])));
          return { url: link(found.url) ?? '', draft: found.isDraft === true };
        } catch (err) {
          if (err instanceof HostError && /release not found/i.test(err.message)) return null;
          throw err;
        }
      },
      async create(repo, { tag, title, body, draft, prerelease }) {
        // `--verify-tag`: sem ele, o GitHub criaria a tag que faltasse em outro commit.
        const output = await run(repo, ['release', 'create', tag, '--verify-tag', '--title', title, '--notes-file', '-', ...(draft ? ['--draft'] : []), ...(prerelease ? ['--prerelease'] : [])], { input: body });
        const url = /https?:\/\/\S+\/releases\/\S+/.exec(output)?.[0];
        if (!url) throw new HostError('error', 'A release foi pedida, mas o GitHub não disse o endereço. Confira na página do repositório.');
        return { url };
      },
    },
    runs: {
      async list(repo, branch) {
        return parseRuns(parseJson(await run(repo, ['run', 'list', '--limit', RUNS, '--json', RUN_FIELDS, ...(branch ? ['--branch', branch] : [])])));
      },
      async jobs(repo, id) {
        return parseJobs(parseJson(await run(repo, ['run', 'view', String(id), '--json', 'jobs'])));
      },
      async log(repo, job) {
        try {
          return parseLog(await run(repo, ['run', 'view', '--job', String(job), '--log-failed']));
        } catch (err) {
          if (err instanceof HostError && /log not found|HTTP 410|HTTP 404/i.test(err.message)) throw new HostError('error', 'O GitHub não tem o log desta parte: ela pode ter sido interrompida, ou o log é antigo e já foi apagado.');
          throw err;
        }
      },
      async rerun(repo, id, failed) {
        await run(repo, ['run', 'rerun', String(id), ...(failed ? ['--failed'] : [])]);
      },
    },
  };
}
