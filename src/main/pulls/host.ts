import type { HostFailure, HostProblem, HostRepo, Pull, PullCheck } from '@shared/pulls/types';
import type { LogStep, Run, RunJob } from '@shared/pulls/runs';
import type { ToolRunResult } from '../tools/run-tool';

/** Executa o `gh` ou o `az` com o ambiente do usuário. */
export type HostTool = (args: string[], options: { env: Record<string, string>; input?: string; signal?: AbortSignal }) => Promise<ToolRunResult>;

export interface NewPull {
  /** `branch` ou, de um fork, `dono:branch`. */
  source: string;
  target: string;
  title: string;
  body: string;
  draft: boolean;
}

export interface NewRelease {
  tag: string;
  title: string;
  body: string;
  draft: boolean;
  prerelease: boolean;
}
/** Página de versões do serviço. */
export interface ReleaseHost<R extends HostRepo = HostRepo> {
  /** null se a tag não tem uma. */
  find(repo: R, tag: string): Promise<{ url: string; draft: boolean } | null>;
  create(repo: R, release: NewRelease): Promise<{ url: string }>;
}

/** Execuções dos testes no serviço. */
export interface RunHost<R extends HostRepo = HostRepo> {
  list(repo: R, branch: string | null): Promise<Run[]>;
  jobs(repo: R, id: number): Promise<RunJob[]>;
  /** Só das etapas que falharam. */
  log(repo: R, job: number): Promise<LogStep[]>;
  rerun(repo: R, id: number, failed: boolean): Promise<void>;
}

/** Um serviço de repositórios. O login é da ferramenta dele: o app nunca pede nem vê a credencial. */
export interface PullHost<R extends HostRepo = HostRepo> {
  /** Abertos; `only`: os dessa origem para esse destino. */
  list(repo: R, only?: { source: string; target: string }): Promise<Pull[]>;
  view(repo: R, id: number): Promise<Pull>;
  checks(repo: R, id: number): Promise<PullCheck[]>;
  create(repo: R, pull: NewPull, signal?: AbortSignal): Promise<{ id: number; url: string }>;
  runs?: RunHost<R>;
  releases?: ReleaseHost<R>;
}

export class HostError extends Error {
  constructor(
    readonly problem: HostProblem,
    message: string,
    readonly command: string | null = null,
  ) {
    super(message);
  }

  /** Com o que rodar para resolver, onde só cabe um texto. */
  get fullText(): string {
    return this.command ? `${this.message}\nNo terminal: ${this.command}` : this.message;
  }

  toFailure(): HostFailure {
    return { ok: false, problem: this.problem, message: this.message, command: this.command };
  }
}

export function parseJson(output: string): unknown {
  try {
    return JSON.parse(output);
  } catch {
    throw new HostError('error', 'A resposta não pôde ser lida.');
  }
}

/** O fim da saída, sem as cores e os avisos que não ajudam. */
// eslint-disable-next-line no-control-regex
export const lastLines = (text: string): string => text.replace(/\x1b\[[0-9;]*m/g, '').split(/\r?\n/).map((l) => l.trimEnd()).filter((l) => l && !/^WARNING:/.test(l)).slice(-10).join('\n');
