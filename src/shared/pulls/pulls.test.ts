import { describe, expect, it } from 'vitest';
import { checksState, checksText, pullDraft, titleProblem } from './draft';
import { azureChecks, azurePull, githubPull } from './parse';
import { parseRemote } from './remote';
import { pullRequestSchema } from './schemas';

const azure = { host: 'azure', org: 'https://dev.azure.com/acme', project: 'Vendas Web', name: 'loja' } as const;

describe('endereço do remoto', () => {
  it('reconhece o GitHub em HTTPS e SSH', () => {
    const repo = { host: 'github', server: 'github.com', owner: 'ana', name: 'loja' };
    for (const url of ['https://github.com/ana/loja.git', 'https://github.com/ana/loja', 'https://ana:segredo@github.com/ana/loja.git', 'git@github.com:ana/loja.git', 'ssh://git@github.com/ana/loja.git', 'ssh://git@ssh.github.com:443/ana/loja.git']) expect(parseRemote(url), url).toEqual(repo);
    expect(parseRemote('https://acme.ghe.com/ana/loja')).toMatchObject({ server: 'acme.ghe.com' });
  });

  it('reconhece as formas do Azure DevOps', () => {
    for (const url of ['https://acme@dev.azure.com/acme/Vendas%20Web/_git/loja', 'https://acme.visualstudio.com/Vendas%20Web/_git/loja', 'https://acme.visualstudio.com/DefaultCollection/Vendas%20Web/_git/loja', 'git@ssh.dev.azure.com:v3/acme/Vendas%20Web/loja', 'acme@vs-ssh.visualstudio.com:v3/acme/Vendas%20Web/loja']) expect(parseRemote(url), url).toEqual(azure);
    expect(parseRemote('https://dev.azure.com/acme/_git/loja')).toMatchObject({ project: 'loja', name: 'loja' });
  });

  it('não adivinha os demais', () => {
    for (const url of ['https://gitlab.com/ana/loja.git', 'https://github.com.exemplo.com/ana/loja', 'https://notvisualstudio.com/a/_git/b', 'C:\\remotos\\loja.git', '/srv/loja.git', '../loja', 'https://github.com/ana', '']) expect(parseRemote(url), url).toBeNull();
  });
});

describe('leitura', () => {
  it('GitHub: estado, revisão e testes', () => {
    const pull = githubPull({
      number: 7, title: 'Frete', url: 'https://github.com/ana/loja/pull/7', author: { login: 'ana' }, headRefName: 'frete', baseRefName: 'main', isDraft: true, state: 'OPEN', reviewDecision: 'REVIEW_REQUIRED', createdAt: '2026-01-02T03:04:05Z', mergeCommit: null,
      statusCheckRollup: [
        { __typename: 'CheckRun', name: 'windows', workflowName: 'CI', status: 'COMPLETED', conclusion: 'SUCCESS', detailsUrl: 'https://github.com/x' },
        { __typename: 'CheckRun', name: 'linux', status: 'IN_PROGRESS', conclusion: '' },
        { __typename: 'CheckRun', name: 'mac', status: 'COMPLETED', conclusion: 'TIMED_OUT', detailsUrl: 'javascript:alert(1)' },
        { __typename: 'CheckRun', name: 'extra', status: 'COMPLETED', conclusion: 'SKIPPED' },
        { __typename: 'StatusContext', context: 'vercel', state: 'PENDING', targetUrl: 'https://vercel.com' },
      ],
    });
    expect(pull).toMatchObject({ id: 7, draft: true, state: 'open', review: 'waiting', merged: null, source: 'frete', target: 'main' });
    expect(pull.checks!.map((c) => [c.name, c.state, c.url])).toEqual([['CI / windows', 'pass', 'https://github.com/x'], ['linux', 'running', null], ['mac', 'fail', null], ['extra', 'skipped', null], ['vercel', 'running', 'https://vercel.com']]);
    expect(checksState(pull.checks!)).toBe('fail');
    expect(checksText(pull.checks!)).toBe('1 com falha, 2 rodando, 1 passou');
    expect(githubPull({ state: 'MERGED', mergeCommit: { oid: 'abc' } })).toMatchObject({ state: 'merged', merged: 'abc' });
  });

  it('Azure DevOps: o commit de teste de um aberto não é o do merge', () => {
    const base = { pullRequestId: 9, title: 'Frete', sourceRefName: 'refs/heads/feat/frete', targetRefName: 'refs/heads/main', createdBy: { displayName: 'Ana' }, creationDate: '2026-01-02T03:04:05.123456+00:00', lastMergeCommit: { commitId: 'abc' } };
    expect(azurePull({ ...base, status: 'active', reviewers: [{ vote: 10 }, { vote: -5 }] }, azure)).toMatchObject({ state: 'open', merged: null, source: 'feat/frete', review: 'changes', checks: null, url: 'https://dev.azure.com/acme/Vendas%20Web/_git/loja/pullrequest/9' });
    expect(azurePull({ ...base, status: 'completed' }, azure)).toMatchObject({ state: 'merged', merged: 'abc', review: null });
    expect(azurePull({ ...base, status: 'abandoned' }, azure)).toMatchObject({ state: 'closed', merged: null });
    expect(azureChecks([{ status: 'rejected', configuration: { type: { displayName: 'Build' }, settings: { displayName: 'CI' } }, context: { buildId: 4 } }, { status: 'approved', configuration: { isEnabled: false } }], azure)).toEqual([{ name: 'Build: CI', state: 'fail', url: 'https://dev.azure.com/acme/Vendas%20Web/_build/results?buildId=4' }]);
  });
});

describe('pull request novo', () => {
  it('começa com o commit único ou com a lista, do mais antigo ao mais novo', () => {
    expect(pullDraft('feat/frete-gratis', ['fix: a'])).toEqual({ title: 'fix: a', body: '' });
    expect(pullDraft('feat/frete-gratis', ['b', 'a'])).toEqual({ title: 'Frete gratis', body: '- a\n- b' });
  });
  it('recusa o que viraria uma opção da ferramenta', () => {
    expect(titleProblem('--web')).not.toBeNull();
    expect(titleProblem('  ')).not.toBeNull();
    expect(titleProblem('Versão 1.5.0')).toBeNull();
    const ok = { remote: 'origin', sourceRemote: 'origin', source: 'a', target: 'main', title: 't', body: '', draft: false };
    expect(pullRequestSchema.safeParse(ok).success).toBe(true);
    for (const bad of [{ source: '--repo' }, { target: 'a b' }, { title: 'a\nb' }, { remote: '-x' }]) expect(pullRequestSchema.safeParse({ ...ok, ...bad }).success).toBe(false);
  });
});
