import { createHash } from 'node:crypto';
import { readdir, readFile, rm, stat } from 'node:fs/promises';
import { join } from 'node:path';
import type { MergeDraft } from '@shared/git/merge';
import { mergeDraftFileSchema } from '@shared/git/schemas';
import { writeFileAtomic } from '../config/atomic-write';

const KEEP_MS = 30 * 24 * 60 * 60_000;

/** O que foi escolhido e ainda não foi concluído, um arquivo por conflito, para continuar depois de fechar o app. */
export class MergeDrafts {
  /** Uma gravação por vez em cada arquivo: a última pedida é a que fica. */
  private readonly writing = new Map<string, Promise<void>>();

  constructor(private readonly dir: string) {}

  private file(repoKey: string, path: string): string {
    return join(this.dir, `${createHash('sha256').update(`${repoKey}\0${path}`).digest('hex')}.json`);
  }

  async get(repoKey: string, path: string): Promise<MergeDraft | null> {
    const file = this.file(repoKey, path);
    await this.writing.get(file)?.catch(() => undefined);
    try {
      return mergeDraftFileSchema.parse(JSON.parse(await readFile(file, 'utf8'))).draft;
    } catch {
      // Não existe ou não dá para ler: começa sem rascunho.
      return null;
    }
  }

  /** null apaga. */
  async set(repoKey: string, path: string, draft: MergeDraft | null): Promise<void> {
    const file = this.file(repoKey, path);
    const job = (this.writing.get(file) ?? Promise.resolve())
      .catch(() => undefined)
      .then(() => (draft ? writeFileAtomic(file, JSON.stringify({ version: 1, path, draft })) : rm(file, { force: true })));
    this.writing.set(file, job);
    try {
      await job;
    } finally {
      if (this.writing.get(file) === job) this.writing.delete(file);
    }
  }

  /** Conflitos abandonados há muito tempo. */
  async prune(now = Date.now()): Promise<void> {
    for (const name of await readdir(this.dir).catch(() => [])) {
      if (!/^[0-9a-f]{64}\.json/.test(name)) continue;
      const file = join(this.dir, name);
      const info = await stat(file).catch(() => null);
      if (info && now - info.mtimeMs > KEEP_MS) await rm(file, { force: true }).catch(() => undefined);
    }
  }
}
