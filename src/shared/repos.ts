export interface RecentRepo {
  path: string;
  name: string;
  /** Onde a pasta dele fica. */
  folder: string;
}
/** `partial`: deu tempo de ler a branch, mas não as alterações. `unknown`: o Git não respondeu. */
export type RecentRepoStatus = { state: 'missing' } | { state: 'unknown' } | { state: 'ok'; branch: string | null; sha: string | null; dirty: boolean; partial: boolean };
