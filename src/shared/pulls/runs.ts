import { date, link, list, obj, text } from './json';
import type { CheckState, HostFailure } from './types';

/** Uma execução do GitHub Actions. */
export interface Run {
  id: number;
  title: string;
  workflow: string;
  branch: string;
  event: string;
  state: CheckState;
  /** Encerrada antes do fim, por alguém ou por outra mais nova. */
  cancelled: boolean;
  /** Milissegundos desde 1970. */
  created: number;
  /** null enquanto roda. */
  finished: number | null;
  attempt: number;
  url: string;
}
export interface RunJob {
  id: number;
  name: string;
  state: CheckState;
  cancelled: boolean;
  /** Etapas que falharam ou, rodando, a atual. */
  steps: string[];
  url: string | null;
}
export type RunsView = { ok: true; label: string; remote: string; remotes: string[]; runs: Run[] } | HostFailure;
export type RunJobsResult = { ok: true; jobs: RunJob[] } | HostFailure;
export interface LogStep {
  name: string;
  lines: { text: string; error: boolean }[];
  /** Linhas anteriores que ficaram de fora. */
  hidden: number;
}
export type RunLogResult = { ok: true; steps: LogStep[] } | HostFailure;
export type RunRerunResult = { ok: true } | HostFailure;

export const RUN_FIELDS = 'databaseId,displayTitle,workflowName,headBranch,event,status,conclusion,createdAt,updatedAt,attempt,url';
const LOG_LINES = 400;

function stateOf(value: { status?: unknown; conclusion?: unknown }): { state: CheckState; cancelled: boolean } {
  if (text(value.status) !== 'completed') return { state: 'running', cancelled: false };
  const conclusion = text(value.conclusion);
  const cancelled = conclusion === 'cancelled';
  return { state: conclusion === 'success' ? 'pass' : cancelled || conclusion === 'skipped' || conclusion === 'neutral' ? 'skipped' : 'fail', cancelled };
}

export const parseRuns = (value: unknown): Run[] =>
  list(value).map((r) => {
    const status = stateOf(r);
    return {
      id: Number(r.databaseId),
      title: text(r.displayTitle),
      workflow: text(r.workflowName),
      branch: text(r.headBranch),
      event: text(r.event),
      ...status,
      created: date(r.createdAt),
      finished: status.state === 'running' ? null : date(r.updatedAt),
      attempt: Number(r.attempt) || 1,
      url: link(r.url) ?? '',
    };
  });

export const parseJobs = (value: unknown): RunJob[] =>
  list(obj(value).jobs).map((j) => {
    const status = stateOf(j);
    const wanted = list(j.steps).filter((s) => (status.state === 'running' ? text(s.status) === 'in_progress' : stateOf(s).state === 'fail'));
    return { id: Number(j.databaseId), name: text(j.name) || 'sem nome', ...status, steps: wanted.map((s) => text(s.name)), url: link(j.url) };
  });

/** Log do `gh run view --log-failed`: `job⇥etapa⇥horário texto` em cada linha. Fica o fim de cada etapa, onde está o erro. */
export function parseLog(output: string): LogStep[] {
  const steps = new Map<string, LogStep['lines']>();
  for (const line of output.split(/\r?\n/)) {
    const [, name, ...rest] = line.split('\t');
    if (name === undefined || rest.length === 0) continue;
    const body = rest
      .join('\t')
      .replace(/^\ufeff/, '')
      .replace(/^\d{4}-\d\d-\d\dT[\d:.]+Z ?/, '')
      // eslint-disable-next-line no-control-regex
      .replace(/\x1b\[[0-9;?]*[A-Za-z]/g, '');
    if (/^##\[endgroup\]/.test(body)) continue;
    const lines = steps.get(name) ?? [];
    steps.set(name, lines);
    lines.push({ text: body.replace(/^##\[[a-z]+\]/, ''), error: /^##\[error\]/.test(body) });
  }
  return [...steps].map(([name, lines]) => ({ name, lines: lines.slice(-LOG_LINES), hidden: Math.max(0, lines.length - LOG_LINES) }));
}

/** "3 min 20 s" */
export function durationText(ms: number): string {
  const seconds = Math.max(0, Math.round(ms / 1000));
  const [h, m, s] = [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60, seconds % 60];
  return h > 0 ? `${h} h ${m} min` : m > 0 ? `${m} min${s > 0 ? ` ${s} s` : ''}` : `${s} s`;
}
