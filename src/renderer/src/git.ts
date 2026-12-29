import { splitRemoteBranch, type GitAction, type GitPreview } from '@shared/git/actions';
import { LOCAL_ROW } from '@shared/git/graph';
import { parseTyped } from '@shared/git/typed';
import type { GitDiffTarget, GitFile, GitRef, GitRunResult } from '@shared/git/types';
import type { ShellType, UiState } from '@shared/model';
import { api } from './api';
import { containsPane, sharePane } from './layout/layout';
import { askDialog, confirmDialog, groupOf, profileOf, useStore } from './store';
import { dropMerges, flushMerges } from './git-merge';
import type { GitPanel } from './store/git-slice';
import { openTab } from './tabs';
import { terminals } from './terminal/terminal-registry';

const LOG_MAX = 100;
const NAMES_IN_DIALOG = 8;

export const errorText = (err: unknown): string => (err instanceof Error ? err.message : String(err));
const panelOf = (key: string): GitPanel | undefined => useStore.getState().gitPanels[key];
const update = (key: string, patch: Partial<GitPanel>): void => useStore.getState().updateGit(key, patch);
const keyOfPanel = (panelId: string): string | undefined => Object.entries(useStore.getState().gitPanels).find(([, p]) => p.panelId === panelId)?.[0];

let logId = 0;

/** Operações que esperam outra máquina e podem demorar. */
export const isNetwork = (action: GitAction): boolean => (action.type === 'typed' ? ((t) => t.ok && t.command.kind === 'network')(parseTyped(action.text)) : ['fetch', 'pull', 'push', 'pushForce', 'pushTag', 'deleteRemoteBranch', 'updateSubmodules'].includes(action.type));

export const shortHash = (hash: string): string => hash.slice(0, 8);

// ---------- abrir, atualizar e fechar ----------

/** Liga o painel ao repositório da pasta (ou tenta de novo) e lê tudo. */
export async function connectGit(key: string): Promise<void> {
  const panel = panelOf(key);
  if (!panel) return;
  update(key, { problem: null });
  try {
    const r = await api.invoke('git:open', { cwd: panel.root });
    if (!r.ok) return update(key, { problem: { problem: r.problem, message: r.message } });
    // Fechado enquanto abria.
    if (!panelOf(key)) return void api.invoke('git:close', { panelId: r.panelId });
    update(key, { panelId: r.panelId, root: r.root, name: r.name, wslDistro: r.wslDistro });
    useStore.getState().updateTab(key, { cwd: r.root, status: 'running' });
    await refreshGit(key);
  } catch (err) {
    update(key, { problem: { problem: 'error', message: errorText(err) } });
  }
}

/** Leitura em andamento por painel; `again`: algo mudou durante ela. */
const reading = new Map<string, { again: boolean; done: Promise<void> }>();
/** Painéis escondidos que mudaram: são lidos quando aparecerem. */
const stale = new Set<string>();

export function refreshGit(key: string): Promise<void> {
  const current = reading.get(key);
  if (current) {
    current.again = true;
    return current.done;
  }
  const entry = { again: false, done: Promise.resolve() };
  entry.done = (async () => {
    try {
      do {
        entry.again = false;
        await read(key);
      } while (entry.again);
    } finally {
      reading.delete(key);
    }
  })();
  reading.set(key, entry);
  return entry.done;
}

async function read(key: string): Promise<void> {
  const panel = panelOf(key);
  if (!panel?.panelId) return;
  stale.delete(key);
  try {
    const snapshot = await api.invoke('git:snapshot', { panelId: panel.panelId, scope: panel.scope, limit: panel.limit });
    update(key, { snapshot, error: null });
  } catch (err) {
    return update(key, { error: errorText(err) });
  }
  const before = panelOf(key);
  // Outro commit entrou por cima: não é mais o último que se corrige.
  if (before?.amend && before.snapshot?.status.head !== before.amend.head && !before.running) update(key, { amend: null, message: before.amend.draft });
  const now = panelOf(key);
  // O diff de uma alteração local muda junto com o arquivo; o de um commit, nunca.
  const file = now?.file;
  if (!now?.snapshot || file?.kind !== 'local') return;
  if (now.snapshot.status.files.some((f) => f.path === file.path && f.group === file.group)) await loadDiff(key, file, now.diff?.kind === 'text');
  else update(key, { file: null, diff: null });
}

export async function confirmCloseGit(key: string): Promise<boolean> {
  const merges = await flushMerges(key);
  if (merges.length > 0 && !(await confirmDialog('Fechar painel Git', `Não foi possível guardar o rascunho destes arquivos, e o que você resolveu neles será perdido: ${merges.join(', ')}. Os arquivos não mudaram.`, 'Fechar'))) return false;
  if (!panelOf(key)?.running) return true;
  return confirmDialog('Fechar painel Git', 'Há uma operação do Git em andamento. Ela será interrompida.', 'Fechar');
}

export function disposeGit(key: string): void {
  const panel = panelOf(key);
  if (!panel) return;
  useStore.setState((s) => {
    const { [key]: _gone, ...rest } = s.gitPanels;
    return { gitPanels: rest };
  });
  stale.delete(key);
  dropMerges(key);
  if (panel.panelId) void api.invoke('git:close', { panelId: panel.panelId }).catch(() => undefined);
}

function isVisible(key: string): boolean {
  const { groups, activeKey, tabs } = useStore.getState();
  // Um conflito aberto numa aba mostra o estado do painel de onde veio.
  if (tabs.some((t) => t.key === activeKey && t.merge?.panel === key)) return true;
  const group = groupOf(groups, key);
  return !!group && !!activeKey && containsPane(group.root, activeKey);
}

function onRepoChanged(key: string): void {
  if (isVisible(key)) void refreshGit(key);
  else stale.add(key);
}

/** Liga os eventos ao painel. Chamado uma vez na inicialização. */
export function wireGitEvents(): void {
  api.on('git:changed', ({ panelId }) => {
    const key = keyOfPanel(panelId);
    if (key) onRepoChanged(key);
  });
  api.on('git:fetched', ({ panelId, result }) => {
    const key = keyOfPanel(panelId);
    if (!key) return;
    update(key, { autoFetch: result });
    onRepoChanged(key);
    const { news } = result;
    if (news) useStore.getState().pushNotice('info', `${panelOf(key)!.name}: ${news.count === 1 ? '1 commit novo' : `${news.count} commits novos`} em ${news.upstream}.`);
  });
  // Onde não há observação de arquivos (WSL, árvore de trabalho no Linux), a volta à janela atualiza.
  window.addEventListener('focus', () => Object.keys(useStore.getState().gitPanels).forEach(onRepoChanged));
  useStore.subscribe((s, prev) => {
    if (s.activeKey !== prev.activeKey) for (const key of [...stale]) if (isVisible(key)) void refreshGit(key);
    if (s.tabs === prev.tabs || Object.keys(s.gitPanels).length === 0) return;
    // Um comando terminou num terminal ao lado do painel.
    for (const tab of s.tabs) {
      if (tab.commandRunning || !prev.tabs.find((t) => t.key === tab.key)?.commandRunning) continue;
      const group = groupOf(s.groups, tab.key);
      if (group) for (const key of Object.keys(s.gitPanels)) if (containsPane(group.root, key)) onRepoChanged(key);
    }
  });
}

// ---------- seleção ----------

/** `path`: arquivo do commit a mostrar (sem ele, o primeiro). */
export async function selectRow(key: string, id: string, path?: string): Promise<void> {
  const panel = panelOf(key);
  // Na comparação, o diff à mostra não é o do commit selecionado.
  const compared = panel?.file?.kind === 'compare';
  if (panel?.selected === id && panel.details && path) return loadDiff(key, { kind: 'commit', hash: id, path }, false);
  if (!panel || (panel.selected === id && !compared && (id === LOCAL_ROW || panel.details))) return;
  update(key, { selected: id, details: null, file: null, diff: null });
  if (id === LOCAL_ROW || !panel.panelId) return;
  try {
    const details = await api.invoke('git:details', { panelId: panel.panelId, hash: id });
    // Outra linha foi escolhida enquanto lia.
    if (panelOf(key)?.selected !== id) return;
    update(key, { details });
    const file = details.files.find((f) => f.path === path) ?? details.files[0];
    if (file) await loadDiff(key, { kind: 'commit', hash: file.commit ?? id, path: file.path }, false);
  } catch (err) {
    if (panelOf(key)?.selected === id) update(key, { error: errorText(err) });
  }
}

const sameTarget = (a: GitDiffTarget | null, b: GitDiffTarget): boolean => JSON.stringify(a) === JSON.stringify(b);

export async function loadDiff(key: string, target: GitDiffTarget, force: boolean): Promise<void> {
  const panel = panelOf(key);
  if (!panel?.panelId) return;
  // Mesmo arquivo: o diff antigo fica na tela até o novo chegar.
  update(key, sameTarget(panel.file, target) ? {} : { file: target, diff: null });
  const diff = await api.invoke('git:diff', { panelId: panel.panelId, target, force, ignoreSpace: useStore.getState().ui?.gitDiff.ignoreSpace ?? false }).catch((err): { kind: 'error'; message: string } => ({ kind: 'error', message: errorText(err) }));
  const now = panelOf(key);
  if (now && sameTarget(now.file, target)) update(key, { diff });
}

/** Vale para todos os painéis e fica salvo. */
export async function setDiffOptions(key: string, change: Partial<UiState['gitDiff']>): Promise<void> {
  const { ui, setUi } = useStore.getState();
  if (!ui) return;
  const gitDiff = { ...ui.gitDiff, ...change };
  setUi({ ...ui, gitDiff });
  void api.invoke('state:patch', { gitDiff }).catch(() => undefined);
  const { file } = panelOf(key) ?? {};
  if (file && change.ignoreSpace !== undefined) await loadDiff(key, file, false);
}

export function loadMore(key: string): void {
  const panel = panelOf(key);
  if (!panel?.snapshot?.hasMore || reading.has(key)) return;
  update(key, { limit: panel.limit + Math.max(200, Math.floor(panel.limit / 2)) });
  void refreshGit(key);
}

export function setScope(key: string, scope: GitPanel['scope']): void {
  update(key, { scope, limit: 200 });
  void refreshGit(key);
}

// ---------- operações ----------

/** Executa a operação e registra o resultado. Quem chama já confirmou o que precisava. */
export async function runGit(key: string, action: GitAction): Promise<GitRunResult | null> {
  const panel = panelOf(key);
  if (!panel?.panelId || panel.running) return null;
  update(key, { running: { action, since: Date.now() } });
  const result = await api
    .invoke('git:run', { panelId: panel.panelId, action })
    .catch((err): GitRunResult => ({ ok: false, command: '', output: errorText(err), failure: 'git', exitCode: null }));
  const now = panelOf(key);
  if (!now) return result;
  const entry = { ...result, id: ++logId, at: Date.now(), ...(action.type === 'typed' ? { typed: action.text } : {}) };
  const conflict = result.failure === 'conflict';
  // Numa operação interrompida, a faixa de conflitos já diz tudo; o stash não deixa essa marca.
  // O resultado de um comando digitado aparece logo abaixo do campo.
  const quiet = result.ok || (action.type === 'typed' && result.command !== '') || result.failure === 'cancelled' || (conflict && action.type !== 'stashPop' && action.type !== 'stashApply');
  if (conflict) update(key, { selected: LOCAL_ROW, details: null, file: null, diff: null });
  update(key, { running: null, failure: quiet ? null : { action, result }, log: result.command ? [entry, ...now.log].slice(0, LOG_MAX) : now.log });
  await refreshGit(key);
  return result;
}

export function cancelGit(key: string): void {
  const panelId = panelOf(key)?.panelId;
  if (panelId) void api.invoke('git:cancel', { panelId });
}

export const listNames = (paths: string[]): string => [...paths.slice(0, NAMES_IN_DIALOG), ...(paths.length > NAMES_IN_DIALOG ? [`… e mais ${paths.length - NAMES_IN_DIALOG}`] : [])].join('\n');

/** Registro de algo que o painel executou por outro canal. */
export function logCommand(key: string, result: GitRunResult): void {
  const panel = panelOf(key);
  if (panel) update(key, { log: [{ ...result, id: ++logId, at: Date.now() }, ...panel.log].slice(0, LOG_MAX) });
}

/** Descarta alterações não preparadas (versionados) e arquivos novos, depois de confirmar. */
export async function discardFiles(key: string, files: GitFile[]): Promise<void> {
  const panelId = panelOf(key)?.panelId;
  if (!panelId) return;
  const tracked = files.filter((f) => f.group === 'unstaged').map((f) => f.path);
  const fresh = files.filter((f) => f.group === 'untracked' && !f.path.endsWith('/')).map((f) => f.path);
  const actions: GitAction[] = [...(tracked.length > 0 ? [{ type: 'discard' as const, paths: tracked }] : []), ...(fresh.length > 0 ? [{ type: 'trash' as const, paths: fresh }] : [])];
  if (actions.length === 0) return;
  const previews = await Promise.all(actions.map((action) => api.invoke('git:preview', { panelId, action })));
  const parts = actions.map((action, i) => {
    if (action.type === 'discard') return 'As alterações não preparadas destes arquivos serão perdidas e não podem ser recuperadas.';
    return previews[i]!.permanent ? 'Os arquivos novos serão excluídos definitivamente: aqui não há Lixeira.' : 'Os arquivos novos vão para a Lixeira, de onde podem ser recuperados.';
  });
  const commands = previews.map((p) => p.command ?? '(mover para a Lixeira)');
  // Só um comando do Git pode ir para a linha de comando.
  const insertable = actions.length === 1 && previews[0]!.command !== null;
  const choice = await askDialog({
    title: files.length === 1 ? 'Descartar arquivo' : `Descartar ${tracked.length + fresh.length} arquivos`,
    message: parts.join(' '),
    detail: `${listNames([...tracked, ...fresh])}\n\n${commands.join('\n')}`,
    buttons: [
      { label: 'Cancelar', value: 'cancel', focus: true },
      ...(insertable ? [{ label: 'Inserir na linha de comando', value: 'insert' }] : []),
      { label: 'Descartar', value: 'ok', danger: true },
    ],
  });
  if (choice === 'insert') return insertCommand(key, actions[0]!);
  if (choice !== 'ok') return;
  for (const action of actions) if (!(await runGit(key, action))?.ok) return;
}

export async function commit(key: string): Promise<void> {
  const message = panelOf(key)?.message ?? '';
  const result = await runGit(key, { type: 'commit', message });
  // Se a pessoa já começou outra mensagem durante os hooks, ela fica.
  if (result?.ok && panelOf(key)?.message === message) update(key, { message: '' });
}

interface Confirmation {
  title: string;
  message: string | ((preview: GitPreview) => string);
  confirm: string;
}

/** O que `GitPreview.conflicts` diz, com os nomes se forem poucos. */
export const conflictText = (files: readonly string[]): string =>
  files.length === 0 ? 'Não há conflitos.' : `Vai dar conflito em ${files.length === 1 ? files[0] : files.length <= 3 ? files.join(', ') : `${files.length} arquivos`}.`;

/** Mostra o que será executado e o que se perde; só o botão de confirmar executa. */
export async function confirmAction(key: string, action: GitAction, { title, message, confirm }: Confirmation): Promise<GitRunResult | null> {
  const panelId = panelOf(key)?.panelId;
  if (!panelId) return null;
  let preview: GitPreview;
  try {
    preview = await api.invoke('git:preview', { panelId, action });
  } catch (err) {
    // Sem saber o que se perde, não há o que confirmar.
    useStore.getState().pushNotice('error', errorText(err));
    return null;
  }
  const choice = await askDialog({
    title,
    message: typeof message === 'string' ? message : message(preview),
    ...(preview.command ? { detail: preview.command } : {}),
    buttons: [
      { label: 'Cancelar', value: 'cancel', focus: true },
      { label: 'Inserir na linha de comando', value: 'insert' },
      { label: confirm, value: 'ok', danger: true },
    ],
  });
  if (choice === 'insert') await insertCommand(key, action);
  return choice === 'ok' ? runGit(key, action) : null;
}

/** Liga ou desliga a correção do último commit; o rascunho que estava no campo volta ao desligar. */
export async function setAmend(key: string, on: boolean): Promise<void> {
  const panel = panelOf(key);
  if (!panel?.panelId) return;
  if (!on) return update(key, panel.amend ? { amend: null, message: panel.amend.draft } : {});
  const head = panel.snapshot?.status.head;
  if (!head) return;
  // O campo fica travado até a mensagem chegar: ela entraria por cima do que fosse digitado.
  update(key, { amend: { head, draft: panel.message, loading: true }, message: '' });
  try {
    const { message } = await api.invoke('git:details', { panelId: panel.panelId, hash: head });
    const amend = panelOf(key)?.amend;
    if (amend?.loading && amend.head === head) update(key, { amend: { ...amend, loading: false }, message });
  } catch (err) {
    void setAmend(key, false);
    useStore.getState().pushNotice('error', errorText(err));
  }
}

export async function amendCommit(key: string): Promise<void> {
  const panel = panelOf(key);
  if (!panel?.amend) return;
  const { head, draft } = panel.amend;
  const staged = panel.snapshot?.status.files.filter((f) => f.group === 'staged').length ?? 0;
  await confirmAction(key, { type: 'amend', message: panel.message, head }, {
    title: 'Corrigir o último commit',
    message: ({ pushed }) =>
      [
        `O commit ${shortHash(head)} será trocado por um novo, com a mensagem do campo ${staged > 0 ? `e mais ${staged} arquivo(s) preparado(s)` : 'e o mesmo conteúdo'}.`,
        `O antigo ainda pode ser recuperado por um tempo pelo hash (git branch nome ${shortHash(head)}).`,
        pushed ? 'Atenção: ele já está no remoto. Depois será preciso forçar o push, o que afeta quem já baixou o commit.' : '',
      ]
        .filter(Boolean)
        .join(' '),
    confirm: 'Corrigir',
  }).then((r) => {
    // A leitura depois da operação já pode ter desligado a correção.
    if (r?.ok && panelOf(key)?.amend) update(key, { amend: null, message: draft });
  });
}

const lostText = (lost: number | undefined, what: string): string =>
  lost ? `${lost === 1 ? '1 commit só existe' : `${lost} commits só existem`} nesta ${what} e ${lost === 1 ? 'seria perdido' : 'seriam perdidos'}.` : 'Nenhum commit se perde: todos estão em outra branch ou tag.';

/** Exclui uma branch (local ou no remoto) ou uma tag, depois de dizer o que se perde. */
export async function deleteRef(key: string, ref: GitRef): Promise<void> {
  const remotes = panelOf(key)?.snapshot?.status.remotes ?? [];
  const back = `Para recuperar depois: git ${ref.kind === 'tag' ? 'tag' : 'branch'} ${ref.name} ${shortHash(ref.hash)}`;
  if (ref.kind === 'remote') {
    const target = splitRemoteBranch(ref.name, remotes);
    if (!target) return useStore.getState().pushNotice('error', `Não há um remoto configurado para ${ref.name}.`);
    await confirmAction(key, { type: 'deleteRemoteBranch', ...target, hash: ref.hash }, {
      title: 'Excluir branch no remoto',
      message: ({ lost }) => `A branch ${target.name} será excluída em ${target.remote}, para todos que usam esse remoto. ${lostText(lost, 'branch')}`,
      confirm: 'Excluir no remoto',
    });
    return;
  }
  const what = ref.kind === 'tag' ? 'tag' : 'branch';
  await confirmAction(key, { type: ref.kind === 'tag' ? 'deleteTag' : 'deleteBranch', name: ref.name, hash: ref.hash }, {
    title: `Excluir ${what} ${ref.name}`,
    message: ({ lost }) => `${lostText(lost, what)} Só a cópia local é excluída; se ela estiver num remoto, continua lá. ${back}`,
    confirm: 'Excluir',
  });
}

export async function removeRemote(key: string, name: string): Promise<void> {
  await confirmAction(key, { type: 'removeRemote', name }, {
    title: `Remover remoto ${name}`,
    message: `O endereço de ${name} e a lista de branches dele saem deste repositório. Nada é excluído no servidor; para voltar, adicione o remoto e use Buscar.`,
    confirm: 'Remover',
  });
}

export const switchAction = (ref: GitRef): GitAction => ({ type: 'switch', branch: ref.name, remote: ref.kind === 'remote' });

/** Troca para a branch; uma remota que já tem a local correspondente leva à local. */
export async function switchTo(key: string, ref: GitRef): Promise<void> {
  const snapshot = panelOf(key)?.snapshot;
  if (!snapshot || ref.kind === 'tag') return;
  const local = ref.kind === 'remote' ? snapshot.refs.find((r) => r.kind === 'branch' && r.upstream === ref.name) : ref;
  if (local?.name === snapshot.status.branch) return;
  await runGit(key, switchAction(local ?? ref));
}

export async function pull(key: string): Promise<void> {
  const result = await runGit(key, { type: 'pull', mode: 'ff' });
  if (result?.failure !== 'diverged') return;
  const { ahead, behind, upstream } = panelOf(key)?.snapshot?.status ?? {};
  update(key, { failure: null });
  const panelId = panelOf(key)?.panelId;
  const clash = panelId ? (await api.invoke('git:preview', { panelId, action: { type: 'pull', mode: 'merge' } }).catch(() => null))?.conflicts : null;
  const mode = await askDialog({
    title: 'As branches divergiram',
    message: `Sua branch tem ${ahead ?? 0} commit(s) que não estão em ${upstream ?? 'no remoto'}, que tem ${behind ?? 0} commit(s) que você não tem. ${clash ? `${conflictText(clash)} ` : ''}Como juntar?`,
    detail: 'Merge: cria um commit que une os dois lados (git pull --no-rebase).\nRebase: refaz os seus commits por cima dos do remoto, com hashes novos (git pull --rebase).',
    buttons: [
      { label: 'Cancelar', value: 'cancel', focus: true },
      { label: 'Merge', value: 'merge' },
      { label: 'Rebase', value: 'rebase' },
    ],
  });
  if (mode === 'merge' || mode === 'rebase') await runGit(key, { type: 'pull', mode });
}

/** Push como deve ser feito agora: na primeira vez, cria a branch no remoto (pergunta qual, se houver vários). */
export async function pushAction(key: string): Promise<GitAction | null> {
  const status = panelOf(key)?.snapshot?.status;
  if (!status) return null;
  if (status.upstream) return { type: 'push', setUpstream: null };
  if (status.remotes.length <= 1) return { type: 'push', setUpstream: status.remotes[0] ?? null };
  const remote = await askDialog({
    title: 'Enviar para qual remoto?',
    message: `A branch ${status.branch ?? ''} ainda não existe em nenhum remoto. Ela será criada no que você escolher.`,
    buttons: [{ label: 'Cancelar', value: '', focus: true }, ...status.remotes.slice(0, 6).map((r) => ({ label: r, value: r }))],
  });
  return remote ? { type: 'push', setUpstream: remote } : null;
}

// ---------- linha de comando ----------

/** Terminal na raiz do repositório, abaixo do painel: o que já foi aberto ou um novo. */
export async function openCommandLine(key: string): Promise<string | null> {
  const panel = panelOf(key);
  if (!panel) return null;
  const s = useStore.getState();
  const existing = s.tabs.find((t) => t.key === panel.terminalKey && t.status === 'running');
  if (existing) {
    s.activate(existing.key);
    return existing.key;
  }
  const profileId = panel.wslDistro ? s.profiles.find((p) => p.available && p.wslDistro === panel.wslDistro)?.id : undefined;
  // Um terço da altura: o grafo e os arquivos precisam do resto.
  const opening = openTab({ cwd: panel.root, ...(profileId ? { profileId } : {}), splitFrom: { target: key, direction: 'column' } });
  const created = useStore.getState().activeKey;
  const group = groupOf(useStore.getState().groups, key);
  if (created && created !== key && group) useStore.getState().setGroupRoot(group.id, sharePane(group.root, created, 1 / 3));
  const terminalKey = await opening;
  update(key, { terminalKey });
  return terminalKey;
}

/** Executa o que foi digitado no painel, confirmando antes se algo se perde; null se a pessoa desistiu. */
export async function runTyped(key: string, text: string): Promise<'done' | { message: string; terminal: boolean } | null> {
  const panelId = panelOf(key)?.panelId;
  if (!panelId) return null;
  const typed = parseTyped(text);
  if (!typed.ok) return { message: typed.problem, terminal: typed.terminal };
  const { risk, command } = await api.invoke('git:preview', { panelId, action: { type: 'typed', text, confirmed: false } }).catch((err): GitPreview => ({ risk: errorText(err), command: null, permanent: false }));
  if (risk) {
    const choice = await askDialog({
      title: 'Este comando pode apagar algo',
      message: risk,
      ...(command ? { detail: command } : {}),
      buttons: [
        { label: 'Cancelar', value: 'cancel', focus: true },
        { label: 'Executar assim mesmo', value: 'ok', danger: true },
      ],
    });
    if (choice !== 'ok') return null;
  }
  return (await runGit(key, { type: 'typed', text, confirmed: !!risk })) ? 'done' : null;
}

/** Escreve o comando no prompt, sem executar: quem tecla Enter é a pessoa. */
export const insertCommand = (key: string, action: GitAction): Promise<void> => writeInTerminal(key, (panelId, shell) => api.invoke('git:insertable', { panelId, action, shell }));
/** Leva ao prompt o que a pessoa digitou, como está. */
export const typeInTerminal = (key: string, text: string): Promise<void> => writeInTerminal(key, async () => (/^git(\s|$)/.test(text) ? text : `git ${text}`));

async function writeInTerminal(key: string, line: (panelId: string, shell: ShellType) => Promise<string | null>): Promise<void> {
  const panel = panelOf(key);
  if (!panel?.panelId) return;
  const terminalKey = await openCommandLine(key);
  const s = useStore.getState();
  const tab = s.tabs.find((t) => t.key === terminalKey);
  const profile = tab && profileOf(s, tab.profileId);
  if (!tab || !profile) return;
  if (tab.commandRunning) return s.pushNotice('info', 'A linha de comando está ocupada com outro comando.');
  const text = await line(panel.panelId, profile.shellType);
  if (text === null) return s.pushNotice('info', 'Este comando não cabe numa linha com segurança neste shell. Use o botão do painel.');
  await terminals.waitForPrompt(tab.key, profile.shellIntegration);
  terminals.localOnly(() => terminals.paste(tab.key, text));
  terminals.focus(tab.key);
}

export function copyText(text: string): void {
  void api.invoke('clipboard:write', { text });
}
