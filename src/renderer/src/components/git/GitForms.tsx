import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { firstParents } from '@shared/git/ancestors';
import { branchNameProblem, remoteNameProblem, remoteUrlProblem, type GitAction } from '@shared/git/actions';
import { LOCAL_ROW } from '@shared/git/graph';
import { worktreeFolder } from '@shared/git/repos';
import { insertCommand, runGit, shortHash } from '../../git';
import { askReset } from '../../git-history';
import { api } from '../../api';
import { useStore } from '../../store';
import type { GitForm } from '../../store/git-slice';

const close = (tabKey: string): void => useStore.getState().updateGit(tabKey, { form: null });

/** Formulário de uma linha no topo do painel: valida enquanto digita, executa ou só insere o comando. */
function Shell({ tabKey, action, problem, submit, children }: { tabKey: string; action: GitAction | null; problem: string | null; submit: string; children: ReactNode }): JSX.Element {
  const busy = useStore((s) => !!s.gitPanels[tabKey]!.running);
  return (
    <form
      className="git-form"
      data-testid="git-form"
      onSubmit={(e) => {
        e.preventDefault();
        if (action && !problem && !busy) void runGit(tabKey, action).then((r) => r?.ok && close(tabKey));
      }}
      onKeyDown={(e) => e.key === 'Escape' && close(tabKey)}
    >
      {children}
      <button className="primary" disabled={!action || !!problem || busy}>
        {submit}
      </button>
      <button type="button" disabled={!action || !!problem} onClick={() => action && void insertCommand(tabKey, action)}>
        Inserir na linha de comando
      </button>
      <button type="button" onClick={() => close(tabKey)}>
        Cancelar
      </button>
      {problem && (
        <span className="field-error" role="alert">
          {problem}
        </span>
      )}
    </form>
  );
}

function BranchForm({ tabKey, start }: { tabKey: string; start: string | null }): JSX.Element {
  const [name, setName] = useState('');
  const [checkout, setCheckout] = useState(true);
  return (
    <Shell tabKey={tabKey} submit="Criar" action={name ? { type: 'createBranch', name, start, checkout } : null} problem={name ? branchNameProblem(name) : null}>
      <label>
        Nova branch em {start ? shortHash(start) : 'commit atual'}: <input autoFocus value={name} aria-label="Nome da branch" onChange={(e) => setName(e.target.value)} />
      </label>
      <label>
        <input type="checkbox" checked={checkout} onChange={(e) => setCheckout(e.target.checked)} /> Trocar para ela
      </label>
    </Shell>
  );
}

function RenameForm({ tabKey, from, upstream }: { tabKey: string; from: string; upstream: string | null }): JSX.Element {
  const [to, setTo] = useState(from);
  const changed = !!to && to !== from;
  return (
    <Shell tabKey={tabKey} submit="Renomear" action={changed ? { type: 'renameBranch', from, to } : null} problem={changed ? branchNameProblem(to) : null}>
      <label>
        Renomear {from} para: <input autoFocus value={to} aria-label="Novo nome da branch" onChange={(e) => setTo(e.target.value)} />
      </label>
      {upstream && <small>No remoto ela continua como {upstream}.</small>}
    </Shell>
  );
}

function TagForm({ tabKey, start }: { tabKey: string; start: string }): JSX.Element {
  const [name, setName] = useState('');
  const [message, setMessage] = useState('');
  return (
    <Shell tabKey={tabKey} submit="Criar" action={name ? { type: 'createTag', name, start, message: message.trim() || null } : null} problem={name ? (branchNameProblem(name)?.replace('de branch', 'de tag') ?? null) : null}>
      <label>
        Nova tag em {shortHash(start)}: <input autoFocus value={name} aria-label="Nome da tag" onChange={(e) => setName(e.target.value)} />
      </label>
      <label>
        Mensagem (opcional): <input value={message} aria-label="Mensagem da tag" onChange={(e) => setMessage(e.target.value)} />
      </label>
    </Shell>
  );
}

/** `name` null: remoto novo. */
function RemoteForm({ tabKey, name: current }: { tabKey: string; name: string | null }): JSX.Element {
  const [name, setName] = useState(current ?? '');
  const [url, setUrl] = useState('');
  const panelId = useStore((s) => s.gitPanels[tabKey]!.panelId);
  useEffect(() => {
    if (!current || !panelId) return;
    void api.invoke('git:remotes', { panelId }).then((list) => setUrl((typed) => typed || (list.find((r) => r.name === current)?.url ?? '')));
  }, [current, panelId]);
  const problem = (current || !name ? null : remoteNameProblem(name)) ?? (url ? remoteUrlProblem(url) : null);
  return (
    <Shell tabKey={tabKey} submit={current ? 'Alterar' : 'Adicionar'} action={name && url ? { type: current ? 'setRemoteUrl' : 'addRemote', name, url: url.trim() } : null} problem={problem}>
      {current ? (
        <span>Endereço de {current}:</span>
      ) : (
        <label>
          Novo remoto: <input autoFocus value={name} aria-label="Nome do remoto" onChange={(e) => setName(e.target.value)} />
        </label>
      )}
      <label className="git-form-wide">
        {!current && 'Endereço: '}
        <input autoFocus={!!current} value={url} aria-label="Endereço do remoto" onChange={(e) => setUrl(e.target.value)} />
      </label>
    </Shell>
  );
}

function RenameRemoteForm({ tabKey, from }: { tabKey: string; from: string }): JSX.Element {
  const [to, setTo] = useState(from);
  const changed = !!to && to !== from;
  return (
    <Shell tabKey={tabKey} submit="Renomear" action={changed ? { type: 'renameRemote', from, to } : null} problem={changed ? remoteNameProblem(to) : null}>
      <label>
        Renomear remoto {from} para: <input autoFocus value={to} aria-label="Novo nome do remoto" onChange={(e) => setTo(e.target.value)} />
      </label>
    </Shell>
  );
}

function StashForm({ tabKey }: { tabKey: string }): JSX.Element {
  const files = useStore((s) => s.gitPanels[tabKey]!.snapshot!.status.files);
  const fresh = files.filter((f) => f.group === 'untracked').length;
  const [message, setMessage] = useState('');
  const [untracked, setUntracked] = useState(fresh > 0);
  return (
    <Shell tabKey={tabKey} submit="Guardar" action={{ type: 'stashPush', message, untracked }} problem={files.length === 0 ? 'Não há alterações para guardar.' : files.length === fresh && !untracked ? 'Só há arquivos novos: inclua-os para guardar.' : null}>
      <label className="git-form-wide">
        Guardar as alterações como: <input autoFocus value={message} placeholder="Mensagem (opcional)" aria-label="Mensagem do stash" onChange={(e) => setMessage(e.target.value)} />
      </label>
      {fresh > 0 && (
        <label>
          <input type="checkbox" checked={untracked} onChange={(e) => setUntracked(e.target.checked)} /> Incluir arquivos novos ({fresh})
        </label>
      )}
    </Shell>
  );
}

/** `branch` null: cria uma branch nova a partir do commit atual. */
function WorktreeForm({ tabKey, branch }: { tabKey: string; branch: string | null }): JSX.Element {
  const root = useStore((s) => s.gitPanels[tabKey]!.root);
  const head = useStore((s) => s.gitPanels[tabKey]!.snapshot!.status.head);
  const [name, setName] = useState(branch ?? '');
  /** null: a pasta sugerida, que acompanha o nome. */
  const [typed, setTyped] = useState<string | null>(null);
  const path = typed ?? (name ? worktreeFolder(root, name) : '');
  return (
    <Shell tabKey={tabKey} submit="Criar worktree" action={name && path && (branch || head) ? { type: 'addWorktree', path, branch: name, start: branch ? null : head } : null} problem={name && !branch ? branchNameProblem(name) : null}>
      {branch ? (
        <span>Abrir {branch} em outra pasta.</span>
      ) : (
        <label>
          Nova branch: <input autoFocus value={name} aria-label="Nome da branch" onChange={(e) => setName(e.target.value)} />
        </label>
      )}
      <label className="git-form-wide">
        Pasta: <input autoFocus={!!branch} value={path} aria-label="Pasta da worktree" onChange={(e) => setTyped(e.target.value)} />
      </label>
    </Shell>
  );
}

/** Os dois commits podem ser trocados pelo que estiver selecionado no grafo. */
function BisectForm({ tabKey, good: firstGood, bad: firstBad }: { tabKey: string; good: string | null; bad: string | null }): JSX.Element {
  const [good, setGood] = useState(firstGood);
  const [bad, setBad] = useState(firstBad);
  const selected = useStore((s) => s.gitPanels[tabKey]!.selected);
  const commits = useStore((s) => s.gitPanels[tabKey]!.snapshot!.commits);
  const chosen = selected === LOCAL_ROW ? null : selected;
  const side = (label: string, hash: string | null, set: (hash: string) => void): JSX.Element => (
    <span>
      {label}: <strong title={commits.find((c) => c.hash === hash)?.subject}>{hash ? shortHash(hash) : 'escolha no grafo'}</strong>{' '}
      <button type="button" disabled={!chosen || chosen === hash} aria-label={`${label}: usar o commit selecionado`} title="Usar o commit selecionado no grafo" onClick={() => chosen && set(chosen)}>
        Usar o selecionado
      </button>
    </span>
  );
  return (
    <Shell tabKey={tabKey} submit="Começar a busca" action={good && bad ? { type: 'bisectStart', bad, good } : null} problem={good && good === bad ? 'Escolha dois commits diferentes.' : null}>
      <span>Encontrar o commit que trouxe um problema.</span>
      {side('Ainda funcionava em', good, setGood)}
      {side('Já não funciona em', bad, setBad)}
    </Shell>
  );
}

/** `git reset HEAD~N`: aqui só se escolhe quantos; o que fazer com o conteúdo fica na confirmação. */
function GoBackForm({ tabKey }: { tabKey: string }): JSX.Element {
  const { commits, status } = useStore((s) => s.gitPanels[tabKey]!.snapshot)!;
  const busy = useStore((s) => !!s.gitPanels[tabKey]!.running);
  const [typed, setTyped] = useState('1');
  const parents = useMemo(() => firstParents(commits, status.head), [commits, status.head]);
  const count = Number(typed);
  const target = parents[count - 1];
  return (
    <form
      className="git-form"
      data-testid="git-form"
      onSubmit={(e) => {
        e.preventDefault();
        if (!target || busy) return;
        close(tabKey);
        askReset(tabKey, target, count);
      }}
      onKeyDown={(e) => e.key === 'Escape' && close(tabKey)}
    >
      <label>
        Voltar {status.branch} em <input type="number" autoFocus min={1} max={parents.length} value={typed} aria-label="Quantos commits voltar" onFocus={(e) => e.target.select()} onChange={(e) => setTyped(e.target.value)} /> {count === 1 ? 'commit' : 'commits'}
      </label>
      {target && (
        <span>
          até {shortHash(target.hash)} {target.subject}
        </span>
      )}
      <button className="primary" disabled={!target || busy}>
        Continuar…
      </button>
      <button type="button" onClick={() => close(tabKey)}>
        Cancelar
      </button>
      {typed && !target && (
        <span className="field-error" role="alert">
          Escolha de 1 a {parents.length}. Para ir mais longe, use o botão direito no commit.
        </span>
      )}
    </form>
  );
}

export function GitFormBar({ tabKey, form }: { tabKey: string; form: GitForm }): JSX.Element {
  // Outro formulário começa do zero.
  const key = JSON.stringify(form);
  switch (form.kind) {
    case 'branch':
      return <BranchForm key={key} tabKey={tabKey} start={form.start} />;
    case 'renameBranch':
      return <RenameForm key={key} tabKey={tabKey} from={form.from} upstream={form.upstream} />;
    case 'tag':
      return <TagForm key={key} tabKey={tabKey} start={form.start} />;
    case 'remote':
      return <RemoteForm key={key} tabKey={tabKey} name={form.name} />;
    case 'renameRemote':
      return <RenameRemoteForm key={key} tabKey={tabKey} from={form.from} />;
    case 'stash':
      return <StashForm key={key} tabKey={tabKey} />;
    case 'goBack':
      return <GoBackForm key={key} tabKey={tabKey} />;
    case 'worktree':
      return <WorktreeForm key={key} tabKey={tabKey} branch={form.branch} />;
    case 'bisect':
      return <BisectForm key={key} tabKey={tabKey} good={form.good} bad={form.bad} />;
  }
}
