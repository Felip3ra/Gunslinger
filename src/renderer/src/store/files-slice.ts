import type { StateCreator } from 'zustand';
import type { FileFormat } from '@shared/files';

/** Arquivo de uma aba. O texto fica no editor, fora do estado (ver `files.ts`). */
export interface OpenedFile {
  path: string;
  /** Id no main; null até abrir ou se não deu para abrir. */
  id: string | null;
  format: FileFormat | null;
  /** Por que não abriu. */
  problem: { message: string; missing: boolean } | null;
  dirty: boolean;
  saving: boolean;
  /** Outro programa mudou o arquivo, e aqui há alterações não salvas. */
  outdated: boolean;
  /** Falha ao salvar. */
  failure: string | null;
  /** Muda quando o texto é lido de novo do disco. */
  round: number;
  /** Para onde levar o cursor. */
  goto: { line: number; column: number } | null;
}

/** Arquivos abertos, por chave da aba. */
export interface FilesSlice {
  openFiles: Record<string, OpenedFile>;
  updateFile(key: string, patch: Partial<OpenedFile>): void;
}

export const createFilesSlice: StateCreator<FilesSlice, [], [], FilesSlice> = (set) => ({
  openFiles: {},
  updateFile: (key, patch) => set((s) => (s.openFiles[key] ? { openFiles: { ...s.openFiles, [key]: { ...s.openFiles[key], ...patch } } } : s)),
});
