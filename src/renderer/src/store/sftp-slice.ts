import type { StateCreator } from 'zustand';
import type { FileEntry, FileSide, SftpConflict, SortKey, TransferItem } from '@shared/sftp';

export interface SftpColumn {
  /** null até a primeira listagem. */
  path: string | null;
  entries: FileEntry[];
  error: string | null;
  loading: boolean;
  /** Pastas visitadas, para "Voltar". */
  history: string[];
  /** Nomes selecionados. */
  selected: string[];
  sort: SortKey;
  descending: boolean;
}

export interface SftpPanel {
  /** Id no main; null até conectar pela primeira vez. */
  panelId: string | null;
  local: SftpColumn;
  remote: SftpColumn;
  showHidden: boolean;
  transfers: Record<string, TransferItem>;
}

export interface SftpPermissionsRequest {
  tabKey: string;
  paths: string[];
  mode: number;
  hasDirs: boolean;
}

/** Painéis SFTP, por chave da aba. */
export interface SftpSlice {
  sftpPanels: Record<string, SftpPanel>;
  sftpConflicts: SftpConflict[];
  sftpPermissions: SftpPermissionsRequest | null;
  updateSftp(key: string, patch: Partial<SftpPanel>): void;
  updateSftpColumn(key: string, side: FileSide, patch: Partial<SftpColumn>): void;
}

const column = (path: string | null): SftpColumn => ({ path, entries: [], error: null, loading: false, history: [], selected: [], sort: 'name', descending: false });

export function newSftpPanel(localPath: string | null, remotePath: string | null): SftpPanel {
  return { panelId: null, local: column(localPath), remote: column(remotePath), showHidden: false, transfers: {} };
}

export const createSftpSlice: StateCreator<SftpSlice, [], [], SftpSlice> = (set) => ({
  sftpPanels: {},
  sftpConflicts: [],
  sftpPermissions: null,
  updateSftp: (key, patch) =>
    set((s) => {
      const panel = s.sftpPanels[key];
      return panel ? { sftpPanels: { ...s.sftpPanels, [key]: { ...panel, ...patch } } } : s;
    }),
  updateSftpColumn: (key, side, patch) =>
    set((s) => {
      const panel = s.sftpPanels[key];
      return panel ? { sftpPanels: { ...s.sftpPanels, [key]: { ...panel, [side]: { ...panel[side], ...patch } } } } : s;
    }),
});
