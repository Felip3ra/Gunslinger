import type { GitPlan } from './actions';

/** Pasta de trabalho ligada ao repositório. */
export interface GitWorktree {
  path: string;
  /** null: sem branch. */
  branch: string | null;
  head: string | null;
  /** A pasta original do repositório, que não pode ser removida. */
  main: boolean;
  /** A que este painel mostra. */
  current: boolean;
  locked: boolean;
  /** A pasta foi apagada por fora; só o registro existe. */
  missing: boolean;
}

export interface GitSubmodule {
  path: string;
  hash: string;
  state: 'new' | 'ready' | 'moved' | 'conflict';
}

/** Busca pelo commit que introduziu um problema. */
export interface GitBisect {
  bad: string | null;
  good: string[];
  skipped: string[];
  /** Branch ou commit para onde volta ao encerrar. */
  start: string;
  /** Commits que ainda podem ser o culpado (cortados) e quantos são. */
  remaining: string[];
  count: number;
  culprit: string | null;
  /** Só restam commits pulados: não dá para saber qual é. */
  unclear: boolean;
}

export interface CleanItem {
  /** Relativo à raiz; pastas terminam com `/`. */
  path: string;
  ignored: boolean;
  bytes: number;
  /** Não deu tempo de somar tudo: o tamanho é maior que `bytes`. */
  partial: boolean;
  /** Tem outro repositório Git dentro. */
  repo: boolean;
}
export interface CleanList {
  items: CleanItem[];
  truncated: boolean;
  /** Não há Lixeira (WSL): a exclusão é definitiva. */
  permanent: boolean;
}

export interface CloneRequest {
  url: string;
  /** Pasta que já existe, onde a nova será criada. */
  parent: string;
  name: string;
  submodules: boolean;
}
export type GitSetupResult = { ok: true; path: string } | { ok: false; message: string; cancelled?: boolean };

/** Interpreta `git worktree list --porcelain`. `resolve` leva o caminho do Git ao do sistema do app. */
export function parseWorktrees(output: string, resolve: (path: string) => string): Omit<GitWorktree, 'current' | 'missing'>[] {
  return output
    .replace(/\r/g, '')
    .split('\n\n')
    .filter((block) => block.startsWith('worktree '))
    .map((block, i) => {
      const lines = block.split('\n');
      const value = (key: string): string | null => lines.find((l) => l.startsWith(`${key} `))?.slice(key.length + 1) ?? null;
      const head = value('HEAD');
      return {
        path: resolve(value('worktree')!),
        branch: value('branch')?.replace(/^refs\/heads\//, '') ?? null,
        head: head && !/^0+$/.test(head) ? head : null,
        main: i === 0,
        locked: lines.some((l) => l === 'locked' || l.startsWith('locked ')),
      };
    });
}

const SUBMODULE_STATES: Record<string, GitSubmodule['state']> = { ' ': 'ready', '+': 'moved', '-': 'new', U: 'conflict' };

/** Interpreta `git submodule status`. */
export function parseSubmodules(output: string): GitSubmodule[] {
  return output.split(/\r?\n/).flatMap((line) => {
    const m = /^([ +\-U])([0-9a-f]{40,64}) (.+)$/.exec(line);
    if (!m) return [];
    // Os que não foram iniciados não têm a descrição entre parênteses.
    const path = m[1] === '-' ? m[3]! : m[3]!.replace(/ \([^()]*\)$/, '');
    return [{ path, hash: m[2]!, state: SUBMODULE_STATES[m[1]!]! }];
  });
}

/**
 * Commit apontado como culpado no registro do bisect. A palavra varia com os termos
 * escolhidos, e o Git 2.55 passou a escrevê-la entre aspas.
 */
export const bisectCulprit = (log: string): string | null => [...log.matchAll(/^# first \S+ commit: \[([0-9a-f]+)\]/gm)].pop()?.[1] ?? null;

/** Testes que ainda faltam, aproximadamente: cada um corta o intervalo pela metade. */
export const bisectSteps = (count: number): number => Math.ceil(Math.log2(Math.max(1, count)));

/** Pasta que o Git usaria para o endereço. */
export function folderFromUrl(url: string): string {
  const name = url.trim().replace(/[\\/]+$/, '').replace(/\.git$/i, '').split(/[\\/:]/).pop() ?? '';
  return folderNameProblem(name) ? '' : name;
}

/** Problema do nome de uma pasta nova, ou null. */
export function folderNameProblem(name: string): string | null {
  if (!name.trim()) return 'Informe o nome da pasta.';
  // eslint-disable-next-line no-control-regex
  if (/[\\/<>:"|?*\x00-\x1f\x7f]/.test(name)) return 'O nome da pasta não pode ter os caracteres \\ / < > : " | ? *';
  if (/^[-\s]|[.\s]$/.test(name) || /^(con|prn|aux|nul|com\d|lpt\d)(\..*)?$/i.test(name) || /^\.git$/i.test(name)) return 'Esse nome de pasta não é aceito.';
  return null;
}

/** Pasta ao lado do repositório para a worktree de uma branch. */
export const worktreeFolder = (root: string, branch: string): string => `${root.replace(/[\\/]+$/, '')}-${branch.replace(/[\\/<>:"|?*\s]+/g, '-')}`;

export function clonePlan({ url, name, submodules }: CloneRequest): GitPlan {
  const rest = [...(submodules ? ['--recurse-submodules'] : []), '--', url, name];
  return { args: ['clone', '--progress', ...rest], display: ['clone', ...rest], kind: 'network' };
}
