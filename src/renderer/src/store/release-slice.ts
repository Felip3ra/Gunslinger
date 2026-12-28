import type { StateCreator } from 'zustand';
import type { ReleaseDraft, ReleaseView } from '@shared/release/types';

export const releasePages = ['commits', 'version', 'notes', 'finish'] as const;
export type ReleasePage = (typeof releasePages)[number];

export interface ReleaseWindow {
  cwd: string;
  /** null até a primeira leitura. */
  view: ReleaseView | null;
  draft: ReleaseDraft | null;
  /** Por que não dá para montar aqui. */
  error: string | null;
  /** Aviso do que mudou desde a última vez. */
  notice: string | null;
  page: ReleasePage;
  /** Um pedido ao main está em andamento. */
  busy: boolean;
}

/** Janela "Nova release"; null se fechada. */
export interface ReleaseSlice {
  release: ReleaseWindow | null;
  updateRelease(patch: Partial<ReleaseWindow>): void;
}

export const createReleaseSlice: StateCreator<ReleaseSlice, [], [], ReleaseSlice> = (set) => ({
  release: null,
  updateRelease: (patch) => set((s) => (s.release ? { release: { ...s.release, ...patch } } : s)),
});
