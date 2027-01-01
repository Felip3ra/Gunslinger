import type { StateCreator } from 'zustand';
import type { GitAction, GitPreview } from '@shared/git/actions';
import type { Picture } from '@shared/git/join';
import type { GitRange } from '@shared/git/rewrite';
import type { AutoFetchResult, GitCommitDetails, GitDiff, GitDiffTarget, GitOpenProblem, GitRef, GitRunResult, GitSnapshot } from '@shared/git/types';
import { LOCAL_ROW } from '@shared/git/graph';

export interface GitLogEntry extends GitRunResult {
  id: number;
  at: number;
  /** O que a pessoa digitou, se não veio de um botão. */
  typed?: string;
}

/** Formulário aberto no topo do painel. */
export type GitForm =
  /** `start` null: a partir do commit atual. */
  | { kind: 'branch'; start: string | null }
  | { kind: 'renameBranch'; from: string; upstream: string | null }
  | { kind: 'tag'; start: string }
  /** `name` null: remoto novo; senão, muda o endereço dele. */
  | { kind: 'remote'; name: string | null }
  | { kind: 'renameRemote'; from: string }
  | { kind: 'stash' }
  /** Voltar a branch N commits; a confirmação é a mesma de levar a branch a um commit. */
  | { kind: 'goBack' }
  /** `branch` null: cria uma branch nova na worktree. */
  | { kind: 'worktree'; branch: string | null }
  | { kind: 'bisect'; good: string | null; bad: string | null };

/** Um dos jeitos de fazer uma operação, na confirmação com antes e depois. */
export interface GitChoiceOption {
  id: string;
  label: string;
  /** Nome do comando, quando o texto não o diz. */
  command?: string;
  /** A última é a operação em si; as outras a preparam. */
  steps: GitAction[];
  confirm: string;
  describe(preview: GitPreview): {
    text: string;
    warnings?: string[];
    picture?: { before: Picture; after: Picture };
    lists?: { title: string; items: string[] }[];
    /** Não há o que fazer: a confirmação fica desabilitada. */
    nothing?: boolean;
  };
}
/** O que aparece no lugar do grafo. */
export type GitView = GitInquiryView | GitCompareView | GitPullsView | { kind: 'runs' };
/** `create`: a branch de um pull request novo. */
export interface GitPullsView {
  kind: 'pulls';
  create: string | null;
}
/** `ref` null: um commit; senão, onde a branch ou tag estiver. */
export interface GitCompareSide {
  ref: Pick<GitRef, 'kind' | 'name'> | null;
  hash: string;
}
export interface GitCompareView {
  kind: 'compare';
  from: GitCompareSide;
  to: GitCompareSide;
}
export type GitInquiryView = { kind: 'search' } | { kind: 'reflog' } | { kind: 'file' | 'blame'; path: string; hash: string | null };
export interface GitRewrite {
  key: string;
  range: Extract<GitRange, { ok: true }>;
}
export interface GitChoice {
  key: string;
  title: string;
  options: GitChoiceOption[];
}

export interface GitPanel {
  /** Id no main; null até abrir ou se não há repositório na pasta. */
  panelId: string | null;
  /** Pasta pedida; depois de abrir, a raiz do repositório. */
  root: string;
  name: string;
  wslDistro: string | null;
  problem: { problem: GitOpenProblem | 'error'; message: string } | null;
  snapshot: GitSnapshot | null;
  /** Última busca automática. */
  autoFetch: AutoFetchResult | null;
  /** Falha da última leitura (o que estava na tela continua). */
  error: string | null;
  scope: 'all' | 'head';
  limit: number;
  /** `LOCAL_ROW` ou o hash de um commit. */
  selected: string;
  details: GitCommitDetails | null;
  file: GitDiffTarget | null;
  diff: GitDiff | null;
  /** O diff usa a largura toda: branches e grafo ficam escondidos. */
  wide: boolean;
  /** Mensagem do próximo commit. */
  message: string;
  running: { action: GitAction; since: number } | null;
  /** Última operação que falhou, até ser fechada ou outra dar certo. */
  failure: { action: GitAction; result: GitRunResult } | null;
  log: GitLogEntry[];
  logOpen: boolean;
  form: GitForm | null;
  /** null: o grafo. */
  view: GitView | null;
  /** Corrigindo o último commit: qual é e a mensagem que estava no campo antes. */
  amend: { head: string; draft: string; loading: boolean } | null;
  /** null: visível quando couber. */
  showBranches: boolean | null;
  /** Painel de terminal usado como linha de comando. */
  terminalKey: string | null;
}

/** Painéis Git, por chave da aba. */
export interface GitSlice {
  gitPanels: Record<string, GitPanel>;
  gitChoice: GitChoice | null;
  gitRewrite: GitRewrite | null;
  gitClean: { key: string } | null;
  gitClone: { parent: string } | null;
  updateGit(key: string, patch: Partial<GitPanel>): void;
}

export const newGitPanel = (cwd: string): GitPanel => ({
  panelId: null,
  root: cwd,
  name: '',
  wslDistro: null,
  problem: null,
  snapshot: null,
  error: null,
  autoFetch: null,
  scope: 'all',
  limit: 200,
  selected: LOCAL_ROW,
  details: null,
  file: null,
  diff: null,
  wide: false,
  message: '',
  running: null,
  failure: null,
  log: [],
  logOpen: false,
  form: null,
  view: null,
  amend: null,
  showBranches: null,
  terminalKey: null,
});

export const createGitSlice: StateCreator<GitSlice, [], [], GitSlice> = (set) => ({
  gitPanels: {},
  gitChoice: null,
  gitRewrite: null,
  gitClean: null,
  gitClone: null,
  updateGit: (key, patch) =>
    set((s) => {
      const panel = s.gitPanels[key];
      return panel ? { gitPanels: { ...s.gitPanels, [key]: { ...panel, ...patch } } } : s;
    }),
});
