import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { ToolRunResult } from '../tools/run-tool';
import { azureHost } from './azure';
import { githubHost } from './github';
import type { HostTool } from './host';

const result = (over: Partial<ToolRunResult>): ToolRunResult => ({ found: true, exitCode: 0, stdout: '', stderr: '', timedOut: false, ...over }) as ToolRunResult;
const github = { host: 'github', server: 'github.com', owner: 'ana', name: 'loja' } as const;
const azure = { host: 'azure', org: 'https://dev.azure.com/acme', project: 'Vendas Web', name: 'loja' } as const;
const PULL = { source: 'release/1.5.0', target: 'main', title: 'Versão 1.5.0', body: '- 100% de "frete"\n- ação', draft: false };

/** Guarda as chamadas e devolve sempre a mesma resposta. */
function fake(answer: Partial<ToolRunResult>, look?: (args: string[]) => void): { tool: HostTool; calls: { args: string[]; input?: string }[] } {
  const calls: { args: string[]; input?: string }[] = [];
  return {
    calls,
    tool: async (args, { input }) => {
      calls.push({ args, ...(input === undefined ? {} : { input }) });
      look?.(args);
      return result(answer);
    },
  };
}
const flag = (args: string[], name: string): string | undefined => args[args.indexOf(name) + 1];

describe('GitHub', () => {
  it('abre com o repositório por extenso e a descrição pela entrada', async () => {
    const { tool, calls } = fake({ stdout: 'https://github.com/ana/loja/pull/12\n' });
    expect(await githubHost(tool).create(github, PULL)).toEqual({ id: 12, url: 'https://github.com/ana/loja/pull/12' });
    expect(calls).toEqual([{ args: ['pr', 'create', '--head', 'release/1.5.0', '--base', 'main', '--title', 'Versão 1.5.0', '--body-file', '-', '--repo', 'github.com/ana/loja'], input: PULL.body }]);
    await githubHost(tool).create(github, { ...PULL, draft: true });
    expect(calls[1]!.args).toContain('--draft');
  });

  it('explica a ferramenta que falta, o login e o erro do serviço', async () => {
    const problem = (answer: Partial<ToolRunResult>) => githubHost(fake(answer).tool).list(github).catch((e: unknown) => e);
    expect(await problem({ found: false, exitCode: null })).toMatchObject({ problem: 'noTool', command: expect.stringContaining('GitHub.cli') });
    expect(await problem({ exitCode: 4, stderr: 'To get started with GitHub CLI, please run:  gh auth login' })).toMatchObject({ problem: 'noLogin', command: 'gh auth login' });
    expect(await problem({ exitCode: 1, stderr: '\u001b[31mGraphQL: não achou\u001b[0m' })).toMatchObject({ problem: 'error', message: 'GraphQL: não achou' });
    expect(await problem({ exitCode: null, timedOut: true })).toMatchObject({ problem: 'error', message: expect.stringContaining('demorou') });
    expect(await problem({ stdout: 'não é json' })).toMatchObject({ problem: 'error' });
  });
});

describe('Azure DevOps', () => {
  it('manda título e descrição por arquivos, apagados depois', async () => {
    const texts: string[] = [];
    let folder = '';
    const { tool, calls } = fake({ stdout: '{"pullRequestId": 5}' }, (args) => {
      for (const name of ['--title', '--description']) {
        const file = flag(args, name)!.slice(1);
        folder = file;
        texts.push(readFileSync(file, 'utf8'));
      }
    });
    expect(await azureHost(tool).create(azure, PULL)).toEqual({ id: 5, url: 'https://dev.azure.com/acme/Vendas%20Web/_git/loja/pullrequest/5' });
    expect(texts).toEqual(['Versão 1.5.0', `\n${PULL.body}`]);
    expect(existsSync(folder)).toBe(false);
    const { args } = calls[0]!;
    expect([flag(args, '--organization'), flag(args, '--project'), flag(args, '--repository'), flag(args, '--detect'), flag(args, '--output')]).toEqual([azure.org, 'Vendas Web', 'loja', 'false', 'json']);
    // Nunca completa sozinho.
    expect(args.some((a) => /auto-complete|bypass|squash/.test(a))).toBe(false);
  });

  it('explica a extensão e o login', async () => {
    const problem = (stderr: string) => azureHost(fake({ exitCode: 1, stderr }).tool).list(azure).catch((e: unknown) => e);
    expect(await problem('ERROR: The command requires the extension azure-devops.')).toMatchObject({ problem: 'noExtension', command: 'az extension add --name azure-devops' });
    expect(await problem('ERROR: Before you can run Azure DevOps commands, you need to run the login command (az login if using AAD/MSA identity else az devops login')).toMatchObject({ problem: 'noLogin', command: 'az login' });
    expect(await problem('ERROR: TF401398: não pode')).toMatchObject({ problem: 'error', message: 'ERROR: TF401398: não pode' });
  });
});

describe('execuções e releases do GitHub', () => {
  it('publica só uma tag que já está lá, com as notas pela entrada', async () => {
    const { tool, calls } = fake({ stdout: 'https://github.com/ana/loja/releases/tag/v1.5.0-rc.1\n' });
    const release = { tag: 'v1.5.0-rc.1', title: '1.5', body: '- 100% de "frete"', draft: true, prerelease: true };
    expect(await githubHost(tool).releases!.create(github, release)).toEqual({ url: 'https://github.com/ana/loja/releases/tag/v1.5.0-rc.1' });
    expect(calls[0]).toEqual({ args: ['release', 'create', 'v1.5.0-rc.1', '--verify-tag', '--title', '1.5', '--notes-file', '-', '--draft', '--prerelease', '--repo', 'github.com/ana/loja'], input: release.body });
  });
  it('sem release para a tag, e log que não existe mais', async () => {
    expect(await githubHost(fake({ exitCode: 1, stderr: 'release not found' }).tool).releases!.find(github, 'v1')).toBeNull();
    expect(await githubHost(fake({ stdout: '{"url":"https://github.com/ana/loja/releases/tag/v1","isDraft":true}' }).tool).releases!.find(github, 'v1')).toEqual({ url: 'https://github.com/ana/loja/releases/tag/v1', draft: true });
    expect(await githubHost(fake({ exitCode: 1, stderr: 'log not found: 9' }).tool).runs!.log(github, 9).catch((e: unknown) => e)).toMatchObject({ message: expect.stringContaining('não tem o log') });
  });
  it('roda de novo tudo ou só o que falhou', async () => {
    const { tool, calls } = fake({});
    await githubHost(tool).runs!.rerun(github, 7, true);
    await githubHost(tool).runs!.rerun(github, 7, false);
    expect(calls.map((c) => c.args.slice(0, 4))).toEqual([['run', 'rerun', '7', '--failed'], ['run', 'rerun', '7', '--repo']]);
  });
});
