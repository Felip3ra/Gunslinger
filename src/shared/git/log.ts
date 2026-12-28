import type { GitCommit, GitRef, GitStash } from './types';

/** Campos separados por NUL; com `-z`, os registros também são. */
export const LOG_FORMAT = '%H%x00%P%x00%an%x00%at%x00%s';
export const DETAILS_FORMAT = '%H%x00%P%x00%an%x00%ae%x00%at%x00%B%x00';
export const REFS_FORMAT = '%(objectname)%00%(*objectname)%00%(refname)%00%(upstream:short)%00%(symref)';

export function parseLog(output: string): GitCommit[] {
  const parts = output.split('\0');
  const commits: GitCommit[] = [];
  for (let i = 0; i + 4 < parts.length; i += 5) {
    const [hash, parents, author, date, subject] = parts.slice(i, i + 5) as [string, string, string, string, string];
    commits.push({ hash, parents: parents.split(' ').filter(Boolean), author, date: Number(date), subject });
  }
  return commits;
}

export const STASH_FORMAT = '%H%x00%P%x00%at%x00%gs';

export function parseStashes(output: string): GitStash[] {
  const parts = output.split('\0');
  const stashes: GitStash[] = [];
  for (let i = 0; i + 3 < parts.length; i += 4) stashes.push({ hash: parts[i]!, parent: parts[i + 1]!.split(' ')[0]!, date: Number(parts[i + 2]), subject: parts[i + 3]! });
  return stashes;
}

/** Os stashes como linhas do grafo, logo acima do commit em que foram guardados (se ele estiver na lista). */
export function withStashes(commits: readonly GitCommit[], stashes: readonly GitStash[]): GitCommit[] {
  if (stashes.length === 0) return [...commits];
  const known = new Set(commits.map((c) => c.hash));
  const above = new Map<string, GitCommit[]>();
  for (const s of stashes) if (!known.has(s.hash)) above.set(s.parent, [...(above.get(s.parent) ?? []), { hash: s.hash, parents: [s.parent], author: '', date: s.date, subject: s.subject }]);
  return commits.flatMap((c) => [...(above.get(c.hash) ?? []), c]);
}

export function parseRefs(output: string): GitRef[] {
  return output.split(/\r?\n/).flatMap((line): GitRef[] => {
    const [object, peeled, ref, upstream, symref] = line.split('\0');
    // origin/HEAD só aponta para outra branch.
    if (!object || !ref || symref) return [];
    // Tag anotada: o commit é o objeto para o qual ela aponta.
    const hash = peeled || object;
    if (ref.startsWith('refs/heads/')) return [{ kind: 'branch', name: ref.slice(11), hash, ...(upstream ? { upstream } : {}) }];
    if (ref.startsWith('refs/remotes/')) return [{ kind: 'remote', name: ref.slice(13), hash }];
    if (ref.startsWith('refs/tags/')) return [{ kind: 'tag', name: ref.slice(10), hash }];
    return [];
  });
}
