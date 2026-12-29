import type { GitCommit } from './types';

/**
 * O que `HEAD~1`, `HEAD~2`… apontam, nesta ordem: sempre pelo primeiro pai, que num merge é a
 * branch que o recebeu. Para onde os commits carregados acabam.
 */
export function firstParents(commits: readonly GitCommit[], head: string | null): GitCommit[] {
  const byHash = new Map(commits.map((c) => [c.hash, c]));
  const found: GitCommit[] = [];
  let next = head ? byHash.get(head)?.parents[0] : undefined;
  while (next) {
    const commit = byHash.get(next);
    if (!commit) break;
    found.push(commit);
    next = commit.parents[0];
  }
  return found;
}
