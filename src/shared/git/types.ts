import type { GitBisect, GitSubmodule, GitWorktree } from './repos';

/** Dados do painel Git, do jeito que o main os entrega ao renderer. */

export type GitFileGroup = 'conflict' | 'staged' | 'unstaged' | 'untracked';
export type GitChangeType = 'added' | 'modified' | 'deleted' | 'renamed' | 'copied' | 'typechange' | 'conflict';

export interface GitFile {
  /** Relativo à raiz do repositório, com `/`. */
  path: string;
  /** Nome antigo, em renomeações e cópias. */
  oldPath?: string;
  group: GitFileGroup;
  type: GitChangeType;
  /** Conflito: quais lados têm o arquivo (o outro o excluiu). */
  sides?: { ours: boolean; theirs: boolean };
}

/** Operação interrompida (por conflito ou pelo usuário). */
export type GitOngoing = 'merge' | 'rebase' | 'cherryPick' | 'revert';

/** Nome de cada lado do conflito, para não falar em "ours" e "theirs". */
export interface GitSides {
  ours: string;
  theirs: string;
  /** Rebase: "2 de 5". */
  step?: string;
}

export interface GitStash {
  hash: string;
  /** Commit em que foi guardado. */
  parent: string;
  date: number;
  /** "On main: mensagem". */
  subject: string;
}

/** Como voltar a branch ao que era antes da última operação. */
export interface GitUndo {
  /** Operação que seria desfeita. */
  of: 'merge' | 'rebase' | 'reset' | 'revert' | 'cherryPick' | 'amend' | 'pull';
  branch: string;
  /** Onde a operação deixou a branch. */
  head: string;
  to: string;
  /** `keep` se recusa a sobrescrever alterações locais; os outros dois não tocam nos arquivos. */
  mode: 'soft' | 'mixed' | 'keep';
}

export interface GitRepoStatus {
  /** null com HEAD destacado. */
  branch: string | null;
  /** Commit atual; null antes do primeiro commit. */
  head: string | null;
  upstream: string | null;
  /** Commits à frente e atrás do remoto; null sem correspondente remoto. */
  ahead: number | null;
  behind: number | null;
  files: GitFile[];
  /** A lista de arquivos foi cortada (repositório com alterações demais). */
  truncated: boolean;
  ongoing: GitOngoing | null;
  remotes: string[];
}

export interface GitRef {
  kind: 'branch' | 'remote' | 'tag';
  /** `main`, `origin/main`, `v1.0`. */
  name: string;
  hash: string;
  /** Branch local: o remoto que ela acompanha. */
  upstream?: string;
}

export interface GitCommit {
  hash: string;
  parents: string[];
  author: string;
  /** Segundos desde 1970. */
  date: number;
  subject: string;
}

export interface GitCommitDetails {
  hash: string;
  parents: string[];
  author: string;
  email: string;
  date: number;
  message: string;
  /** `commit`: o arquivo está em outro commit (arquivos novos guardados num stash). */
  files: (Omit<GitFile, 'group'> & { commit?: string })[];
  truncated: boolean;
  stash?: boolean;
}

export type GitDiffTarget = { kind: 'local'; group: GitFileGroup; path: string } | { kind: 'commit'; hash: string; path: string } /** Entre dois commits. */ | { kind: 'compare'; from: string; to: string; path: string; oldPath?: string };

/** O que há de diferente entre `from` e `to`. */
export type GitCompare =
  | {
      ok: true;
      /** De onde sai a comparação dos arquivos: o commit em que se separaram ou, na comparação direta, `from`. */
      base: string;
      /** Não têm nenhum commit em comum. */
      unrelated: boolean;
      files: Omit<GitFile, 'group'>[];
      truncated: boolean;
      /** Commits só de cada lado. */
      onlyFrom: number;
      onlyTo: number;
    }
  | { ok: false; message: string };

export interface DiffLine {
  type: 'add' | 'del' | 'context' | 'note';
  text: string;
  oldLine: number | null;
  newLine: number | null;
}

export interface DiffHunk {
  /** O que vem depois do segundo `@@` (função ou classe em volta). */
  heading: string;
  oldStart: number;
  newStart: number;
  lines: DiffLine[];
}

export type GitDiff =
  /** `id`: identifica este diff ao operar num trecho; null se os trechos não podem ser usados sozinhos. */
  | { kind: 'text'; hunks: DiffHunk[]; id: string | null }
  /** `images`: os dois lados como `data:`, quando são imagens; null se o arquivo não existe nele. */
  | { kind: 'binary'; images?: { before: string | null; after: string | null } }
  /** `forced`: nem com "Mostrar mesmo assim" dá para mostrar. */
  | { kind: 'tooLarge'; bytes: number; lines: number; forced: boolean }
  | { kind: 'error'; message: string };

/** O que a busca automática trouxe. */
export interface AutoFetchResult {
  at: number;
  error: string | null;
  /** Commits novos no remoto da branch atual. */
  news: { count: number; upstream: string } | null;
}

export interface GitRemote {
  name: string;
  /** Sem credenciais (`https://***@servidor`). */
  url: string;
}

export type GitSnapshot = { status: GitRepoStatus; refs: GitRef[]; commits: GitCommit[]; hasMore: boolean; stashes: GitStash[]; sides: GitSides | null; /** Arquivos cujo conflito já foi resolvido nesta operação e pode ser refeito. */ resolved: string[]; undo: GitUndo | null; worktrees: GitWorktree[]; submodules: GitSubmodule[]; bisect: GitBisect | null };

/** `restore`, `switch` e `--pathspec-from-file` existem a partir dela. */
export const MIN_GIT_VERSION = '2.25';

export type GitOpenProblem = 'noGit' | 'oldGit' | 'notRepo' | 'timeout';
export type GitOpenResult = { ok: true; panelId: string; root: string; name: string; wslDistro: string | null } | { ok: false; problem: GitOpenProblem; message: string };

/** Por que uma operação falhou, quando dá para saber sem ler a mensagem (que vem no idioma do usuário). */
export type GitFailure = 'diverged' | 'rejected' | 'locked' | 'cancelled' | 'timeout' | 'stale' | 'invalid' | 'conflict' | 'dirty' | 'git';

export interface GitRunResult {
  ok: boolean;
  /** Comando executado, sem credenciais. */
  command: string;
  output: string;
  failure?: GitFailure;
  exitCode: number | null;
}
