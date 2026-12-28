import { renderNotes, syncNotes } from '@shared/release/notes';
import { newDraft, restoreDraft, selectionOf, type Selection } from '@shared/release/selection';
import type { NoteItem, ReleaseCheck, ReleaseDraft, ReleaseRequest, ReleaseResult, ReleaseRunView, ReleaseView } from '@shared/release/types';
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

function requestOf(view: ReleaseView, draft: ReleaseDraft): ReleaseRequest {
  const { version, files, text } = assemblyOf(view, draft);
  const { opened, selected, target, remote } = draft;
  return { start: view.last ? null : draft.start, opened, selected, version, files, notes: text, target, remote };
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
  const r = await api.invoke('release:view', { cwd, start: start ?? win()!.draft?.start ?? null }).catch((err) => ({ ok: false as const, message: errorText(err) }));
  if (mine !== opening || !win()) return;
  if (!r.ok) return update({ busy: false, error: r.message });
  const { view } = r;
  const saved = win()!.draft ?? view.draft;
  // Outro ponto de partida é outra lista: a seleção recomeça.
  const restored = saved && !(start && saved.start !== start) ? restoreDraft(saved, view) : { draft: { ...newDraft(view), start }, gone: 0 };
  const gone = restored.gone === 0 ? null : `${restored.gone === 1 ? 'Um commit marcado não está' : `${restored.gone} commits marcados não estão`} mais na lista e ${restored.gone === 1 ? 'saiu' : 'saíram'} da release.`;
  update({ busy: false, error: null, view, draft: restored.draft, notice: notice ?? gone });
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
  const used = run.partial && useStore.getState().tabs.some((t) => (t.kind === 'local' || t.kind === 'git') && t.cwd && inside(t.cwd, run.path));
  if (used) update({ notice: 'Feche as abas abertas na pasta da release antes de removê-la.' });
  return used;
}

export async function cancelRelease(run: ReleaseRunView): Promise<void> {
  const w = win();
  if (!w || w.busy || folderInUse(run)) return;
  const done = (kind: string): boolean => run.steps.some((s) => s.kind === kind && s.state === 'done');
  const { folder } = run;
  const work = folder ? [folder.extra > 0 && `${folder.extra} commit(s) feito(s) nela`, folder.dirty > 0 && `${folder.dirty} arquivo(s) com alterações`].filter(Boolean).join(' e ') : '';
  const message = [
    run.partial ? (done('branch') ? `A pasta ${run.path} e a branch ${run.branch} serão apagadas.${work ? ` Isso inclui ${work}, que se perdem.` : ''}` : 'Nada foi criado ainda.') : '',
    done('tag') ? `A tag ${run.tag} também sai; ela não foi enviada.` : '',
    !run.partial && done('version') ? `O commit “Versão ${run.version}” continua em ${run.branch}; para tirá-lo, use o painel Git.` : '',
    'Sua branch e seus arquivos ficam como estão, e a montagem continua salva.',
  ].filter(Boolean).join(' ');
  if (!(await confirmDialog('Cancelar a release', message, 'Cancelar a release'))) return;
  update({ busy: true });
  const r = await api.invoke('release:cancel', { cwd: w.cwd, seen: folder && { head: folder.head, dirty: folder.dirty } }).catch((err): ReleaseResult => ({ ok: false, changed: false, message: errorText(err) }));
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
