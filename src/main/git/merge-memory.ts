import { createHash } from 'node:crypto';
import { readdir, readFile, rm, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { z } from 'zod';
import { conflictKey, type MergeSolution } from '@shared/git/assist';
import type { MergeConflict } from '@shared/git/merge';
import { writeFileAtomic } from '../config/atomic-write';

const KEEP_MS = 90 * 24 * 60 * 60_000;
const MAX_ENTRIES = 500;
const MAX_BYTES = 2 * 1024 * 1024;

const fileSchema = z.object({ version: z.literal(1), solutions: z.array(z.object({ key: z.string(), text: z.string(), at: z.number() })) });
type Entry = z.infer<typeof fileSchema>['solutions'][number];
const sha = (text: string): string => createHash('sha256').update(text).digest('hex');

/** Conflitos já resolvidos no editor, um arquivo por repositório, para sugerir a mesma solução quando voltarem. */
export class MergeMemory {
  private readonly writing = new Map<string, Promise<void>>();

  constructor(private readonly dir: string) {}

  private file(repoKey: string): string {
    return join(this.dir, `${sha(repoKey)}.json`);
  }

  /** Não existe ou não dá para ler: nada a sugerir. */
  private async load(file: string): Promise<Entry[]> {
    try {
      return fileSchema.parse(JSON.parse(await readFile(file, 'utf8'))).solutions;
    } catch {
      return [];
    }
  }

  async find(repoKey: string, conflicts: readonly MergeConflict[]): Promise<MergeSolution[]> {
    if (conflicts.length === 0) return [];
    const file = this.file(repoKey);
    await this.writing.get(file)?.catch(() => undefined);
    const known = new Map((await this.load(file)).map((e) => [e.key, e.text]));
    // O mesmo conflito pode vir da junção e do arquivo: uma vez basta.
    return [...new Map(conflicts.map((c) => [conflictKey(c), c])).values()].flatMap((c) => {
      const text = known.get(sha(conflictKey(c)));
      return text === undefined ? [] : [{ ...c, text }];
    });
  }

  /** A solução mais nova de um conflito substitui a anterior. */
  async learn(repoKey: string, solutions: readonly MergeSolution[], now = Date.now()): Promise<void> {
    if (solutions.length === 0) return;
    const file = this.file(repoKey);
    const job = (this.writing.get(file) ?? Promise.resolve())
      .catch(() => undefined)
      .then(async () => {
        const fresh = new Map(solutions.map((s) => [sha(conflictKey(s)), { key: sha(conflictKey(s)), text: s.text, at: now }]));
        const all = [...fresh.values(), ...(await this.load(file)).filter((e) => !fresh.has(e.key) && now - e.at < KEEP_MS)].slice(0, MAX_ENTRIES);
        let size = 0;
        const kept = all.filter((e) => (size += e.text.length) <= MAX_BYTES);
        await writeFileAtomic(file, JSON.stringify({ version: 1, solutions: kept }));
      });
    this.writing.set(file, job);
    try {
      await job;
    } finally {
      if (this.writing.get(file) === job) this.writing.delete(file);
    }
  }

  /** Repositórios sem conflitos há muito tempo. */
  async prune(now = Date.now()): Promise<void> {
    for (const name of await readdir(this.dir).catch(() => [])) {
      if (!/^[0-9a-f]{64}\.json/.test(name)) continue;
      const file = join(this.dir, name);
      const info = await stat(file).catch(() => null);
      if (info && now - info.mtimeMs > KEEP_MS) await rm(file, { force: true }).catch(() => undefined);
    }
  }
}
