import { renderNotes, syncNotes } from '@shared/release/notes';
import type { GitSource } from '@shared/git/actions';
import { choose, newDraft, pullOf, restoreDraft, selectionOf, unitsOf, type Selection } from '@shared/release/selection';
import type { NoteItem, ReleaseCheck, ReleaseDraft, ReleasePullRequest, ReleaseRequest, ReleaseResult, ReleaseRunView, ReleaseView } from '@shared/release/types';
import { defaultFiles, suggestVersion } from '@shared/release/version';
import { api } from './api';
import { errorText } from './git';
import { inside } from './git-repos';
import { confirmDialog, useStore } from './store';
import { openGitTab, openTab } from './tabs';

const SAVE_DELAY_MS = 400;
let saveTimer: ReturnType<typeof setTimeout> | null = null;
/** Muda a cada abertura: a resposta de uma janela já fechada é ignorada. */
let opening = 0;

const win = () => useStore.getState().release;
const update = (patch: Parameters<ReturnType<typeof useStore.getState>['updateRelease']>[0]): void => useStore.getState().updateRelease(patch);

// ---------- o que a montagem significa agora ----------

export interface Assembly {
  selection: Selection;
  version: string;
  suggested: string;
  files: string[];
  notes: NoteItem[];
  text: string;
}

export function assemblyOf(view: ReleaseView, draft: ReleaseDraft): Assembly {
  const selection = selectionOf(view.commits, draft.opened, draft.selected);
  const suggested = suggestVersion(view.last, selection.included, view.files);
  const known = new Set(view.files.map((f) => f.path));
  const notes = syncNotes(draft.notes, selection.included);
  return { selection, suggested, version: draft.version ?? suggested, files: (draft.files ?? defaultFiles(view.files)).filter((f) => known.has(f)), notes, text: renderNotes(draft.intro, notes, selection.included) };
}

export const pullOfDraft = (view: ReleaseView, draft: ReleaseDraft): ReleasePullRequest => {
  const { version, text } = assemblyOf(view, draft);
  return pullOf(draft.pull, { version, notes: text, branches: view.remoteBranches[draft.remote ?? ''] ?? [], branch: view.branch });
};

function requestOf(view: ReleaseView, draft: ReleaseDraft): ReleaseRequest {
  const { version, files, text } = assemblyOf(view, draft);
  const { source, opened, selected, target, remote } = draft;
  return { branch: view.branch, start: view.last ? null : draft.start, source, opened, selected, version, files, notes: text, target, remote, pull: target === 'pull' ? pullOfDraft(view, draft) : null };
}

// ---------- abrir, salvar e fechar ----------

/** Sem `cwd`, o repositório da aba ativa. */
export async function openRelease(cwd?: string): Promise<void> {
  const s = useStore.getState();
  const tab = s.tabs.find((t) => t.key === s.activeKey);
  const folder = cwd ?? (tab?.kind === 'local' || tab?.kind === 'git' ? tab.cwd : null);
  if (!folder) return s.pushNotice('info', 'Abra um terminal ou o painel Git na pasta do repositório para montar uma release.');
  opening++;
  useStore.setState({ release: { cwd: folder, view: null, draft: null, error: null, notice: null, page: 'commits', busy: false } });
  await reload();
}

/** Lê o repositório de novo, mantendo a montagem. */
export async function reload(start: string | null = null, notice: string | null = null): Promise<void> {
  const mine = opening;
  const cwd = win()?.cwd;
  if (!cwd) return;
  update({ busy: true });
  const r = await api.invoke('release:view', { cwd, start: start ?? win()!.draft?.start ?? null, source: win()!.draft?.source, branch: win()!.draft?.branch }).catch((err) => ({ ok: false as const, message: errorText(err) }));
  if (mine !== opening || !win()) return;
  if (!r.ok) return update({ busy: false, error: r.message });
  const { view } = r;
  const saved = win()!.draft ?? view.draft;
  // Com a release em andamento, a lista já não tem o que ela levou: a montagem fica guardada como estava.
  if (view.run && saved) return update({ busy: false, error: null, view, draft: saved, notice });
  // Outro ponto de partida é outra lista: a seleção recomeça.
  const restored = saved && !(start && saved.start !== start) ? restoreDraft(saved, view) : { draft: { ...newDraft(view), start }, gone: 0 };
  const gonePlace = saved?.branch && saved.branch !== view.branch ? `A branch ${saved.branch} não existe mais. A release voltou para ${view.branch}, que está aberta.` : null;
  const lost = saved?.source && !view.source ? `A branch ${saved.source.name} não está mais disponível, e os commits dela saíram da lista.` : null;
  const gone = restored.gone === 0 ? null : `${restored.gone === 1 ? 'Um commit marcado não está' : `${restored.gone} commits marcados não estão`} mais na lista e ${restored.gone === 1 ? 'saiu' : 'saíram'} da release.`;
  update({ busy: false, error: null, view, draft: { ...restored.draft, source: view.source, branch: gonePlace ? null : restored.draft.branch }, notice: notice ?? gonePlace ?? lost ?? gone });
}

export function closeRelease(): void {
  flush();
  opening++;
  useStore.setState({ release: null });
}

function flush(): void {
  if (!saveTimer) return;
  clearTimeout(saveTimer);
  saveTimer = null;
  const w = win();
  if (w?.draft && !w.view?.run) void api.invoke('release:save', { cwd: w.cwd, draft: w.draft }).catch((err) => useStore.getState().pushNotice('error', errorText(err)));
}

export function changeDraft(next: ReleaseDraft): void {
  update({ draft: next, notice: null });
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = setTimeout(flush, SAVE_DELAY_MS);
}

/** Troca a branch que será lançada. É outra lista: a seleção recomeça; versão, notas escritas e destino ficam. */
export async function releaseFrom(branch: string): Promise<void> {
  const w = win();
  if (!w?.draft || w.busy) return;
  update({ draft: { ...w.draft, branch, source: null, start: null, opened: [], selected: [], left: [] } });
  await reload();
  const now = win();
  if (now?.draft && !now.error) {
    const { notice } = now;
    changeDraft(now.draft);
    update({ notice });
  }
}

/** Traz para a lista, já marcados, os commits que só existem em outra branch; null tira os que vieram. */
export async function bringFrom(source: GitSource | null): Promise<void> {
  const w = win();
  if (!w?.draft || w.busy) return;
  const units = (view: ReleaseView, draft: ReleaseDraft) => unitsOf(view.commits.filter((c) => c.incoming), draft.opened).map((c) => c.hash);
  // Os da branch anterior saem por escolha da pessoa, e não porque sumiram.
  const before = new Set(w.view ? units(w.view, w.draft) : []);
  update({ draft: { ...w.draft, source, selected: w.draft.selected.filter((h) => !before.has(h)), left: w.draft.left.filter((h) => !before.has(h)) } });
  await reload();
  const now = win();
  if (now?.view && now.draft && !now.error) {
    const { notice } = now;
    changeDraft(choose(now.draft, now.view.commits, units(now.view, now.draft), true));
    update({ notice });
  }
}

/** Sem versão anterior: o que conta como já lançado. */
export async function startFrom(hash: string | null): Promise<void> {
  const w = win();
  if (!w?.view || !w.draft) return;
  if (hash) {
    await reload(hash);
    const draft = win()?.draft;
    if (draft) changeDraft(draft);
    return;
  }
  // Desde o primeiro: a montagem salva não pode trazer o ponto antigo de volta.
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = null;
  await api.invoke('release:save', { cwd: w.cwd, draft: null });
  update({ draft: null });
  await reload();
}

export async function discardDraft(): Promise<void> {
  if (!win() || !(await confirmDialog('Descartar a montagem', 'A seleção, a versão e as notas voltam ao começo. O repositório não muda.', 'Descartar'))) return;
  update({ page: 'commits' });
  await startFrom(null);
}

// ---------- conferir e executar ----------

export async function checkRelease(): Promise<ReleaseCheck | { error: string }> {
  const { cwd, view, draft } = win()!;
  return api.invoke('release:check', { cwd, request: requestOf(view!, draft!) }).catch((err) => ({ error: errorText(err) }));
}

export async function startRelease(check: ReleaseCheck): Promise<void> {
  const w = win();
  if (!w?.view || !w.draft || w.busy) return;
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = null;
  await perform(() => api.invoke('release:start', { cwd: w.cwd, request: requestOf(w.view!, w.draft!), draft: w.draft!, seen: check.seen }));
}

export async function resumeRelease(run: ReleaseRunView, publish: boolean): Promise<void> {
  const w = win();
  if (w && !w.busy) await perform(() => api.invoke('release:resume', { cwd: w.cwd, publish, head: run.folder?.head ?? null }));
}

export async function sendAsPull(pull: ReleasePullRequest): Promise<void> {
  const w = win();
  if (w && !w.busy) await perform(() => api.invoke('release:toPull', { cwd: w.cwd, pull }));
}

/** Executa e mostra o resultado; com a janela fechada, avisa. */
async function perform(work: () => Promise<ReleaseResult>): Promise<void> {
  const mine = opening;
  update({ busy: true, notice: null });
  const r = await work().catch((err): ReleaseResult => ({ ok: false, changed: false, message: errorText(err) }));
  if (mine !== opening) return useStore.getState().pushNotice(r.ok ? 'info' : 'error', r.ok ? 'A release avançou. Abra Nova release para ver como está.' : `A release parou: ${r.message.split('\n')[0]}`);
  // A falha de uma etapa aparece ao lado dela; o resto, no topo.
  await reload(null, r.ok || !r.changed ? null : r.message);
  if (!r.ok && !win()?.view?.run && !r.changed) update({ notice: r.message });
}

export const stopRelease = (): void => void api.invoke('release:stop', { cwd: win()!.cwd });

/** Uma aba na pasta a mantém em uso: no Windows, a remoção pararia no meio. */
function folderInUse(run: ReleaseRunView): boolean {
  const used = (run.partial || run.apart) && useStore.getState().tabs.some((t) => (t.kind === 'local' || t.kind === 'git') && t.cwd && inside(t.cwd, run.path));
  if (used) update({ notice: 'Feche as abas abertas na pasta da release antes de removê-la.' });
  return used;
}

export async function cancelRelease(run: ReleaseRunView): Promise<void> {
  const w = win();
  if (!w || w.busy || folderInUse(run)) return;
  const done = (kind: string): boolean => run.steps.some((s) => s.kind === kind && s.state === 'done');
  const { folder, merge } = run;
  const joined = run.source?.name;
  const undone = merge?.undo === 'abort' || merge?.undo === 'reset';
  const work = folder ? [folder.extra > 0 && `${folder.extra} commit(s) feito(s) nela`, folder.dirty > 0 && `${folder.dirty} arquivo(s) com alterações`].filter(Boolean).join(' e ') : '';
  const own = run.partial || !!run.pull;
  const from = run.pull?.from;
  const kept = !own && (merge ? merge.undo === 'kept' : done('merge'));
  const message = [
    own ? (done('branch') ? `${folder ? `A pasta ${run.path} e a branch ${run.branch} serão apagadas` : `A branch ${run.branch} será apagada`} deste computador.${work ? ` Isso inclui ${work}, que se perdem.` : ''}` : 'Nada foi criado ainda.') : '',
    from ? `O que a release fez em ${from} continua lá.` : '',
    done('send') ? `Em ${run.remote}, a branch ${run.branch}${run.pull?.id ? ` e o pull request ${run.pull.id} continuam` : ' continua'}: feche ou exclua na página do repositório.` : '',
    run.apart && !own && folder ? `A pasta ${run.path} será apagada; a branch ${run.branch} continua.${folder.dirty > 0 && merge?.undo !== 'abort' ? ` Isso inclui ${work}, que se perdem.` : ''}` : '',
    done('tag') ? `A tag ${run.tag} também sai; ela não foi enviada.` : '',
    merge?.undo === 'abort' ? `O merge de ${joined} é cancelado, com o que já foi resolvido nos conflitos, e ${run.branch} volta para antes dele.` : '',
    merge?.undo === 'reset' ? `${run.branch} volta para antes do merge de ${joined}${done('version') ? `, sem o commit “Versão ${run.version}”` : ''}.` : '',
    kept ? `O merge de ${joined} continua em ${run.branch}, porque há outros commits depois dele ou ele já está em um remoto.` : '',
    !own && !undone && done('version') ? `O commit “Versão ${run.version}” continua em ${run.branch}; para tirá-lo, use o painel Git.` : '',
    undone ? 'Suas alterações locais ficam como estão, e a montagem continua salva.' : 'Sua branch e seus arquivos ficam como estão, e a montagem continua salva.',
  ].filter(Boolean).join(' ');
  if (!(await confirmDialog('Cancelar a release', message, 'Cancelar a release'))) return;
  update({ busy: true });
  const r = await api.invoke('release:cancel', { cwd: w.cwd, seen: folder && { head: folder.head, dirty: folder.dirty }, merge }).catch((err): ReleaseResult => ({ ok: false, changed: false, message: errorText(err) }));
  await reload(null, r.ok ? null : r.message);
}

export async function finishRelease(run: ReleaseRunView, removeFolder: boolean): Promise<void> {
  const w = win();
  if (!w || w.busy || (removeFolder && folderInUse(run))) return;
  update({ busy: true });
  const r = await api.invoke('release:finish', { cwd: w.cwd, removeFolder }).catch((err): ReleaseResult => ({ ok: false, changed: false, message: errorText(err) }));
  if (r.ok) closeRelease();
  else await reload(null, r.message);
}

// ---------- atalhos para fora da janela ----------

export function resolveConflict(run: ReleaseRunView): void {
  closeRelease();
  const s = useStore.getState();
  const open = s.tabs.find((t) => t.kind === 'git' && t.cwd && inside(t.cwd, run.path));
  if (open) s.activate(open.key);
  else void openGitTab(run.path);
}

export function openFolderTerminal(run: ReleaseRunView): void {
  closeRelease();
  void openTab({ cwd: run.path });
}

export async function saveNotes(run: ReleaseRunView): Promise<void> {
  await api.invoke('release:saveNotes', { cwd: win()!.cwd, version: run.version, text: run.notes }).catch((err) => update({ notice: errorText(err) }));
}

/** Chamado uma vez na inicialização. */
export function wireReleaseEvents(): void {
  api.on('release:progress', ({ root, run }) => {
    const view = win()?.view;
    if (view?.root === root) update({ view: { ...view, run } });
  });
}
