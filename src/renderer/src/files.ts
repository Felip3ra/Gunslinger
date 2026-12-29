import type { EditorState, Text } from '@codemirror/state';
import { api } from './api';
import { errorText } from './git';
import { askDialog, confirmDialog, useStore } from './store';
import type { OpenedFile } from './store/files-slice';

/** O texto de cada aba, enquanto ela existir: mudar os painéis de lugar recria a tela do editor. */
interface Session {
  /** Lido do disco; vira `state` quando o editor abre. */
  text: string;
  state: EditorState | null;
  saved: Text | null;
}
const sessions = new Map<string, Session>();
export const fileSession = (key: string): Session | undefined => sessions.get(key);
const fileOf = (key: string): OpenedFile | undefined => useStore.getState().openFiles[key];
const update = (key: string, patch: Partial<OpenedFile>): void => useStore.getState().updateFile(key, patch);

/** Lê (ou relê) o arquivo; o que estava na aba e não foi salvo se perde. */
export async function loadFile(key: string): Promise<void> {
  const file = fileOf(key);
  if (!file) return;
  const r = await api.invoke('files:open', { path: file.path }).catch((err) => ({ ok: false as const, reason: 'error' as const, message: errorText(err) }));
  const now = fileOf(key);
  // Fechada enquanto lia.
  if (!now) return void (r.ok && api.invoke('files:close', { id: r.id }));
  if (now.id) void api.invoke('files:close', { id: now.id });
  if (!r.ok) return update(key, { id: null, problem: { message: r.message, missing: r.reason === 'missing' }, dirty: false, outdated: false });
  const session = sessions.get(key);
  if (session) session.text = r.text;
  else sessions.set(key, { text: r.text, state: null, saved: null });
  update(key, { id: r.id, format: r.format, problem: null, dirty: false, outdated: false, failure: null, round: now.round + 1 });
}

/** Chamado pelo editor a cada mudança. */
export function fileEdited(key: string, state: EditorState): void {
  const session = sessions.get(key);
  const file = fileOf(key);
  if (!session || !file) return;
  session.state = state;
  const dirty = !!session.saved && !state.doc.eq(session.saved);
  if (dirty === file.dirty) return;
  update(key, { dirty });
  if (file.id) void api.invoke('files:dirty', { id: file.id, dirty });
}

/** true se o arquivo ficou salvo. */
export async function saveFile(key: string): Promise<boolean> {
  const session = sessions.get(key);
  const file = fileOf(key);
  if (!session?.state || !file?.id || file.saving) return false;
  const { doc } = session.state;
  const request = { id: file.id, text: doc.toString(), overwrite: false, toUtf8: false };
  update(key, { saving: true, failure: null });
  const attempt = () => api.invoke('files:save', request).catch((err) => ({ ok: false as const, reason: 'error' as const, message: errorText(err) }));
  let r = await attempt();
  while (!r.ok && r.reason !== 'error') {
    const changed = r.reason === 'changed';
    const go = await confirmDialog(changed ? 'O arquivo mudou por fora' : 'Trocar a codificação', changed ? `${r.message} Se você salvar, o que está no disco é substituído pelo que está nesta aba.` : `${r.message} O arquivo pode ser salvo em UTF-8.`, changed ? 'Substituir pelo meu' : 'Salvar em UTF-8');
    if (!go) {
      update(key, { saving: false, outdated: changed || file.outdated });
      return false;
    }
    if (changed) request.overwrite = true;
    else request.toUtf8 = true;
    r = await attempt();
  }
  if (!r.ok) {
    update(key, { saving: false, failure: r.message });
    return false;
  }
  session.saved = doc;
  const now = fileOf(key);
  // Pode ter havido digitação enquanto gravava.
  const dirty = !!session.state && !session.state.doc.eq(doc);
  update(key, { saving: false, outdated: false, dirty, ...(now?.format ? { format: { ...now.format, mixed: false, ...(request.toUtf8 ? { encoding: 'utf-8' } : {}) } } : {}) });
  if (dirty) void api.invoke('files:dirty', { id: file.id, dirty });
  return true;
}

/** De volta à aba ou à janela: relê o que mudou por fora ou avisa, se houver algo não salvo. */
export async function checkFile(key: string): Promise<void> {
  const file = fileOf(key);
  if (!file?.id || file.saving) return;
  const changed = await api.invoke('files:changed', { id: file.id }).catch(() => false);
  const now = fileOf(key);
  if (!changed || !now || now.id !== file.id || now.saving) return;
  if (now.dirty) update(key, { outdated: true });
  else await loadFile(key);
}

/** false se a pessoa desistiu de fechar. */
export async function confirmCloseFile(key: string): Promise<boolean> {
  const file = fileOf(key);
  if (!file?.dirty) return true;
  useStore.getState().activate(key);
  const choice = await askDialog({
    title: 'Fechar o arquivo',
    message: `${file.path.split(/[\\/]/).at(-1)} tem alterações que não foram salvas.`,
    buttons: [
      { label: 'Cancelar', value: 'cancel' },
      { label: 'Não salvar', value: 'discard', danger: true },
      { label: 'Salvar', value: 'save', primary: true },
    ],
  });
  return choice === 'discard' || (choice === 'save' && (await saveFile(key)));
}

export function disposeFile(key: string): void {
  const file = fileOf(key);
  if (!file) return;
  if (file.id) void api.invoke('files:close', { id: file.id });
  sessions.delete(key);
  useStore.setState((s) => ({ openFiles: Object.fromEntries(Object.entries(s.openFiles).filter(([k]) => k !== key)) }));
}
