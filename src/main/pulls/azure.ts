import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { azureChecks, azurePull } from '@shared/pulls/parse';
import type { HostRepo } from '@shared/pulls/types';
import { HostError, lastLines, parseJson, type HostTool, type PullHost } from './host';

type Repo = Extract<HostRepo, { host: 'azure' }>;
const ENV = {
  // Sem perguntas: a falta da extensão vira uma mensagem que dá para reconhecer.
  AZURE_EXTENSION_USE_DYNAMIC_INSTALL: 'no',
  AZURE_CORE_NO_COLOR: 'true',
  AZURE_CORE_ONLY_SHOW_ERRORS: 'true',
  // No Windows, o `az` escreveria os acentos na codificação do console.
  PYTHONIOENCODING: 'utf-8',
};

/** Pull requests do Azure DevOps pelo `az`, com a extensão `azure-devops`. */
export function azureHost(tool: HostTool): PullHost<Repo> {
  const run = async (args: string[], signal?: AbortSignal): Promise<unknown> => {
    const r = await tool(['repos', 'pr', ...args, '--detect', 'false', '--output', 'json'], { env: ENV, ...(signal ? { signal } : {}) });
    if (!r.found) throw new HostError('noTool', 'Para falar com o Azure DevOps, instale o Azure CLI (az) e recarregue o ambiente.', 'winget install --id Microsoft.AzureCLI');
    if (r.exitCode === 0) return parseJson(r.stdout || 'null');
    if (r.timedOut) throw new HostError('error', 'O Azure DevOps demorou demais para responder.');
    if (/extension azure-devops|az extension add|'repos' is misspelled|is not in the 'az' command group/i.test(r.stderr)) throw new HostError('noExtension', 'Falta a extensão do Azure DevOps no Azure CLI.', 'az extension add --name azure-devops');
    if (/az login|az devops login|TF400813|TF401444|AADSTS|401 Unauthorized|credentials/i.test(r.stderr)) throw new HostError('noLogin', 'O Azure CLI não está conectado a uma conta com acesso a esta organização.', 'az login');
    throw new HostError('error', lastLines(r.stderr) || 'O Azure CLI falhou sem explicar o motivo.');
  };
  const where = (repo: Repo): string[] => ['--organization', repo.org, '--project', repo.project, '--repository', repo.name];
  return {
    async list(repo, only) {
      const found = await run(['list', ...where(repo), '--status', 'active', '--top', '100', ...(only ? ['--source-branch', only.source, '--target-branch', only.target] : [])]);
      return Array.isArray(found) ? found.map((p) => azurePull(p, repo)) : [];
    },
    async view(repo, id) {
      return azurePull(await run(['show', '--id', String(id), '--organization', repo.org]), repo);
    },
    async checks(repo, id) {
      return azureChecks(await run(['policy', 'list', '--id', String(id), '--organization', repo.org]), repo);
    },
    async create(repo, { source, target, title, body, draft }, signal) {
      // `@arquivo` é lido pelo próprio `az`: no Windows ele é um .cmd, e quebras de linha e % se perderiam no caminho.
      const dir = await mkdtemp(join(tmpdir(), 'gunslinger-pr-'));
      try {
        await writeFile(join(dir, 'titulo'), title, 'utf8');
        // Com uma quebra antes, uma descrição que começa com hífen não é lida como opção.
        await writeFile(join(dir, 'descricao'), body.startsWith('-') ? `\n${body}` : body, 'utf8');
        const made = azurePull(await run(['create', ...where(repo), '--source-branch', source, '--target-branch', target, '--title', `@${join(dir, 'titulo')}`, ...(body.trim() ? ['--description', `@${join(dir, 'descricao')}`] : []), ...(draft ? ['--draft', 'true'] : [])], signal), repo);
        if (!made.id) throw new HostError('error', 'O pull request foi pedido, mas o Azure DevOps não disse qual é. Confira na página do repositório.');
        return { id: made.id, url: made.url };
      } finally {
        await rm(dir, { recursive: true, force: true }).catch(() => undefined);
      }
    },
  };
}
