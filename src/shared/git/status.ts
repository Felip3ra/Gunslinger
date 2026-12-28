import type { GitChangeType, GitFile, GitRepoStatus } from './types';

const TYPES: Record<string, GitChangeType> = { A: 'added', M: 'modified', D: 'deleted', R: 'renamed', C: 'copied', T: 'typechange' };
export const changeType = (letter: string): GitChangeType => TYPES[letter] ?? 'modified';

/** `UD`: alterado aqui e excluído lá; `DU`, o contrário; `AU` e `UA`: só um lado tem o arquivo. */
const conflictSides = (code: string): NonNullable<GitFile['sides']> => ({ ours: ['UU', 'AA', 'AU', 'UD'].includes(code), theirs: ['UU', 'AA', 'UA', 'DU'].includes(code) });

/** Tudo depois do n-ésimo espaço (o caminho pode conter espaços). */
function after(text: string, spaces: number): string {
  let i = -1;
  for (let n = 0; n < spaces; n++) i = text.indexOf(' ', i + 1);
  return text.slice(i + 1);
}

/** Interpreta `git status --porcelain=v2 --branch -z`. */
export function parseStatus(output: string, maxFiles = Infinity): Omit<GitRepoStatus, 'ongoing' | 'remotes'> {
  const status: Omit<GitRepoStatus, 'ongoing' | 'remotes'> = { branch: null, head: null, upstream: null, ahead: null, behind: null, files: [], truncated: false };
  const add = (file: GitFile): void => {
    if (status.files.length < maxFiles) status.files.push(file);
    else status.truncated = true;
  };
  const records = output.split('\0');
  for (let i = 0; i < records.length; i++) {
    const r = records[i]!;
    if (r.startsWith('# branch.oid ')) status.head = r.slice(13) === '(initial)' ? null : r.slice(13);
    else if (r.startsWith('# branch.head ')) status.branch = r.slice(14) === '(detached)' ? null : r.slice(14);
    else if (r.startsWith('# branch.upstream ')) status.upstream = r.slice(18);
    else if (r.startsWith('# branch.ab ')) {
      const m = /^\+(\d+) -(\d+)$/.exec(r.slice(12));
      if (m) [status.ahead, status.behind] = [Number(m[1]), Number(m[2])];
    } else if (r.startsWith('? ')) add({ path: r.slice(2), group: 'untracked', type: 'added' });
    else if (r.startsWith('u ')) add({ path: after(r, 10), group: 'conflict', type: 'conflict', sides: conflictSides(r.slice(2, 4)) });
    else if (r.startsWith('1 ') || r.startsWith('2 ')) {
      const renamed = r.startsWith('2 ');
      const path = after(r, renamed ? 9 : 8);
      const oldPath = renamed ? records[++i] : undefined;
      const [x, y] = [r[2]!, r[3]!];
      const entry = (letter: string, group: 'staged' | 'unstaged'): GitFile => ({
        path,
        // O nome antigo é do lado que registrou a renomeação.
        ...(oldPath !== undefined && (letter === 'R' || letter === 'C') ? { oldPath } : {}),
        group,
        type: changeType(letter),
      });
      if (x !== '.') add(entry(x, 'staged'));
      if (y !== '.') add(entry(y, 'unstaged'));
    }
  }
  return status;
}

/** Interpreta `--name-status -z`. */
export function parseNameStatus(output: string): Omit<GitFile, 'group'>[] {
  const parts = output.split('\0');
  const files: Omit<GitFile, 'group'>[] = [];
  for (let i = 0; i + 1 < parts.length; ) {
    const letter = parts[i++]!.trim()[0] ?? 'M';
    const first = parts[i++]!;
    if (letter === 'R' || letter === 'C') files.push({ oldPath: first, path: parts[i++] ?? first, type: changeType(letter) });
    else files.push({ path: first, type: changeType(letter) });
  }
  return files;
}
