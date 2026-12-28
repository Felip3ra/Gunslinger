import { joinPath, parentPath, type FileEntry, type FileSide, type PathStyle, type SftpEditChange, type TransferItem } from '@shared/sftp';
import type { SaveResult } from '@shared/model';
import { api } from './api';
import { askDialog, confirmDialog, useStore } from './store';

const message = (err: unknown): string => (err instanceof Error ? err.message : String(err));
const panelOf = (key: string) => useStore.getState().sftpPanels[key];
const keyOfPanel = (panelId: string): string | undefined => Object.entries(useStore.getState().sftpPanels).find(([, p]) => p.panelId === panelId)?.[0];

/** O caminho local começa por letra de unidade ou \\ no Windows. */
export function styleOf(side: FileSide, path: string | null): PathStyle {
  return side === 'local' && !(path ?? '').startsWith('/') ? 'win32' : 'posix';
}

export const isFolder = (e: FileEntry): boolean => e.type === 'dir' || !!e.linkToDir;

export function selectedPaths(key: string, side: FileSide): string[] {
  const column = panelOf(key)?.[side];
  if (!column || column.path === null) return [];
  return column.selected.map((name) => joinPath(styleOf(side, column.path), column.path!, name));
}

/** Conecta o painel (ou reconecta) e lista as duas colunas. */
export async function connectSftp(key: string): Promise<void> {
  const s = useStore.getState();
  const tab = s.tabs.find((t) => t.key === key);
  const panel = panelOf(key);
  if (!tab?.sshTarget || !panel || tab.status === 'running') return;
  s.updateTab(key, { status: 'starting', error: null });
  try {
    const { panelId, home } = await api.invoke('sftp:open', { target: tab.sshTarget, panelId: panel.panelId });
    if (!panelOf(key)) return void api.invoke('sftp:close', { panelId });
    s.updateSftp(key, { panelId });
    s.updateTab(key, { status: 'running' });
    await Promise.all([openFirst(key, 'local', panelOf(key)!.local.path, null), openFirst(key, 'remote', panelOf(key)!.remote.path, home)]);
  } catch (err) {
    s.updateTab(key, { status: 'error', error: message(err) });
  }
}

/** Pasta lembrada; se ela não abrir mais, a inicial, com o motivo à vista. */
async function openFirst(key: string, side: FileSide, wanted: string | null, home: string | null): Promise<void> {
  await openFolder(key, side, wanted ?? home, false);
  const error = panelOf(key)?.[side].error;
  if (wanted === null || !error) return;
  await openFolder(key, side, home, false);
  if (panelOf(key)) useStore.getState().updateSftpColumn(key, side, { error: `${wanted}: ${error}` });
}

/** Lista a pasta na coluna; com erro, a coluna fica onde estava e mostra o motivo. */
export async function openFolder(key: string, side: FileSide, path: string | null, remember = true): Promise<void> {
  const panel = panelOf(key);
  if (!panel?.panelId) return;
  const s = useStore.getState();
  s.updateSftpColumn(key, side, { loading: true });
  const result = await api.invoke('sftp:list', { panelId: panel.panelId, side, path }).catch((err) => ({ ok: false as const, error: message(err) }));
  const column = panelOf(key)?.[side];
  if (!column) return;
  if (!result.ok) return s.updateSftpColumn(key, side, { loading: false, error: result.error });
  const moved = column.path !== result.path;
  const names = new Set(result.entries.map((e) => e.name));
  s.updateSftpColumn(key, side, {
    loading: false,
    error: null,
    path: result.path,
    entries: result.entries,
    selected: moved ? [] : column.selected.filter((n) => names.has(n)),
    ...(remember && moved && column.path !== null ? { history: [...column.history.slice(-49), column.path] } : {}),
  });
}

export const refresh = (key: string, side: FileSide): Promise<void> => openFolder(key, side, panelOf(key)?.[side].path ?? null, false);

export async function goBack(key: string, side: FileSide): Promise<void> {
  const history = panelOf(key)?.[side].history ?? [];
  const last = history[history.length - 1];
  if (last === undefined) return;
  useStore.getState().updateSftpColumn(key, side, { history: history.slice(0, -1) });
  await openFolder(key, side, last, false);
}

export async function goUp(key: string, side: FileSide): Promise<void> {
  const path = panelOf(key)?.[side].path;
  const parent = path ? parentPath(styleOf(side, path), path) : null;
  if (parent !== null) await openFolder(key, side, parent);
}

async function report(key: string, side: FileSide, work: Promise<SaveResult>): Promise<boolean> {
  const result = await work.catch((err): SaveResult => ({ ok: false, error: message(err) }));
  if (!result.ok) useStore.getState().pushNotice('error', result.error);
  await refresh(key, side);
  return result.ok;
}

export async function createFolder(key: string, side: FileSide, name: string): Promise<void> {
  const panel = panelOf(key);
  if (panel?.panelId && panel[side].path) await report(key, side, api.invoke('sftp:mkdir', { panelId: panel.panelId, side, dir: panel[side].path!, name }));
}

export async function renameItem(key: string, side: FileSide, path: string, name: string): Promise<void> {
  const panel = panelOf(key);
  if (panel?.panelId) await report(key, side, api.invoke('sftp:rename', { panelId: panel.panelId, side, path, name }));
}

export async function deleteSelected(key: string, side: FileSide): Promise<void> {
  const panel = panelOf(key);
  const paths = selectedPaths(key, side);
  if (!panel?.panelId || paths.length === 0) return;
  let count: number;
  try {
    count = await api.invoke('sftp:count', { panelId: panel.panelId, side, paths });
  } catch (err) {
    return useStore.getState().pushNotice('error', message(err));
  }
  const what = `${count} ${count === 1 ? 'item' : 'itens'}${count > paths.length ? ' (contando o que há dentro das pastas)' : ''}`;
  const text = side === 'local' ? `Mandar ${what} para a Lixeira?` : `Excluir ${what} do servidor? Isso não pode ser desfeito.`;
  if (await confirmDialog('Excluir', text, side === 'local' ? 'Mandar para a Lixeira' : 'Excluir')) await report(key, side, api.invoke('sftp:delete', { panelId: panel.panelId, side, paths }));
}

export async function copyPaths(key: string, side: FileSide): Promise<void> {
  const paths = selectedPaths(key, side);
  if (paths.length > 0) await api.invoke('clipboard:write', { text: paths.join('\n') });
}

/** Leva arquivos e pastas para a pasta aberta do outro lado. */
export async function transfer(key: string, direction: 'upload' | 'download', sources: string[]): Promise<void> {
  const panel = panelOf(key);
  const targetDir = panel?.[direction === 'upload' ? 'remote' : 'local'].path;
  if (!panel?.panelId || sources.length === 0) return;
  const { pushNotice } = useStore.getState();
  if (!targetDir) return pushNotice('warning', 'Escolha a pasta de destino.');
  try {
    const { skipped } = await api.invoke('sftp:start', { panelId: panel.panelId, direction, sources, targetDir });
    if (skipped.length > 0) {
      const shown = skipped.slice(0, 5).map((s) => `${s.name}: ${s.reason}`);
      pushNotice('warning', `Ficaram de fora: ${shown.join('; ')}${skipped.length > shown.length ? `; e mais ${skipped.length - shown.length}` : ''}`);
    }
    // Pastas vazias não geram transferência, mas já foram criadas.
    await refresh(key, direction === 'upload' ? 'remote' : 'local');
  } catch (err) {
    pushNotice('error', message(err));
  }
}

export async function editRemote(key: string, path: string): Promise<void> {
  const panel = panelOf(key);
  if (!panel?.panelId) return;
  const result = await api.invoke('sftp:edit', { panelId: panel.panelId, path }).catch((err): SaveResult => ({ ok: false, error: message(err) }));
  if (!result.ok) useStore.getState().pushNotice('error', result.error);
}

/** true se o painel pode fechar: pergunta quando há transferências ou edições não enviadas. */
export async function confirmCloseSftp(key: string): Promise<boolean> {
  const panelId = panelOf(key)?.panelId;
  if (!panelId) return true;
  const { transfers, edits } = await api.invoke('sftp:busy', { panelId });
  if (transfers === 0 && edits.length === 0) return true;
  const parts = [
    transfers > 0 ? `${transfers} ${transfers === 1 ? 'transferência será cancelada' : 'transferências serão canceladas'}.` : '',
    edits.length > 0 ? `Alterações não enviadas serão perdidas: ${edits.join(', ')}.` : '',
  ];
  return confirmDialog('Fechar SFTP', parts.filter(Boolean).join(' '), 'Fechar');
}

/** Remove o painel do store e do main. */
export function disposeSftp(key: string): void {
  const panel = panelOf(key);
  if (!panel) return;
  useStore.setState((s) => {
    const { [key]: _gone, ...rest } = s.sftpPanels;
    return { sftpPanels: rest, sftpConflicts: s.sftpConflicts.filter((c) => c.panelId !== panel.panelId) };
  });
  if (panel.panelId) void api.invoke('sftp:close', { panelId: panel.panelId }).catch(() => undefined);
}

// ---------- eventos do main ----------

/** Um diálogo por vez: o aviso de edição espera o que estiver aberto. */
let dialogQueue: Promise<void> = Promise.resolve();
function noDialogOpen(): Promise<void> {
  if (!useStore.getState().dialog) return Promise.resolve();
  return new Promise((resolve) => {
    const off = useStore.subscribe((s) => {
      if (s.dialog) return;
      off();
      resolve();
    });
  });
}

async function askEdit(change: SftpEditChange, conflict: boolean): Promise<void> {
  await noDialogOpen();
  const choice = await askDialog({
    title: `Enviar alterações para ${change.hostName}?`,
    message: conflict ? `"${change.name}" também mudou no servidor desde que você o abriu.` : `"${change.name}" foi salvo no editor.`,
    buttons: conflict
      ? [
          { label: 'Cancelar', value: 'cancel' },
          { label: 'Substituir mesmo assim', value: 'overwrite' },
          { label: 'Baixar a versão do servidor', value: 'beside', primary: true },
        ]
      : [
          { label: 'Agora não', value: 'cancel' },
          { label: 'Enviar alterações', value: 'push', primary: true },
        ],
  });
  if (choice !== 'push' && choice !== 'overwrite' && choice !== 'beside') return;
  const result = await api.invoke('sftp:resolveEdit', { editId: change.editId, action: choice }).catch((err) => ({ status: 'error' as const, error: message(err) }));
  const { pushNotice } = useStore.getState();
  if (result.status === 'conflict') return askEdit(change, true);
  if (result.status === 'error') pushNotice('error', `"${change.name}" não foi enviado: ${result.error}`);
  else if (result.status === 'sent') pushNotice('info', `"${change.name}" enviado para ${change.hostName}.`);
  const key = keyOfPanel(change.panelId);
  if (key && result.status === 'sent') await refresh(key, 'remote');
}

const isOpen = (t: TransferItem): boolean => t.status === 'waiting' || t.status === 'running';

export function wireSftpEvents(): void {
  api.on('sftp:state', ({ panelId, connected, message: reason }) => {
    const key = keyOfPanel(panelId);
    if (key && !connected) useStore.getState().updateTab(key, { status: 'exited', error: reason });
  });
  api.on('sftp:transfer', (items) => {
    const key = items[0] && keyOfPanel(items[0].panelId);
    if (!key) return;
    const before = panelOf(key)!.transfers;
    const transfers = { ...before, ...Object.fromEntries(items.map((i) => [i.id, i])) };
    useStore.getState().updateSftp(key, { transfers });
    // Terminou o que havia para um lado: a coluna de destino mostra os arquivos novos.
    for (const [direction, side] of [['upload', 'remote'], ['download', 'local']] as const) {
      const finished = items.some((i) => i.direction === direction && !isOpen(i));
      if (finished && !Object.values(transfers).some((t) => t.direction === direction && isOpen(t))) void refresh(key, side);
    }
  });
  api.on('sftp:conflict', (conflict) => useStore.setState((s) => ({ sftpConflicts: [...s.sftpConflicts, conflict] })));
  api.on('sftp:editChanged', (change) => {
    dialogQueue = dialogQueue.then(() => askEdit(change, change.conflict)).catch(() => undefined);
  });
}
