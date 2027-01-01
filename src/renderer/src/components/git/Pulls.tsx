import { ArrowLeft, ChevronDown, ChevronRight, CircleCheck, CircleMinus, CircleX, ExternalLink, LoaderCircle, Plus, RefreshCw } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { GitInquiryResult } from '@shared/git/inquiry';
import { checksState, checksText, pullDraft, titleProblem } from '@shared/pulls/draft';
import type { CheckState, HostFailure, Pull, PullCheck, PullChecksResult, PullsView } from '@shared/pulls/types';
import { api } from '../../api';
import { copyText, switchTo } from '../../git';
import { createPull, openPage } from '../../pulls';
import { useStore } from '../../store';
import type { GitPullsView } from '../../store/git-slice';
import { Modal } from '../ui/modal';
import { useAnswer } from './Inquiry';

const CHECKS: Record<CheckState, [JSX.Element, string]> = {
  pass: [<CircleCheck />, 'passou'],
  fail: [<CircleX />, 'falhou'],
  running: [<LoaderCircle />, 'rodando'],
  skipped: [<CircleMinus />, 'pulado'],
};
const REVIEWS = { approved: 'aprovado', changes: 'mudanças pedidas', waiting: 'esperando revisão' };

export function CheckIcon({ state, title }: { state: CheckState; title?: string }): JSX.Element {
  const label = title ?? CHECKS[state][1];
  return (
    <span className={`pull-check ${state}`} role="img" aria-label={label} title={label}>
      {CHECKS[state][0]}
    </span>
  );
}

/** A ferramenta que falta, o login ou o erro do serviço, com o que rodar para resolver. */
export function Failure({ failure }: { failure: HostFailure | { ok: false; message: string } }): JSX.Element {
  const command = 'command' in failure ? failure.command : null;
  return (
    <div className="git-empty" role="alert" data-testid="pulls-failure">
      <p className="field-error">{failure.message}</p>
      {command && (
        <p>
          No terminal: <code>{command}</code>{' '}
          <button className="small" onClick={() => copyText(command)}>
            Copiar
          </button>
        </p>
      )}
    </div>
  );
}

function Checks({ checks }: { checks: PullCheck[] }): JSX.Element {
  if (checks.length === 0) return <p className="git-empty">Nenhum teste neste pull request.</p>;
  return (
    <ul className="pull-checks" aria-label="Testes" data-testid="pull-checks">
      {checks.map((c, i) => (
        <li key={i}>
          <CheckIcon state={c.state} /> {c.name}
          {c.url && (
            <button className="icon" title={`Abrir ${c.name} no navegador`} aria-label={`Abrir ${c.name} no navegador`} onClick={() => openPage(c.url!)}>
              <ExternalLink />
            </button>
          )}
        </li>
      ))}
    </ul>
  );
}

function PullRow({ tabKey, remote, pull }: { tabKey: string; remote: string; pull: Pull }): JSX.Element {
  const panelId = useStore((s) => s.gitPanels[tabKey]!.panelId)!;
  const refs = useStore((s) => s.gitPanels[tabKey]!.snapshot!.refs);
  const current = useStore((s) => s.gitPanels[tabKey]!.snapshot!.status.branch);
  const busy = useStore((s) => !!s.gitPanels[tabKey]!.running);
  const [open, setOpen] = useState(false);
  // O Azure DevOps não manda os testes na lista.
  const asked = useAnswer<PullChecksResult | null>(() => (open && !pull.checks ? api.invoke('pulls:checks', { panelId, remote, id: pull.id }) : Promise.resolve(null)), [open, pull]);
  const checks = pull.checks ?? (asked?.ok ? asked.checks : null);
  const state = checks && checksState(checks);
  const branch = pull.fork ? undefined : (refs.find((r) => r.kind === 'branch' && r.upstream === `${remote}/${pull.source}`) ?? refs.find((r) => r.kind === 'remote' && r.name === `${remote}/${pull.source}`));
  return (
    <li data-testid="pull">
      <button className="pull-head" aria-expanded={open} onClick={() => setOpen(!open)}>
        {open ? <ChevronDown /> : <ChevronRight />}
        <span className="pull-title">
          <strong>{pull.title}</strong> <small>{pull.id}</small>
        </span>
        {pull.draft && <small className="git-ref">rascunho</small>}
        {pull.review && <small className="git-ref">{REVIEWS[pull.review]}</small>}
        {state && checks && <CheckIcon state={state} title={`Testes: ${checksText(checks)}`} />}
        <small className="pull-branches">
          {pull.source} para {pull.target} · {pull.author} · {new Date(pull.created).toLocaleDateString('pt-BR')}
        </small>
      </button>
      {open && (
        <div className="pull-body">
          {checks ? <Checks checks={checks} /> : asked && !asked.ok ? <Failure failure={asked} /> : <p className="git-empty">Lendo os testes…</p>}
          <div className="release-tools">
            <button className="small" onClick={() => openPage(pull.url)}>
              <ExternalLink /> Abrir no navegador
            </button>
            <button className="small" onClick={() => copyText(pull.url)}>
              Copiar endereço
            </button>
            {branch && branch.name !== current && (
              <button className="small" disabled={busy} onClick={() => void switchTo(tabKey, branch)}>
                Trocar para {pull.source}
              </button>
            )}
          </div>
        </div>
      )}
    </li>
  );
}

function NewPull({ tabKey, view, branch, onDone }: { tabKey: string; view: Extract<PullsView, { ok: true }>; branch: string; onDone: (created: boolean) => void }): JSX.Element {
  const panelId = useStore((s) => s.gitPanels[tabKey]!.panelId)!;
  const { refs, status } = useStore((s) => s.gitPanels[tabKey]!.snapshot!);
  const prefix = `${view.remote}/`;
  const targets = refs.flatMap((r) => (r.kind === 'remote' && r.name.startsWith(prefix) ? [r.name.slice(prefix.length)] : []));
  const here = refs.find((r) => r.kind === 'branch' && r.name === branch);
  const isCurrent = status.branch === branch;
  const upstream = here?.upstream ?? null;
  // De um fork, a branch continua indo para ele.
  const sourceRemote = status.remotes.find((r) => upstream?.startsWith(`${r}/`)) ?? (status.remotes.includes('origin') ? 'origin' : view.remote);
  const source = upstream?.startsWith(`${sourceRemote}/`) ? upstream.slice(sourceRemote.length + 1) : branch;
  const sent = upstream ? refs.find((r) => r.kind === 'remote' && r.name === upstream) : undefined;
  const push = !sent || sent.hash !== here?.hash;
  const [target, setTarget] = useState(targets.find((t) => t === view.base && t !== source) ?? targets.find((t) => t !== source) ?? '');
  const [text, setText] = useState<{ title: string; body: string } | null>(null);
  const [draft, setDraft] = useState(false);
  const [sending, setSending] = useState(false);
  const [failure, setFailure] = useState<HostFailure | null>(null);
  const to = refs.find((r) => r.kind === 'remote' && r.name === prefix + target)?.hash;
  const from = here?.hash;
  const commits = useAnswer<GitInquiryResult | null>(() => (to && from ? api.invoke('git:query', { panelId, query: { kind: 'between', from: to, to: from } }) : Promise.resolve(null)), [panelId, from, to]);
  const subjects = commits?.ok ? commits.found.map((c) => c.subject) : [];
  // Até a pessoa escrever, acompanha os commits que vão.
  const { title, body } = text ?? pullDraft(branch, subjects);
  const existing = view.pulls.find((p) => !p.fork && p.source === source && p.target === target);
  const problem = !target
    ? 'Não há outra branch no remoto para receber o pull request. Use Buscar no painel.'
    : existing
      ? `Já existe um pull request aberto de ${source} para ${target}: ${existing.title}.`
      : push && !isCurrent
        ? `${branch} tem commits que não foram enviados. Troque para ela para enviar.`
        : commits?.ok && subjects.length === 0
          ? `${target} já tem todos os commits de ${branch}.`
          : titleProblem(title);
  return (
    <Modal
      testId="pull-form"
      title="Novo pull request"
      subtitle={<small>{view.label}</small>}
      onClose={() => onDone(false)}
      onSubmit={() => {
        if (problem || sending) return;
        setSending(true);
        setFailure(null);
        void createPull(tabKey, { remote: view.remote, sourceRemote, source, target, title, body, draft }, push ? { setUpstream: upstream ? null : sourceRemote } : null).then((found) => {
          setSending(false);
          setFailure(found);
          if (!found) onDone(true);
        });
      }}
    >
      <div className="pull-form">
        <label>
          <span>
            De <strong>{source}</strong> para
          </span>
          <select value={target} aria-label="Branch de destino" onChange={(e) => setTarget(e.target.value)}>
            {targets
              .filter((t) => t !== source || sourceRemote !== view.remote)
              .map((t) => (
                <option key={t}>{t}</option>
              ))}
          </select>
        </label>
        <label>
          Título
          <input autoFocus value={title} onChange={(e) => setText({ title: e.target.value, body })} />
        </label>
        <label>
          Descrição
          <textarea rows={7} value={body} onChange={(e) => setText({ title, body: e.target.value })} />
        </label>
        <label className="pull-draft">
          <input type="checkbox" checked={draft} onChange={(e) => setDraft(e.target.checked)} /> Rascunho <small>ainda não está pronto para revisão</small>
        </label>
        {problem && commits && (
          <p className="field-error" role="alert">
            {problem}
          </p>
        )}
        {failure && <Failure failure={failure} />}
      </div>
      <div className="modal-actions">
        <button type="button" onClick={() => onDone(false)}>
          Cancelar
        </button>
        <button className="primary" disabled={!!problem || sending}>
          {sending ? 'Abrindo…' : push ? `Enviar ${branch} e abrir` : 'Abrir pull request'}
        </button>
      </div>
    </Modal>
  );
}

/** Pull requests do repositório, no lugar do grafo. Aprovar e juntar continuam na página do serviço. */
export function Pulls({ tabKey, view: { create } }: { tabKey: string; view: GitPullsView }): JSX.Element {
  const panelId = useStore((s) => s.gitPanels[tabKey]!.panelId)!;
  const branch = useStore((s) => s.gitPanels[tabKey]!.snapshot!.status.branch);
  const update = useStore((s) => s.updateGit);
  const [remote, setRemote] = useState<string | null>(null);
  const [round, setRound] = useState(0);
  const [reading, setReading] = useState(true);
  const answer = useAnswer<PullsView>(() => {
    setReading(true);
    return api.invoke('pulls:list', { panelId, remote }).finally(() => setReading(false));
  }, [panelId, remote, round]);
  const root = useRef<HTMLElement>(null);
  useEffect(() => root.current?.querySelector('button')?.focus(), []);
  const show = (next: string | null): void => update(tabKey, { view: { kind: 'pulls', create: next } });
  const view = answer?.ok ? answer : null;
  return (
    <section ref={root} className="git-inquiry" aria-label="Pull requests" data-testid="git-pulls">
      <header>
        <button className="small" title="Voltar ao grafo" onClick={() => update(tabKey, { view: null })}>
          <ArrowLeft /> Grafo
        </button>
        <strong>Pull requests{view && ` de ${view.label}`}</strong>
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
        {view && create === null && (
          <button className="small" disabled={!branch} title={branch ? `Abrir um pull request de ${branch}` : 'Troque para uma branch para abrir um pull request'} onClick={() => show(branch)}>
            <Plus /> Novo
          </button>
        )}
      </header>
      {!answer ? (
        <p className="git-empty">Lendo os pull requests…</p>
      ) : !answer.ok ? (
        <Failure failure={answer} />
      ) : (
        <>
          {create !== null && (
            <NewPull
              key={`${answer.remote}/${create}`}
              tabKey={tabKey}
              view={answer}
              branch={create}
              onDone={(created) => {
                show(null);
                if (created) setRound(round + 1);
              }}
            />
          )}
          {answer.pulls.length === 0 ? (
            <p className="git-empty">Nenhum pull request aberto.</p>
          ) : (
            <ul className="pulls" aria-label="Abertos">
              {answer.pulls.map((p) => (
                <PullRow key={p.id} tabKey={tabKey} remote={answer.remote} pull={p} />
              ))}
            </ul>
          )}
        </>
      )}
    </section>
  );
}
