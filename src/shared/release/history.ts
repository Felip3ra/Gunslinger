import type { ReleaseCommit } from './types';

/** Para `git log -z --name-only`: cada commit começa por uma marca que não aparece em nomes de arquivo. */
const MARK = '\x01\x02';
export const HISTORY_FORMAT = '%x01%x02%m%x00%H%x00%P%x00%an%x00%at%x00%s%x00%B';

export interface HistoryRecord {
  commit: ReleaseCommit;
  parents: string[];
  /** O mesmo conteúdo já está do outro lado. */
  same: boolean;
  /** Commits dos quais este é cópia (`cherry-pick -x`). */
  copies: string[];
}

export const copiedFrom = (message: string): string[] => [...message.matchAll(/^\(cherry picked from commit ([0-9a-f]{40,64})\)$/gm)].map((m) => m[1]!);

export function parseHistory(output: string): HistoryRecord[] {
  return output.split(MARK).slice(1).map((chunk) => {
    const [mark, hash, parents, author, date, subject, message, ...rest] = chunk.split('\0') as [string, string, string, string, string, string, string, ...string[]];
    const files = rest.map((f, i) => (i === 0 ? f.replace(/^\n/, '') : f)).filter(Boolean);
    const breaking = /^\w+(?:\([^)]*\))?!:/.test(subject) || /^BREAKING[ -]CHANGE:/m.test(message);
    return { commit: { hash, subject, author, date: Number(date), files, breaking, children: null }, parents: parents.split(' ').filter(Boolean), same: mark === '=', copies: copiedFrom(message) };
  });
}

/**
 * Commits que faltam lançar, do mais antigo ao mais novo, seguindo o primeiro pai: um merge vira um item
 * com os commits que trouxe. `records` vem do mais novo ao mais antigo; `released`, o que outra release já levou.
 */
export function buildHistory(records: readonly HistoryRecord[], head: string, released: ReadonlySet<string>): ReleaseCommit[] {
  const byHash = new Map(records.map((r, i) => [r.commit.hash, { ...r, order: i }]));
  const done = (r: HistoryRecord): boolean => r.same || released.has(r.commit.hash) || r.copies.some((c) => released.has(c));
  const line: HistoryRecord[] = [];
  for (let at = byHash.get(head); at; at = byHash.get(at.parents[0] ?? '')) line.push(at);
  line.reverse();
  const taken = new Set(line.map((r) => r.commit.hash));
  return line.flatMap((r) => {
    if (r.parents.length < 2) return done(r) ? [] : [r.commit];
    const brought: (HistoryRecord & { order: number })[] = [];
    const queue = r.parents.slice(1);
    for (let hash = queue.pop(); hash; hash = queue.pop()) {
      const c = byHash.get(hash);
      if (!c || taken.has(hash)) continue;
      taken.add(hash);
      queue.push(...c.parents);
      if (c.parents.length < 2 && !done(c)) brought.push(c);
    }
    // Tudo que ele trouxe já foi lançado (ou ele só trouxe de volta a própria release).
    if (done(r) || brought.length === 0) return [];
    const children = brought.sort((a, b) => b.order - a.order).map((c) => c.commit);
    return [{ ...r.commit, children, files: [...new Set(children.flatMap((c) => c.files))], breaking: r.commit.breaking || children.some((c) => c.breaking) }];
  });
}
