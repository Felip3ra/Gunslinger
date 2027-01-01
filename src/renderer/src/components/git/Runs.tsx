import { ArrowLeft, ChevronDown, ChevronRight, ExternalLink, RefreshCw, RotateCw } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { durationText, type Run, type RunJob, type RunJobsResult, type RunLogResult, type RunsView } from '@shared/pulls/runs';
import type { HostFailure } from '@shared/pulls/types';
import { api } from '../../api';
import { copyText, errorText } from '../../git';
import { openPage } from '../../pulls';
import { useStore } from '../../store';
import { useAnswer } from './Inquiry';
import { CheckIcon, Failure } from './Pulls';

/** Enquanto algo roda. O GitHub limita as consultas por hora. */
const REFRESH_MS = 15_000;
const when = new Intl.DateTimeFormat('pt-BR', { dateStyle: 'short', timeStyle: 'short' });
const label = ({ cancelled }: { cancelled: boolean }): { title?: string } => (cancelled ? { title: 'cancelado' } : {});

function Log({ tabKey, remote, job }: { tabKey: string; remote: string; job: RunJob }): JSX.Element {
  const panelId = useStore((s) => s.gitPanels[tabKey]!.panelId)!;
  const log = useAnswer<RunLogResult>(() => api.invoke('runs:log', { panelId, remote, job: job.id }), [job.id]);
  const end = useRef<HTMLPreElement>(null);
  // O erro costuma estar no fim.
  useEffect(() => void end.current?.scrollTo(0, end.current.scrollHeight), [log]);
  if (!log) return <p className="git-empty">Lendo o log…</p>;
  if (!log.ok) return <Failure failure={log} />;
  if (log.steps.length === 0) return <p className="git-empty">O log não tem nada da parte que falhou.</p>;
  return (
    <div data-testid="run-log">
      <button className="small" onClick={() => copyText(log.steps.map((s) => `${s.name}\n${s.lines.map((l) => l.text).join('\n')}`).join('\n\n'))}>
        Copiar o log
      </button>
      {log.steps.map((s, i) => (
        <section key={s.name} aria-label={`Log de ${s.name}`}>
          <strong>{s.name}</strong>
          {s.hidden > 0 && <small> as {s.hidden} linhas anteriores estão na página do GitHub</small>}
          <pre ref={i === log.steps.length - 1 ? end : undefined} className="run-log" tabIndex={0}>
            {s.lines.map((l, n) => (
              <span key={n} className={l.error ? 'field-error' : undefined}>
                {l.text}
                {'\n'}
              </span>
            ))}
          </pre>
        </section>
      ))}
    </div>
  );
}

function JobRow({ tabKey, remote, job }: { tabKey: string; remote: string; job: RunJob }): JSX.Element {
  const [open, setOpen] = useState(false);
  return (
    <li data-testid="run-job">
      <CheckIcon state={job.state} {...label(job)} /> {job.name}
      {job.steps.length > 0 && <small>{job.steps.join(', ')}</small>}
      {job.state === 'fail' && (
        <button className="small" aria-expanded={open} onClick={() => setOpen(!open)}>
          {open ? 'Esconder o log' : 'Ver o que falhou'}
        </button>
      )}
      {job.url && (
        <button className="icon" title={`Abrir ${job.name} no navegador`} aria-label={`Abrir ${job.name} no navegador`} onClick={() => openPage(job.url!)}>
          <ExternalLink />
        </button>
      )}
      {open && <Log tabKey={tabKey} remote={remote} job={job} />}
    </li>
  );
}

function RunRow({ tabKey, remote, run, round, onRerun }: { tabKey: string; remote: string; run: Run; round: number; onRerun: () => void }): JSX.Element {
  const panelId = useStore((s) => s.gitPanels[tabKey]!.panelId)!;
  const [open, setOpen] = useState(false);
  const [asking, setAsking] = useState(false);
  const [failure, setFailure] = useState<HostFailure | null>(null);
  const jobs = useAnswer<RunJobsResult | null>(() => (open ? api.invoke('runs:jobs', { panelId, remote, id: run.id }) : Promise.resolve(null)), [open, run.state, run.attempt, run.state === 'running' ? round : 0]);
  const failed = run.state === 'fail';
  const again = (): void => {
    setAsking(true);
    setFailure(null);
    void api
      .invoke('runs:rerun', { panelId, remote, id: run.id, failed })
      .catch((err): HostFailure => ({ ok: false, problem: 'error', message: errorText(err), command: null }))
      .then((r) => {
        setAsking(false);
        if (r.ok) onRerun();
        else setFailure(r);
      });
  };
  return (
    <li data-testid="run">
      <button className="pull-head" aria-expanded={open} onClick={() => setOpen(!open)}>
        {open ? <ChevronDown /> : <ChevronRight />}
        <span className="pull-title">
          <strong>{run.title}</strong>
        </span>
        <CheckIcon state={run.state} {...label(run)} />
        <small className="pull-branches">
          {run.workflow} · {run.branch} · {when.format(run.created)}
          {run.finished ? ` · ${durationText(run.finished - run.created)}` : ' · rodando'}
          {run.attempt > 1 && ` · tentativa ${run.attempt}`}
        </small>
      </button>
      {open && (
        <div className="pull-body">
          {!jobs ? (
            <p className="git-empty">Lendo…</p>
          ) : !jobs.ok ? (
            <Failure failure={jobs} />
          ) : (
            <ul className="pull-checks run-jobs" aria-label="Partes desta execução">
              {jobs.jobs.map((j) => (
                <JobRow key={j.id} tabKey={tabKey} remote={remote} job={j} />
              ))}
            </ul>
          )}
          {failure && <Failure failure={failure} />}
          <div className="release-tools">
            {run.state !== 'running' && (
              <button className="small" disabled={asking} data-testid="run-again" onClick={again}>
                <RotateCw /> {asking ? 'Pedindo…' : failed ? 'Rodar de novo o que falhou' : 'Rodar tudo de novo'}
              </button>
            )}
            <button className="small" onClick={() => openPage(run.url)}>
              <ExternalLink /> Abrir no navegador
            </button>
          </div>
        </div>
      )}
    </li>
  );
}

/** Execuções do GitHub Actions, no lugar do grafo. Enquanto algo roda, a lista se atualiza sozinha. */
export function Runs({ tabKey }: { tabKey: string }): JSX.Element {
  const panelId = useStore((s) => s.gitPanels[tabKey]!.panelId)!;
  const current = useStore((s) => s.gitPanels[tabKey]!.snapshot!.status.branch);
  const update = useStore((s) => s.updateGit);
  const visible = useStore((s) => s.activeKey === tabKey);
  const [remote, setRemote] = useState<string | null>(null);
  const [mine, setMine] = useState(false);
  const [round, setRound] = useState(0);
  const [reading, setReading] = useState(true);
  const branch = mine ? current : null;
  const answer = useAnswer<RunsView>(() => {
    setReading(true);
    return api.invoke('runs:list', { panelId, remote, branch }).finally(() => setReading(false));
  }, [panelId, remote, branch, round]);
  const view = answer?.ok ? answer : null;
  const active = !!view?.runs.some((r) => r.state === 'running');
  useEffect(() => {
    if (!active || !visible) return;
    const timer = setInterval(() => document.visibilityState === 'visible' && setRound((n) => n + 1), REFRESH_MS);
    return () => clearInterval(timer);
  }, [active, visible]);
  const root = useRef<HTMLElement>(null);
  useEffect(() => root.current?.querySelector('button')?.focus(), []);
  return (
    <section ref={root} className="git-inquiry" aria-label="Testes do GitHub" data-testid="git-runs">
      <header>
        <button className="small" title="Voltar ao grafo" onClick={() => update(tabKey, { view: null })}>
          <ArrowLeft /> Grafo
        </button>
        <strong>Testes{view && ` de ${view.label}`}</strong>
        {view && view.remotes.length > 1 && (
          <select aria-label="Remoto" value={view.remote} onChange={(e) => setRemote(e.target.value)}>
            {view.remotes.map((r) => (
              <option key={r}>{r}</option>
            ))}
          </select>
        )}
        <button className="icon" title="Ler de novo" aria-label="Ler de novo" disabled={reading} onClick={() => setRound(round + 1)}>
          <RefreshCw className={reading ? 'spin' : undefined} />
        </button>
        {current && (
          <label className="git-scope">
            <input type="checkbox" checked={mine} onChange={(e) => setMine(e.target.checked)} /> Só {current}
          </label>
        )}
      </header>
      {!answer ? (
        <p className="git-empty">Lendo as execuções…</p>
      ) : !answer.ok ? (
        <Failure failure={answer} />
      ) : answer.runs.length === 0 ? (
        <p className="git-empty">{branch ? `Nada rodou em ${branch} ainda.` : 'Nada rodou no GitHub Actions deste repositório ainda.'}</p>
      ) : (
        <ul className="pulls" aria-label="Da mais nova à mais antiga">
          {answer.runs.map((r) => (
            <RunRow key={r.id} tabKey={tabKey} remote={answer.remote} run={r} round={round} onRerun={() => setRound(round + 1)} />
          ))}
        </ul>
      )}
    </section>
  );
}
