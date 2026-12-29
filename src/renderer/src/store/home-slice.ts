import type { StateCreator } from 'zustand';
import type { RecentRepo, RecentRepoStatus } from '@shared/repos';

/** Repositórios recentes da tela inicial. */
export interface HomeSlice {
  /** null até a primeira leitura. */
  recentRepos: RecentRepo[] | null;
  /** Por caminho; ausente enquanto o Git responde. */
  repoStatuses: Record<string, RecentRepoStatus>;
}

export const createHomeSlice: StateCreator<HomeSlice, [], [], HomeSlice> = () => ({ recentRepos: null, repoStatuses: {} });
