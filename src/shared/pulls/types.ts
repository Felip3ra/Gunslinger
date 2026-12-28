/** Repositório no serviço que o hospeda, tirado do endereço do remoto. */
export type HostRepo =
  | { host: 'github'; server: string; owner: string; name: string }
  /** `org`: endereço da organização. */
  | { host: 'azure'; org: string; project: string; name: string };

export type CheckState = 'pass' | 'fail' | 'running' | 'skipped';
export interface PullCheck {
  name: string;
  state: CheckState;
  url: string | null;
}

export interface Pull {
  id: number;
  title: string;
  url: string;
  author: string;
  /** Branches, sem `refs/heads/`. */
  source: string;
  target: string;
  /** A branch de origem está em outro repositório. */
  fork: boolean;
  draft: boolean;
  /** Milissegundos desde 1970. */
  created: number;
  state: 'open' | 'merged' | 'closed';
  review: 'approved' | 'changes' | 'waiting' | null;
  /** null: o serviço não diz na lista; é preciso pedir. */
  checks: PullCheck[] | null;
  /** Commit que ficou na branch de destino. */
  merged: string | null;
}

export type HostProblem = 'noRemote' | 'unknownHost' | 'noTool' | 'noLogin' | 'noExtension' | 'error';
export interface HostFailure {
  ok: false;
  problem: HostProblem;
  message: string;
  /** O que rodar no terminal para resolver. */
  command: string | null;
}

export type PullsView =
  | {
      ok: true;
      host: HostRepo['host'];
      /** `dono/repositório` ou `projeto/repositório`. */
      label: string;
      remote: string;
      /** Remotos que o app reconhece. */
      remotes: string[];
      /** Branch principal do remoto. */
      base: string | null;
      pulls: Pull[];
    }
  | HostFailure;
export type PullChecksResult = { ok: true; checks: PullCheck[] } | HostFailure;

export interface PullRequest {
  remote: string;
  /** Onde está a branch de origem: o mesmo remoto ou um fork. */
  sourceRemote: string;
  source: string;
  target: string;
  title: string;
  body: string;
  draft: boolean;
}
export type PullCreated = { ok: true; id: number; url: string } | HostFailure;
