import { watch, type FSWatcher } from 'node:fs';
import { join } from 'node:path';
import type { RepoLocation } from './git-runner';

const DEBOUNCE_MS = 300;
/** Pastas da árvore de trabalho cujas mudanças não interessam (o git dir já é observado à parte). */
const IGNORED_WORKTREE = /(^|\/)(\.git|node_modules|bin|obj)(\/|$)/i;

interface Watched {
  listeners: Set<() => void>;
  watchers: FSWatcher[];
  timer: NodeJS.Timeout | null;
}

/** Avisa quando um repositório muda, com uma observação só por repositório, qualquer que seja o número de interessados. */
export class RepoWatcher {
  private readonly repos = new Map<string, Watched>();

  /** `watchTree`: observa também a árvore de trabalho (caro onde não há observação recursiva do sistema). */
  constructor(private readonly watchTree: boolean) {}

  /** Devolve a função que deixa de observar. */
  subscribe(location: RepoLocation, listener: () => void): () => void {
    let repo = this.repos.get(location.key);
    if (!repo) {
      repo = { listeners: new Set(), watchers: [], timer: null };
      this.repos.set(location.key, repo);
      if (!location.remote) this.watch(repo, location);
    }
    const current = repo;
    // Um objeto por inscrição: a mesma função pode ser inscrita duas vezes.
    const entry = (): void => listener();
    current.listeners.add(entry);
    return () => {
      current.listeners.delete(entry);
      if (current.listeners.size > 0 || this.repos.get(location.key) !== current) return;
      this.close(current);
      this.repos.delete(location.key);
    };
  }

  private watch(repo: Watched, { gitDir, commonDir, toplevel }: RepoLocation): void {
    const trigger = (filename: string): void => {
      // index.lock e arquivos temporários mudam o tempo todo durante operações do git.
      if (/\.lock$/i.test(filename)) return;
      if (repo.timer) clearTimeout(repo.timer);
      repo.timer = setTimeout(() => {
        for (const listener of [...repo.listeners]) listener();
      }, DEBOUNCE_MS);
    };
    const add = (path: string, recursive: boolean, accept: (file: string) => boolean = () => true): void => {
      try {
        const w = watch(path, { recursive }, (_e, f) => {
          const file = f?.toString().replace(/\\/g, '/') ?? '';
          if (accept(file)) trigger(file);
        });
        // Pasta apagada ou inacessível: sem listener, o erro derrubaria o processo principal.
        w.on('error', () => w.close());
        repo.watchers.push(w);
      } catch {
        // sem observação: quem usa ainda atualiza por foco, fim de comando ou pedido do usuário
      }
    };
    add(gitDir, false);
    if (commonDir !== gitDir) add(commonDir, false);
    add(join(commonDir, 'refs'), true);
    // Arquivos salvos por outros programas (VS Code) só mudam a árvore de trabalho.
    if (this.watchTree) add(toplevel, true, (file) => !IGNORED_WORKTREE.test(file));
  }

  private close(repo: Watched): void {
    for (const w of repo.watchers) w.close();
    repo.watchers = [];
    if (repo.timer) clearTimeout(repo.timer);
  }

  dispose(): void {
    for (const repo of this.repos.values()) this.close(repo);
    this.repos.clear();
  }
}
