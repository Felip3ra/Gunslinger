import type { CheckState, HostRepo, Pull, PullCheck } from './types';

/** Leitura do JSON do `gh` e do `az`: campos ausentes ou novos não derrubam a lista. */
type Json = Record<string, unknown>;
const obj = (value: unknown): Json => (value && typeof value === 'object' && !Array.isArray(value) ? (value as Json) : {});
const list = (value: unknown): Json[] => (Array.isArray(value) ? value.map(obj) : []);
const text = (value: unknown): string => (typeof value === 'string' ? value : '');
/** Só endereços da web: eles viram links. */
const link = (value: unknown): string | null => (/^https?:\/\//.test(text(value)) ? text(value) : null);
const date = (value: unknown): number => Date.parse(text(value)) || 0;

function githubCheck(c: Json): PullCheck {
  const conclusion = text(c.conclusion || c.state).toUpperCase();
  const finished = c.__typename === 'StatusContext' || text(c.status).toUpperCase() === 'COMPLETED';
  const state: CheckState = !finished || conclusion === 'PENDING' || conclusion === 'EXPECTED' ? 'running' : conclusion === 'SUCCESS' ? 'pass' : conclusion === 'SKIPPED' || conclusion === 'NEUTRAL' ? 'skipped' : 'fail';
  const name = text(c.name) || text(c.context) || 'sem nome';
  return { name: c.workflowName ? `${text(c.workflowName)} / ${name}` : name, state, url: link(c.detailsUrl) ?? link(c.targetUrl) };
}

/** Campos pedidos ao `gh pr list` e ao `gh pr view`. */
export const GITHUB_FIELDS = 'number,title,url,author,headRefName,baseRefName,isCrossRepository,isDraft,createdAt,state,reviewDecision,statusCheckRollup,mergeCommit';

export function githubPull(value: unknown): Pull {
  const p = obj(value);
  const state = text(p.state).toUpperCase();
  const review = text(p.reviewDecision).toUpperCase();
  return {
    id: Number(p.number),
    title: text(p.title),
    url: link(p.url) ?? '',
    author: text(obj(p.author).login),
    source: text(p.headRefName),
    target: text(p.baseRefName),
    fork: p.isCrossRepository === true,
    draft: p.isDraft === true,
    created: date(p.createdAt),
    state: state === 'MERGED' ? 'merged' : state === 'CLOSED' ? 'closed' : 'open',
    review: review === 'APPROVED' ? 'approved' : review === 'CHANGES_REQUESTED' ? 'changes' : review === 'REVIEW_REQUIRED' ? 'waiting' : null,
    checks: list(p.statusCheckRollup).map(githubCheck),
    merged: text(obj(p.mergeCommit).oid) || null,
  };
}

const branch = (ref: unknown): string => text(ref).replace(/^refs\/heads\//, '');

export const azurePullUrl = (repo: Extract<HostRepo, { host: 'azure' }>, id: number): string => `${repo.org}/${encodeURIComponent(repo.project)}/_git/${encodeURIComponent(repo.name)}/pullrequest/${id}`;

export function azurePull(value: unknown, repo: Extract<HostRepo, { host: 'azure' }>): Pull {
  const p = obj(value);
  const id = Number(p.pullRequestId);
  const votes = list(p.reviewers).map((r) => Number(r.vote) || 0);
  const status = text(p.status);
  return {
    id,
    title: text(p.title),
    url: azurePullUrl(repo, id),
    author: text(obj(p.createdBy).displayName),
    source: branch(p.sourceRefName),
    target: branch(p.targetRefName),
    fork: !!p.forkSource,
    draft: p.isDraft === true,
    created: date(p.creationDate),
    state: status === 'completed' ? 'merged' : status === 'abandoned' ? 'closed' : 'open',
    // -10 recusa, -5 pede mudanças, 5 e 10 aprovam.
    review: votes.some((v) => v < 0) ? 'changes' : votes.some((v) => v > 0) ? 'approved' : votes.length > 0 ? 'waiting' : null,
    checks: null,
    // Num pull request aberto, é só o merge de teste do servidor.
    merged: status === 'completed' ? text(obj(p.lastMergeCommit).commitId) || null : null,
  };
}

/** Políticas da branch: o build e as outras exigências para o merge. */
export function azureChecks(value: unknown, repo: Extract<HostRepo, { host: 'azure' }>): PullCheck[] {
  const states: Record<string, CheckState> = { approved: 'pass', rejected: 'fail', broken: 'fail', queued: 'running', running: 'running', notApplicable: 'skipped' };
  return list(value).flatMap((p) => {
    const configuration = obj(p.configuration);
    if (configuration.isEnabled === false || configuration.isDeleted === true) return [];
    const kind = text(obj(configuration.type).displayName);
    const name = text(obj(configuration.settings).displayName);
    const build = Number(obj(p.context).buildId);
    return [{ name: name && name !== kind ? `${kind}: ${name}` : kind || 'política', state: states[text(p.status)] ?? 'running', url: build ? `${repo.org}/${encodeURIComponent(repo.project)}/_build/results?buildId=${build}` : null }];
  });
}
