import type { GitSource } from '../git/actions';
import type { HostFailure } from '../pulls/types';

export interface ReleaseCommit {
  hash: string;
  subject: string;
  author: string;
  /** Segundos desde 1970. */
  date: number;
  /** Arquivos que o commit muda (num merge, os dos commits que ele trouxe). */
  files: string[];
  /** A mensagem avisa que algo deixa de ser compatível. */
  breaking: boolean;
  /** Commits que um merge trouxe, do mais antigo ao mais novo; null se não é um merge. */
  children: ReleaseCommit[] | null;
  /** Vem da branch trazida, e ainda não está na atual. */
  incoming?: boolean;
}

export interface LastVersion {
  tag: string;
  version: string;
  hash: string;
}

/** Arquivo do projeto que declara a versão. */
export interface VersionFile {
  path: string;
  version: string;
}

export const noteSections = ['features', 'fixes', 'other'] as const;
export type NoteSection = (typeof noteSections)[number];

export interface NoteItem {
  hash: string;
  section: NoteSection;
  /** null: o texto que vem da mensagem do commit. */
  text: string | null;
  /** Fora das notas; o commit continua na release. */
  hidden: boolean;
}

export type ReleaseTarget = 'prepare' | 'tag' | 'pull';

/** O pull request da release; o que é null ainda segue a sugestão. */
export interface ReleasePullDraft {
  base: string | null;
  title: string | null;
  body: string | null;
}
/** `base`: branch de destino no remoto. */
export interface ReleasePullRequest {
  base: string;
  title: string;
  body: string;
}
/** Depois de aberto. */
export interface ReleasePull extends ReleasePullRequest {
  id: number | null;
  url: string | null;
  /** Como estavam os testes na última conferência. */
  checks: string | null;
  /** O envio direto foi recusado: a branch daqui que ficou com os commits da release. */
  from: string | null;
}

/** O que a pessoa montou e ainda não confirmou. */
export interface ReleaseDraft {
  /** Branch que será lançada; null: a que estiver aberta. */
  branch: string | null;
  /** Sem nenhuma versão lançada: commit que conta como já lançado; null começa do primeiro. */
  start: string | null;
  /** Outra branch cujos commits também entram na lista. */
  source: GitSource | null;
  /** Merges abertos para escolher os commits dele um a um. */
  opened: string[];
  selected: string[];
  /** Vistos e deixados para depois. */
  left: string[];
  /** null: a sugerida. */
  version: string | null;
  /** Arquivos do projeto que recebem a versão; null: os sugeridos. */
  files: string[] | null;
  intro: string;
  notes: NoteItem[];
  target: ReleaseTarget;
  /** null: a tag fica só neste computador. */
  remote: string | null;
  pull: ReleasePullDraft;
}

/** O que se quer lançar; o main confere tudo de novo com o repositório. */
export interface ReleaseRequest {
  branch: string | null;
  start: string | null;
  source: GitSource | null;
  opened: string[];
  selected: string[];
  version: string;
  files: string[];
  notes: string;
  target: ReleaseTarget;
  remote: string | null;
  /** Só com o destino `pull`. */
  pull: ReleasePullRequest | null;
}

/** Como o repositório estava quando a lista de etapas foi mostrada. */
export interface ReleaseSeen {
  head: string;
  last: string | null;
  /** Commit da branch trazida. */
  source: string | null;
  /** A branch aberta era outra: a release usa uma pasta separada. */
  apart: boolean;
}

export type ReleaseStepKind = 'branch' | 'merge' | 'copy' | 'version' | 'tag' | 'push' | 'send' | 'pull' | 'wait';
export type ReleaseStepState = 'pending' | 'running' | 'done' | 'failed' | 'conflict' | 'skipped' /** Depende de alguém fora do app. */ | 'waiting';
export interface ReleaseStep {
  id: string;
  kind: ReleaseStepKind;
  label: string;
  command: string;
  /** Sai deste computador. */
  remote: boolean;
  state: ReleaseStepState;
  /** Commit copiado ou juntado por esta etapa. */
  hash?: string;
}

/** Release confirmada: em execução, parada ou pronta. */
export interface ReleaseRun {
  version: string;
  tag: string;
  partial: boolean;
  /** Completa, mas de uma branch que não está aberta: feita em uma pasta separada. */
  apart: boolean;
  target: ReleaseTarget;
  remote: string | null;
  /** Branch que recebe a release e onde ela está. */
  branch: string;
  path: string;
  /** Commit de onde a release partiu. */
  base: string;
  /** Branch juntada na atual por esta release. */
  source: GitSource | null;
  files: string[];
  notes: string;
  pull: ReleasePull | null;
  steps: ReleaseStep[];
  /** Commit que a tag marca; conhecido depois de montar. */
  commit: string | null;
  /** Commits que precisaram de ajuste: a correção existe só na release. */
  adjusted: string[];
}

export interface ReleaseRunView extends ReleaseRun {
  running: boolean;
  failure: string | null;
  conflict: { subject: string; files: string[] } | null;
  /** O remoto recusou o envio direto para a branch. */
  protectedBranch: boolean;
  /** Tudo que é local está pronto; falta a tag e o envio (ou nada). */
  assembled: boolean;
  finished: boolean;
  /** Estado da pasta separada; null se ela não existe (mais). */
  folder: { head: string; dirty: number; extra: number } | null;
  merge: ReleaseMerge | null;
}

/** O merge feito na branch atual, e o que cancelar faria com ele agora. */
export interface ReleaseMerge {
  head: string;
  /** `abort`: está no meio; `reset`: a branch volta; `kept`: fica, porque algo já depende dele; `none`: não há o que desfazer. */
  undo: 'abort' | 'reset' | 'kept' | 'none';
}

/** Branch que costuma ser lançada pela atual e tem commits que faltam nela. */
export interface SourceHint extends GitSource {
  commits: number;
}

export interface ReleaseView {
  root: string;
  name: string;
  /** A que será lançada. */
  branch: string | null;
  /** A que está aberta. */
  current: string | null;
  /** Todas as locais. */
  branches: string[];
  /** Branches de cada remoto, para o destino de um pull request. */
  remoteBranches: Record<string, string[]>;
  /** Onde a branch lançada costuma ser enviada. */
  upstream: string | null;
  head: string;
  last: LastVersion | null;
  /** Nomes de todas as tags. */
  tags: string[];
  /** Do mais antigo ao mais novo. */
  commits: ReleaseCommit[];
  /** Há commits mais antigos que os mostrados. */
  truncated: boolean;
  files: VersionFile[];
  remotes: string[];
  /** Branches de onde dá para trazer commits. */
  sources: GitSource[];
  /** A escolhida, se ainda existe. */
  source: GitSource | null;
  hint: SourceHint | null;
  draft: ReleaseDraft | null;
  run: ReleaseRunView | null;
}

export type ReleaseViewResult = { ok: true; view: ReleaseView } | { ok: false; message: string };

export interface ReleaseCheck {
  /** Impedem de continuar. */
  problems: string[];
  warnings: string[];
  steps: ReleaseStep[];
  partial: boolean;
  /** Pasta onde a release é montada. */
  path: string;
  seen: ReleaseSeen;
}

/** Página da versão em Releases, no GitHub; null se ainda não existe. */
export type ReleasePageResult = { ok: true; page: { url: string; draft: boolean } | null } | HostFailure;

/** `changed`: o repositório mudou depois da conferência, e nada foi feito. */
export type ReleaseResult = { ok: true } | { ok: false; changed: boolean; message: string };
