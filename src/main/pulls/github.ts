import { GITHUB_FIELDS, githubPull } from '@shared/pulls/parse';
import type { HostRepo } from '@shared/pulls/types';
import { HostError, lastLines, parseJson, type HostTool, type PullHost } from './host';

type Repo = Extract<HostRepo, { host: 'github' }>;
const ENV = { GH_PROMPT_DISABLED: '1', GH_NO_UPDATE_NOTIFIER: '1', NO_COLOR: '1', CLICOLOR_FORCE: '0', GH_PAGER: '' };
/** O `gh` sai com ele quando falta entrar na conta. */
const NEEDS_LOGIN = 4;
const LIMIT = '100';

/** Pull requests do GitHub pelo `gh`. */
export function githubHost(tool: HostTool): PullHost<Repo> {
  // O repositório é sempre informado: o `gh` não precisa adivinhar pela pasta.
  const run = async (repo: Repo, args: string[], options: { input?: string; signal?: AbortSignal } = {}): Promise<string> => {
    const r = await tool(['pr', ...args, '--repo', `${repo.server}/${repo.owner}/${repo.name}`], { env: ENV, ...options });
    if (!r.found) throw new HostError('noTool', 'Para falar com o GitHub, instale o GitHub CLI (gh) e recarregue o ambiente.', 'winget install --id GitHub.cli');
    if (r.exitCode === 0) return r.stdout;
    if (r.exitCode === NEEDS_LOGIN || /gh auth login|HTTP 401|Bad credentials/i.test(r.stderr)) throw new HostError('noLogin', 'O GitHub CLI não está conectado a uma conta.', `gh auth login${repo.server === 'github.com' ? '' : ` --hostname ${repo.server}`}`);
    throw new HostError('error', r.timedOut ? 'O GitHub demorou demais para responder.' : lastLines(r.stderr) || 'O GitHub CLI falhou sem explicar o motivo.');
  };
  return {
    async list(repo, only) {
      const found = parseJson(await run(repo, ['list', '--state', 'open', '--limit', LIMIT, '--json', GITHUB_FIELDS, ...(only ? ['--head', only.source, '--base', only.target] : [])]));
      return Array.isArray(found) ? found.map(githubPull) : [];
    },
    async view(repo, id) {
      return githubPull(parseJson(await run(repo, ['view', String(id), '--json', GITHUB_FIELDS])));
    },
    async checks(repo, id) {
      return (await this.view(repo, id)).checks ?? [];
    },
    async create(repo, { source, target, title, body, draft }, signal) {
      const output = await run(repo, ['create', '--head', source, '--base', target, '--title', title, '--body-file', '-', ...(draft ? ['--draft'] : [])], { input: body, ...(signal ? { signal } : {}) });
      const found = /https?:\/\/\S+\/pull\/(\d+)/.exec(output);
      if (!found) throw new HostError('error', 'O pull request foi pedido, mas o GitHub não disse qual é. Confira na página do repositório.');
      return { id: Number(found[1]), url: found[0] };
    },
  };
}
