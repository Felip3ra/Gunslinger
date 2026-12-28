import { ArrowDownToLine, ArrowUpFromLine, Check, CloudAlert, Ellipsis, CloudDownload, GitBranch, PanelLeft, RefreshCw, ScrollText, Search, SquareTerminal, Undo2, X } from 'lucide-react';
import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import type { GitAction } from '@shared/git/actions';
import { LOCAL_ROW } from '@shared/git/graph';
import { MIN_GIT_VERSION } from '@shared/git/types';
import { cancelGit, connectGit, copyText, insertCommand, isNetwork, openCommandLine, pull, pushAction, refreshGit, runGit, setScope, shortHash } from '../../git';
import { push, stashAndRetry, undoLast, UNDO_NAMES } from '../../git-history';
import { askClone, initRepo } from '../../git-repos';
import { openRelease } from '../../release';
import { hasModalOpen, useStore, type Tab } from '../../store';
import type { GitPanel as Panel } from '../../store/git-slice';
import { closeTab } from '../../tabs';
import { ContextMenu, menuAt, type MenuAt } from '../ContextMenu';
import { ActionButton } from './ActionButton';
import { BisectBar } from './BisectBar';
import { BranchList } from './BranchList';
import { CommitGraph } from './CommitGraph';
import { Pulls } from './Pulls';
import { Compare, compareSides } from './Compare';
import { Details } from './Details';
import { DiffView } from './DiffView';
import { GitFormBar } from './GitForms';
import { Inquiry } from './Inquiry';
import { DropdownMenuItem } from '../ui/dropdown-menu';
import { CommandLabel } from './CommandLabel';

/** Traz o CodeMirror: só é carregado quando alguém abre um conflito. */
const MergeEditor = lazy(() => import('./MergeEditor').then((m) => ({ default: m.MergeEditor })));

/** Depois disso, uma operação de rede pode estar esperando uma senha que o painel não pede. */
const HINT_AFTER_MS = 10_000;
const time = new Intl.DateTimeFormat('pt-BR', { timeStyle: 'medium' });
const NAMES: Record<GitAction['type'], string> = {
  stage: 'Preparar arquivos',
  unstage: 'Desfazer preparo',
  discard: 'Descartar alterações',
  ignore: 'Ignorar arquivo',
  trash: 'Mover para a Lixeira',
  commit: 'Commit',
  switch: 'Trocar de branch',
  createBranch: 'Criar branch',
  fetch: 'Buscar no remoto',
  pull: 'Pull',
  push: 'Push',
  stageHunk: 'Preparar trecho',
  unstageHunk: 'Desfazer preparo do trecho',
  discardHunk: 'Descartar trecho',
  amend: 'Corrigir o último commit',
  renameBranch: 'Renomear branch',
  deleteBranch: 'Excluir branch',
  deleteRemoteBranch: 'Excluir branch no remoto',
  createTag: 'Criar tag',
  pushTag: 'Enviar tag',
  deleteTag: 'Excluir tag',
  addRemote: 'Adicionar remoto',
  setRemoteUrl: 'Alterar endereço do remoto',
  renameRemote: 'Renomear remoto',
  removeRemote: 'Remover remoto',
  stashPush: 'Guardar alterações',
  stashApply: 'Aplicar stash',
  stashPop: 'Retirar stash',
  stashDrop: 'Excluir stash',
  takeSide: 'Escolher um lado',
  takeSides: 'Escolher um lado',
  markResolved: 'Marcar como resolvido',
  redoConflict: 'Refazer conflito',
  continueOp: 'Continuar',
  skipOp: 'Pular commit',
  abortOp: 'Abortar',
  merge: 'Merge',
  rebase: 'Rebase',
  reset: 'Levar a branch',
  revert: 'Reverter',
  cherryPick: 'Copiar commits',
  undo: 'Desfazer',
  pushForce: 'Push forçado',
  rewrite: 'Reorganizar commits',
  addWorktree: 'Criar worktree',
  removeWorktree: 'Remover worktree',
  updateSubmodules: 'Atualizar submódulos',
  bisectStart: 'Começar o bisect',
  bisectMark: 'Marcar commit',
  bisectReset: 'Encerrar o bisect',
  clean: 'Limpar arquivos',
};

function Toolbar({ tabKey, panel }: { tabKey: string; panel: Panel }): JSX.Element {
  const { status } = panel.snapshot!;
  const busy = !!panel.running;
  const update = (patch: Partial<Panel>): void => useStore.getState().updateGit(tabKey, patch);
  const [more, setMore] = useState<MenuAt | null>(null);
  const item = (label: string, run: () => void, disabled: boolean, command?: string): JSX.Element => (
    <DropdownMenuItem
      disabled={disabled}
      onSelect={() => {
        setMore(null);
        run();
      }}
    >
      <CommandLabel label={label} command={command} />
    </DropdownMenuItem>
  );
  const noRemote = status.remotes.length === 0 ? 'Nenhum remoto configurado neste repositório' : null;
  const pullReason = noRemote ?? (!status.branch ? 'Não há branch atual' : !status.upstream ? 'Esta branch ainda não acompanha um remoto' : null);
  const pushReason = noRemote ?? (!status.branch ? 'Crie uma branch para enviar estes commits' : !status.head ? 'Ainda não há commits' : null);
  return (
    <div className="git-toolbar" role="toolbar" aria-label="Git">
      <button className="icon" title="Mostrar ou esconder as branches" aria-label="Mostrar ou esconder as branches" onClick={(e) => update({ showBranches: !e.currentTarget.closest('.git-pane')?.querySelector<HTMLElement>('.git-branches')?.offsetParent })}>
        <PanelLeft />
      </button>
      <span className="git-current" title={panel.root} data-testid="git-current">
        <GitBranch />
        <span>{status.branch ?? (status.head ? `${shortHash(status.head)} (sem branch)` : 'sem commits')}</span>
      </span>
      {status.ahead !== null && (
        <span className="git-sync" title={`${status.ahead} commit(s) a enviar, ${status.behind} a receber (desde a última busca)`} data-testid="git-sync">
          ↑{status.ahead} ↓{status.behind}
        </span>
      )}
      <ActionButton tabKey={tabKey} disabled={busy || !!noRemote} title={noRemote ?? `Buscar novidades do remoto, sem mudar sua branch (git fetch)${panel.autoFetch ? `\n${panel.autoFetch.error ? 'A busca automática falhou' : 'Última busca automática'} às ${time.format(panel.autoFetch.at)}${panel.autoFetch.error ? `: ${panel.autoFetch.error}` : ''}` : ''}`} testId="git-fetch" ariaLabel="Buscar" action={() => ({ type: 'fetch' })} onRun={() => void runGit(tabKey, { type: 'fetch' })}>
        {panel.autoFetch?.error ? <CloudAlert className="field-error" /> : <CloudDownload />} <span className="text">Buscar</span>
      </ActionButton>
      <ActionButton tabKey={tabKey} disabled={busy || !!pullReason} title={pullReason ?? `Trazer os commits de ${status.upstream}`} testId="git-pull" ariaLabel="Pull" action={() => ({ type: 'pull', mode: 'ff' })} onRun={() => void pull(tabKey)}>
        <ArrowDownToLine /> <span className="text">Pull</span>
      </ActionButton>
      <ActionButton tabKey={tabKey} disabled={busy || !!pushReason} title={pushReason ?? (status.upstream ? `Enviar para ${status.upstream}` : 'Criar esta branch no remoto e enviar')} testId="git-push" ariaLabel="Push" action={() => pushAction(tabKey)} onRun={() => void push(tabKey)}>
        <ArrowUpFromLine /> <span className="text">Push</span>
      </ActionButton>
      {panel.snapshot!.undo && (
        <button disabled={busy} title={`Voltar ${panel.snapshot!.undo.branch} ao que era antes`} data-testid="git-undo" onClick={() => void undoLast(tabKey)}>
          <Undo2 /> Desfazer {UNDO_NAMES[panel.snapshot!.undo.of]}
        </button>
      )}
      <span className="spacer" />
      <label className="git-scope">
        <input type="checkbox" checked={panel.scope === 'head'} onChange={(e) => setScope(tabKey, e.target.checked ? 'head' : 'all')} /> Só a branch atual
      </label>
      <button className="icon" title="Atualizar: ler o repositório de novo" aria-label="Atualizar" onClick={() => void refreshGit(tabKey)}>
        <RefreshCw />
      </button>
      <button title="Investigar: pesquisar no histórico (git log) e ver o reflog" aria-label="Investigar" aria-pressed={!!panel.view && panel.view.kind !== 'merge' && panel.view.kind !== 'compare' && panel.view.kind !== 'pulls'} data-testid="git-inquire" onClick={() => update({ view: panel.view ? null : { kind: 'search' } })}>
        <Search /> <span className="label">Investigar</span>
      </button>
      <button title="Registro: comandos que o painel executou" aria-label="Registro" aria-pressed={panel.logOpen} data-testid="git-log-toggle" onClick={() => update({ logOpen: !panel.logOpen })}>
        <ScrollText /> <span className="label">Registro</span>
      </button>
      <button title="Linha de comando: terminal na raiz do repositório, para qualquer comando do Git" aria-label="Linha de comando" data-testid="git-command-line" onClick={() => void openCommandLine(tabKey)}>
        <SquareTerminal /> <span className="label">Linha de comando</span>
      </button>
      <button
        title="Mais: pull requests, nova release, limpar arquivos, worktree, bisect e clonar"
        aria-label="Mais"
        aria-haspopup="menu"
        data-testid="git-more"
        onClick={(e) => {
          const box = e.currentTarget.getBoundingClientRect();
          setMore(menuAt({ clientX: box.left, clientY: box.bottom }));
        }}
      >
        <Ellipsis /> <span className="text">Mais</span>
      </button>
      {more && (
        <ContextMenu at={more} onClose={() => setMore(null)} testId="git-more-menu">
          {item('Pull requests…', () => update({ view: { kind: 'pulls', create: null } }), status.remotes.length === 0)}
          {item('Nova release…', () => void openRelease(panel.root), busy || !status.head)}
          {item('Comparar branches…', () => update({ view: { kind: 'compare', ...compareSides(panel.snapshot!) } }), !status.head, 'diff')}
          {item('Limpar arquivos…', () => useStore.setState({ gitClean: { key: tabKey } }), busy)}
          {item('Nova worktree…', () => update({ form: { kind: 'worktree', branch: null } }), busy || !status.head, 'worktree add')}
          {item('Procurar o commit que quebrou…', () => update({ form: { kind: 'bisect', bad: status.head, good: null } }), busy || !status.head || !!status.ongoing || !!panel.snapshot!.bisect, 'bisect')}
          {item('Clonar outro repositório…', () => askClone(), false, 'clone')}
        </ContextMenu>
      )}
    </div>
  );
}

function Running({ tabKey, running }: { tabKey: string; running: NonNullable<Panel['running']> }): JSX.Element {
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    setSlow(false);
    const timer = setTimeout(() => setSlow(true), HINT_AFTER_MS);
    return () => clearTimeout(timer);
  }, [running.since]);
  const { action } = running;
  return (
    <div className="git-notice" role="status" data-testid="git-running">
      <span className="spinner" aria-hidden /> {NAMES[action.type]}…
      <button className="small" onClick={() => cancelGit(tabKey)}>
        Cancelar
      </button>
      {slow && isNetwork(action) && <small>Está demorando. Se o Git estiver esperando uma senha, cancele e use a linha de comando.</small>}
    </div>
  );
}

function adviceFor({ action, result }: NonNullable<Panel['failure']>): string {
  if (result.failure === 'locked') return 'O repositório está em uso por outro programa do Git. Espere ele terminar e tente de novo. O bloqueio (index.lock) não foi removido.';
  if (result.failure === 'dirty') return 'Suas alterações locais impedem esta operação, e nada foi feito. Faça um commit ou guarde-as em um stash.';
  if (result.failure === 'conflict') return 'As alterações conflitam com o que há na pasta. O stash foi mantido na lista; resolva os conflitos e depois exclua-o.';
  if (result.failure !== 'rejected') return '';
  if (action.type === 'pushForce') return 'O remoto mudou desde a última busca, e nada foi enviado. Use Buscar e confira o que há de novo antes de forçar.';
  if (action.type === 'pushTag') return 'O remoto já tem uma tag com esse nome apontando para outro commit.';
  if (action.type === 'deleteRemoteBranch') return 'A branch mudou no remoto desde a última busca. Use Buscar e confira o que ela tem antes de excluir.';
  return 'O remoto tem commits que você ainda não tem. Faça pull e depois push de novo.';
}

function Failure({ tabKey, failure }: { tabKey: string; failure: NonNullable<Panel['failure']> }): JSX.Element {
  const { action, result } = failure;
  const dismiss = (): void => useStore.getState().updateGit(tabKey, { failure: null });
  return (
    <div className="git-notice error" role="alert" data-testid="git-failure">
      <div>
        <strong>{NAMES[action.type]}: não deu certo.</strong> {adviceFor(failure)}
        {result.output && <pre>{result.output}</pre>}
      </div>
      <div className="git-notice-actions">
        {result.failure === 'dirty' && (
          <button className="small" title="Guarda as alterações, inclusive arquivos novos, e repete a operação" onClick={() => void stashAndRetry(tabKey, action, NAMES[action.type])}>
            Guardar e tentar de novo
          </button>
        )}
        {result.command && (
          <button className="small" onClick={() => void insertCommand(tabKey, action)}>
            Inserir na linha de comando
          </button>
        )}
        <button className="small" onClick={dismiss}>
          Fechar
        </button>
      </div>
    </div>
  );
}

function CommandLog({ panel }: { panel: Panel }): JSX.Element {
  return (
    <section className="git-log" aria-label="Registro de comandos" data-testid="git-log">
      {panel.log.length === 0 && <p className="git-empty">Nada executado por este painel ainda.</p>}
      {panel.log.map((e) => (
        <details key={e.id}>
          <summary>
            {e.ok ? <Check className="inline-icon git-ok" role="img" aria-label="Deu certo" /> : <X className="inline-icon field-error" role="img" aria-label="Falhou" />} <time>{time.format(e.at)}</time> <code>{e.command}</code>
            <button
              className="small"
              onClick={(ev) => {
                ev.preventDefault();
                copyText(e.command);
              }}
            >
              Copiar
            </button>
          </summary>
          <pre>{e.output || (e.ok ? 'Concluído, sem mensagens.' : 'Sem mensagens.')}</pre>
        </details>
      ))}
    </section>
  );
}

function Problem({ tabKey, panel }: { tabKey: string; panel: Panel }): JSX.Element {
  const { problem, message } = panel.problem!;
  const unsafe = message.includes('safe.directory');
  const texts = {
    notRepo: ['Esta pasta não é um repositório Git', panel.root],
    noGit: ['O Git não foi encontrado', `Instale o Git ${MIN_GIT_VERSION} ou mais novo e recarregue o ambiente.`],
    oldGit: ['O Git instalado é antigo demais', `Versão encontrada: ${message}. O painel precisa da ${MIN_GIT_VERSION} ou mais nova.`],
    timeout: ['O Git não respondeu a tempo', panel.root],
    error: ['Não foi possível abrir o repositório', message],
  }[problem];
  return (
    <div className="tab-overlay" data-testid="git-problem">
      <p>{texts[0]}</p>
      <small>{texts[1]}</small>
      {/* O Git se recusa a abrir a pasta de outro usuário, e a mensagem diz como liberar. */}
      {unsafe && <pre className="dialog-detail">{message}</pre>}
      <div className="overlay-actions">
        <button className="primary" onClick={() => void connectGit(tabKey)}>
          Tentar de novo
        </button>
        {problem === 'notRepo' && !unsafe && <button onClick={() => void initRepo(tabKey)}>Iniciar repositório aqui…</button>}
        {problem === 'notRepo' && <button onClick={() => askClone(panel.root)}>Clonar…</button>}
        <button onClick={() => void closeTab(tabKey)}>Fechar</button>
      </div>
    </div>
  );
}

/** Painel Git: branches, grafo e o que está selecionado nele. */
export function GitPanel({ tab, active, highlight }: { tab: Tab; active: boolean; highlight: boolean }): JSX.Element | null {
  const panel = useStore((s) => s.gitPanels[tab.key]);
  const ref = useRef<HTMLDivElement>(null);
  const ready = !!panel?.snapshot;
  useEffect(() => {
    if (!active || !ready || hasModalOpen(useStore.getState())) return;
    if (!ref.current?.contains(document.activeElement)) ref.current?.querySelector<HTMLElement>('.git-graph')?.focus();
  }, [active, ready]);
  if (!panel) return null;
  const branches = panel.showBranches === null ? 'auto' : panel.showBranches ? 'on' : 'off';
  return (
    <div
      ref={ref}
      className={`terminal-pane git-pane ${highlight ? 'focused' : ''}`}
      data-testid="git-pane"
      onMouseDown={() => !active && useStore.getState().activate(tab.key)}
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => e.preventDefault()}
    >
      {panel.problem && <Problem tabKey={tab.key} panel={panel} />}
      {!panel.problem && !panel.snapshot && <p className="git-empty">{panel.error ?? 'Lendo o repositório…'}</p>}
      {panel.snapshot && (
        <>
          <Toolbar tabKey={tab.key} panel={panel} />
          {panel.form && <GitFormBar tabKey={tab.key} form={panel.form} />}
          <BisectBar tabKey={tab.key} />
          {panel.running && <Running tabKey={tab.key} running={panel.running} />}
          {panel.failure && <Failure tabKey={tab.key} failure={panel.failure} />}
          {panel.error && (
            <div className="git-notice error" role="alert">
              Não foi possível atualizar: {panel.error}
            </div>
          )}
          {panel.view?.kind === 'merge' ? (
            <Suspense fallback={<p className="git-empty">Abrindo o editor…</p>}>
              <MergeEditor key={panel.view.path} tabKey={tab.key} path={panel.view.path} />
            </Suspense>
          ) : (
            <div className={`git-columns branches-${branches} ${panel.wide ? 'wide' : ''}`}>
              <BranchList tabKey={tab.key} />
              {panel.view?.kind === 'compare' ? <Compare tabKey={tab.key} view={panel.view} /> : panel.view?.kind === 'pulls' ? <Pulls tabKey={tab.key} view={panel.view} /> : panel.view ? <Inquiry tabKey={tab.key} view={panel.view} /> : <CommitGraph tabKey={tab.key} />}
              <div className="git-right">
                {panel.file?.kind !== 'compare' && <Details tabKey={tab.key} local={panel.selected === LOCAL_ROW} />}
                <DiffView tabKey={tab.key} />
              </div>
            </div>
          )}
          {panel.logOpen && <CommandLog panel={panel} />}
        </>
      )}
    </div>
  );
}
