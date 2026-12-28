import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { releasesFileSchema, type ReleasesFile } from '@shared/release/schemas';
import type { ReleaseDraft, ReleaseRun } from '@shared/release/types';
import { writeFileAtomic } from '../config/atomic-write';

export interface ReleaseEntry {
  /** Pasta de onde a release foi montada. */
  root: string;
  draft: ReleaseDraft | null;
  run: ReleaseRun | null;
}

/** Montagens em andamento (`releases.json`), uma por repositório. */
export class ReleaseStore {
  private readonly path: string;
  private data: Promise<ReleasesFile['releases']> | null = null;
  private invalid = false;
  private writing: Promise<void> = Promise.resolve();

  constructor(dir: string) {
    this.path = join(dir, 'releases.json');
  }

  private load(): Promise<ReleasesFile['releases']> {
    this.data ??= (async () => {
      const text = await readFile(this.path, 'utf8').catch(() => null);
      if (text === null) return {};
      try {
        return releasesFileSchema.parse(JSON.parse(text)).releases;
      } catch {
        this.invalid = true;
        return {};
      }
    })();
    return this.data;
  }

  async get(key: string): Promise<ReleaseEntry | null> {
    const all = await this.load();
    return Object.hasOwn(all, key) ? all[key]! : null;
  }

  /** null apaga. */
  async set(key: string, entry: ReleaseEntry | null): Promise<void> {
    const all = await this.load();
    if (this.invalid) throw new Error(`O arquivo ${this.path} não pôde ser lido e não será substituído. Corrija-o ou apague-o e abra o app de novo.`);
    if (entry) all[key] = entry;
    else delete all[key];
    const text = JSON.stringify({ version: 1, releases: all } satisfies ReleasesFile, null, 2);
    this.writing = this.writing.catch(() => undefined).then(() => writeFileAtomic(this.path, text));
    await this.writing;
  }
}
