import { readdir, stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import { isAbsolute, resolve } from 'node:path';
import type { PathEntry } from '@shared/autocomplete/suggest';
import type { PlatformAdapter } from '../platform/types';

export const COMPLETION_TIMEOUT_MS = 1000;
const MAX_ENTRIES = 200;

const withTimeout = <T>(work: Promise<T>, fallback: T, ms: number): Promise<T> => {
  let timer: NodeJS.Timeout;
  const limit = new Promise<T>((r) => (timer = setTimeout(() => r(fallback), ms)));
  return Promise.race([work.catch(() => fallback), limit]).finally(() => clearTimeout(timer));
};

/** Fontes de sugestão que dependem do disco e do Git: sempre com limite de tempo, nunca lançam. */
export class CompletionService {
  private readonly branchCache = new Map<string, Promise<string[] | null>>();

  constructor(
    private readonly deps: {
      platform: Pick<PlatformAdapter, 'name'>;
      /** Branches locais, ou null se o git falhou, demorou ou a pasta não é um repositório. */
      listBranches: (cwd: string, timeoutMs: number) => Promise<string[] | null>;
      timeoutMs?: number;
    },
  ) {}

  /** Entradas da pasta indicada pelo prefixo (`src/ma` lista `src`), filtradas pelo nome parcial. */
  paths(cwd: string, prefix: string): Promise<PathEntry[]> {
    return withTimeout(this.listPaths(cwd, prefix), [], this.deps.timeoutMs ?? COMPLETION_TIMEOUT_MS);
  }

  async gitBranches(cwd: string): Promise<string[]> {
    let query = this.branchCache.get(cwd);
    if (!query) {
      query = this.deps.listBranches(cwd, this.deps.timeoutMs ?? COMPLETION_TIMEOUT_MS).catch(() => null);
      this.branchCache.set(cwd, query);
      // Falha ou demora não fica no cache: a próxima consulta tenta de novo.
      const current = query;
      void query.then((r) => r === null && this.branchCache.get(cwd) === current && this.branchCache.delete(cwd));
    }
    return (await query) ?? [];
  }

  /** O repositório mudou (status:changed): a lista de branches pode ser outra. */
  invalidate(): void {
    this.branchCache.clear();
  }

  private async listPaths(cwd: string, prefix: string): Promise<PathEntry[]> {
    const windows = this.deps.platform.name === 'win32';
    // Um caminho de rede meio digitado faria o Windows se autenticar no servidor a cada tecla.
    if (/^[\\/]{2}/.test(prefix)) return [];
    if (!(await stat(cwd)).isDirectory()) return [];
    const cut = Math.max(prefix.lastIndexOf('/'), windows ? prefix.lastIndexOf('\\') : -1) + 1;
    let dir = prefix.slice(0, cut);
    const partial = prefix.slice(cut).toLowerCase();
    if (/^~[\\/]/.test(dir)) dir = homedir() + dir.slice(1);
    else if (windows && dir.startsWith('/')) {
      // Git Bash: /c/src → C:/src. Outros caminhos POSIX não existem para o Windows.
      const drive = /^\/([a-z])\//i.exec(dir);
      if (!drive) return [];
      dir = `${drive[1]}:/${dir.slice(3)}`;
    }
    const target = isAbsolute(dir) ? dir : resolve(cwd, dir);
    const entries = await readdir(target, { withFileTypes: true });
    const matching = entries
      .filter((e) => e.name.toLowerCase().startsWith(partial) && (partial.startsWith('.') || !e.name.startsWith('.')))
      .sort((a, b) => a.name.localeCompare(b.name))
      .slice(0, MAX_ENTRIES);
    return Promise.all(
      matching.map(async (e) => ({
        name: e.name,
        dir: e.isDirectory() || (e.isSymbolicLink() && (await stat(resolve(target, e.name)).then((s) => s.isDirectory(), () => false))),
      })),
    );
  }
}
