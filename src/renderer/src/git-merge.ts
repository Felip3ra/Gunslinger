import type { EditorState } from '@codemirror/state';
import { hasMarkers, type MergePart, type MergeReadResult } from '@shared/git/merge';
import { LOCAL_ROW } from '@shared/git/graph';
import { api } from './api';
import { errorText, logCommand, refreshGit } from './git';
import { confirmDialog, useStore } from './store';

/** Editor de conflitos: o que está sendo resolvido, fora do React, para voltar ao grafo sem perder nada. */

type Read = Extract<MergeReadResult, { ok: true }>;
export interface MergeSession {
  read: Read;
  parts: MergePart[];
  /** Texto, escolhas e histórico. */
  state: EditorState;
  /** Há algo decidido ou digitado. */
  touched: boolean;
}

const sessions = new Map<string, Map<string, MergeSession>>();

export const mergeSession = (key: string, path: string): MergeSession | undefined => sessions.get(key)?.get(path);
export const unsavedMerges = (key: string): string[] => [...(sessions.get(key) ?? [])].filter(([, s]) => s.touched).map(([path]) => path);

/** O main avisa ao fechar o app: só ele sabe que o app vai fechar. */
function report(key: string): void {
  const panelId = useStore.getState().gitPanels[key]?.panelId;
  if (panelId) void api.invoke('git:mergeUnsaved', { panelId, paths: unsavedMerges(key) }).catch(() => undefined);
}

export function keepMerge(key: string, path: string, session: MergeSession): void {
  const list = sessions.get(key) ?? new Map<string, MergeSession>();
  const before = list.get(path)?.touched ?? false;
  sessions.set(key, list.set(path, session));
  if (before !== session.touched) report(key);
}

export function dropMerge(key: string, path: string): void {
  if (sessions.get(key)?.delete(path)) report(key);
}

export const dropMerges = (key: string): void => void sessions.delete(key);

export const closeMerge = (key: string): void => useStore.getState().updateGit(key, { view: null, selected: LOCAL_ROW, details: null, file: null, diff: null });

export async function readMerge(key: string, path: string): Promise<MergeReadResult> {
  const panelId = useStore.getState().gitPanels[key]?.panelId;
  if (!panelId) return { ok: false, message: 'O painel Git foi fechado.' };
  return api.invoke('git:mergeRead', { panelId, path }).catch((err): MergeReadResult => ({ ok: false, message: errorText(err) }));
}

/** Grava e volta à lista de conflitos. Devolve o motivo se não deu certo; null também quando a pessoa desiste. */
export async function saveMerge(key: string, path: string, { read }: MergeSession, text: string): Promise<{ stale: boolean; message: string } | null> {
  const panelId = useStore.getState().gitPanels[key]?.panelId;
  if (!panelId) return null;
  if (hasMarkers(text, read.sources, read.markerSize) && !(await confirmDialog('Ainda há marcadores de conflito', 'O resultado tem linhas como <<<<<<< ou >>>>>>>. Concluir assim mesmo?', 'Concluir assim mesmo'))) return null;
  const request = { panelId, path, id: read.id, text, format: read.format };
  try {
    let r = await api.invoke('git:mergeSave', request);
    if (!r.ok && r.reason === 'encoding') {
      if (!(await confirmDialog('Mudar a codificação do arquivo', `${r.message} Gravar o arquivo inteiro em UTF-8?`, 'Gravar em UTF-8'))) return null;
      r = await api.invoke('git:mergeSave', { ...request, format: { ...read.format, encoding: 'utf-8' } });
    }
    if (!r.ok) return { stale: r.reason === 'stale', message: r.message };
    logCommand(key, { ok: true, command: r.command, output: `${path} gravado com o resultado do editor de conflitos.`, exitCode: 0 });
    dropMerge(key, path);
    closeMerge(key);
    await refreshGit(key);
    return null;
  } catch (err) {
    return { stale: false, message: errorText(err) };
  }
}
