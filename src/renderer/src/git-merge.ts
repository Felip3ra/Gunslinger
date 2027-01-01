import type { EditorState } from '@codemirror/state';
import type { MergeSolution } from '@shared/git/assist';
import { hasMarkers, type MergeDraft, type MergePart, type MergeReadResult } from '@shared/git/merge';
import type { GitFile } from '@shared/git/types';
import { LOCAL_ROW } from '@shared/git/graph';
import { api } from './api';
import { errorText, logCommand, refreshGit } from './git';
import { confirmDialog, useStore } from './store';
import { closeMergeTab } from './tabs';

/** Editor de conflitos: o que está sendo resolvido, fora do React, para fechar a aba sem perder nada. */

type Read = Extract<MergeReadResult, { ok: true }>;
export interface MergeSession {
  read: Read;
  parts: MergePart[];
  /** Texto, escolhas e histórico. */
  state: EditorState;
  /** O que guardar no disco; null se nada foi decidido nem digitado. */
  draft: () => MergeDraft | null;
  touched: boolean;
}

/** Um trecho maior que isso não é lembrado. */
const REMEMBER_MAX = 200_000;
/** Uma gravação a cada pausa na digitação, e não a cada tecla. */
const SAVE_AFTER_MS = 300;
const sessions = new Map<string, Map<string, MergeSession>>();
const timers = new Map<string, { timer: ReturnType<typeof setTimeout>; save: () => Promise<void> }>();
/** Rascunhos que o disco recusou: só existem na janela. */
const failed = new Set<string>();

const idOf = (key: string, path: string): string => `${key}\n${path}`;
export const mergeSession = (key: string, path: string): MergeSession | undefined => sessions.get(key)?.get(path);

async function store(key: string, path: string, draft: MergeDraft | null): Promise<void> {
  const id = idOf(key, path);
  const panelId = useStore.getState().gitPanels[key]?.panelId;
  const saved = !!panelId && (await api.invoke('git:mergeDraft', { panelId, path, draft }).catch(() => false));
  if (saved || !draft) failed.delete(id);
  else failed.add(id);
}

function cancel(id: string): void {
  clearTimeout(timers.get(id)?.timer);
  timers.delete(id);
}

export function keepMerge(key: string, path: string, session: MergeSession): void {
  const list = sessions.get(key) ?? new Map<string, MergeSession>();
  sessions.set(key, list.set(path, session));
  const id = idOf(key, path);
  cancel(id);
  const save = (): Promise<void> => {
    cancel(id);
    return store(key, path, session.draft());
  };
  timers.set(id, { timer: setTimeout(() => void save(), SAVE_AFTER_MS), save });
}

/** Grava já o que ainda esperava; devolve os arquivos que não foi possível guardar. */
export async function flushMerges(key: string): Promise<string[]> {
  const mine = (id: string): boolean => id.startsWith(`${key}\n`);
  await Promise.all([...timers].filter(([id]) => mine(id)).map(([, t]) => t.save()));
  return [...failed].filter(mine).map((id) => id.slice(key.length + 1));
}

export async function dropMerge(key: string, path: string): Promise<void> {
  cancel(idOf(key, path));
  sessions.get(key)?.delete(path);
  await store(key, path, null);
}

/** O painel fechou: os rascunhos ficam no disco. */
export function dropMerges(key: string): void {
  for (const id of [...timers.keys(), ...failed]) {
    if (!id.startsWith(`${key}\n`)) continue;
    cancel(id);
    failed.delete(id);
  }
  sessions.delete(key);
}

/** Volta ao painel Git, na lista de conflitos. O que foi feito fica guardado. */
export async function closeMerge(key: string, path: string): Promise<void> {
  useStore.getState().updateGit(key, { selected: LOCAL_ROW, details: null, file: null, diff: null });
  await closeMergeTab(key, path);
}

export async function readMerge(key: string, path: string): Promise<MergeReadResult> {
  const panelId = useStore.getState().gitPanels[key]?.panelId;
  if (!panelId) return { ok: false, message: 'O painel Git foi fechado.' };
  return api.invoke('git:mergeRead', { panelId, path }).catch((err): MergeReadResult => ({ ok: false, message: errorText(err) }));
}

/** O arquivo em conflito depois de `path` que também abre no editor, dando a volta na lista. */
export function nextConflictFile(files: readonly GitFile[], path: string): string | null {
  const open = files.filter((f) => f.group === 'conflict' && (f.path === path || (f.sides?.ours && f.sides.theirs))).map((f) => f.path);
  const at = open.indexOf(path);
  const next = open[(at + 1) % open.length];
  return at >= 0 && next !== path ? next! : null;
}

export interface MergeSaved {
  saved: boolean;
  /** null também quando a pessoa desiste. */
  problem: { stale: boolean; message: string } | null;
}
const GAVE_UP: MergeSaved = { saved: false, problem: null };

/** Grava e volta à lista de conflitos. */
export async function saveMerge(key: string, path: string, { read }: MergeSession, text: string, solutions: MergeSolution[]): Promise<MergeSaved> {
  const panelId = useStore.getState().gitPanels[key]?.panelId;
  if (!panelId) return GAVE_UP;
  if (hasMarkers(text, read.sources, read.markerSize) && !(await confirmDialog('Ainda há marcadores de conflito', 'O resultado tem linhas como <<<<<<< ou >>>>>>>. Concluir assim mesmo?', 'Concluir assim mesmo'))) return GAVE_UP;
  const request = { panelId, path, id: read.id, text, format: read.format, solutions: solutions.filter((s) => !hasMarkers(s.text, read.sources, read.markerSize) && [s.ours, s.base, s.theirs, s.text].every((t) => t.length <= REMEMBER_MAX)).slice(0, 1000) };
  try {
    let r = await api.invoke('git:mergeSave', request);
    if (!r.ok && r.reason === 'encoding') {
      if (!(await confirmDialog('Mudar a codificação do arquivo', `${r.message} Gravar o arquivo inteiro em UTF-8?`, 'Gravar em UTF-8'))) return GAVE_UP;
      r = await api.invoke('git:mergeSave', { ...request, format: { ...read.format, encoding: 'utf-8' } });
    }
    if (!r.ok) return { saved: false, problem: { stale: r.reason === 'stale', message: r.message } };
    logCommand(key, { ok: true, command: r.command, output: `${path} gravado com o resultado do editor de conflitos.`, exitCode: 0 });
    await dropMerge(key, path);
    await closeMerge(key, path);
    await refreshGit(key);
    return { saved: true, problem: null };
  } catch (err) {
    return { saved: false, problem: { stale: false, message: errorText(err) } };
  }
}
