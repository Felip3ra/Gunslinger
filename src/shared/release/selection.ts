import type { ReleaseCommit, ReleaseDraft, ReleaseView, ReleasePullDraft, ReleasePullRequest } from './types';

/** O que pode ser marcado: um merge vale por um item até ser aberto; aberto, valem os commits dele. */
export function unitsOf(commits: readonly ReleaseCommit[], opened: readonly string[]): ReleaseCommit[] {
  return commits.flatMap((c) => (c.children && c.children.length > 0 && opened.includes(c.hash) ? c.children : [c]));
}

export interface Selection {
  /** Na ordem do histórico. */
  included: ReleaseCommit[];
  left: ReleaseCommit[];
  /** Algo ficou de fora: a release precisa de um histórico próprio. */
  partial: boolean;
}

export function selectionOf(commits: readonly ReleaseCommit[], opened: readonly string[], selected: readonly string[]): Selection {
  const chosen = new Set(selected);
  const units = unitsOf(commits, opened);
  const left = units.filter((c) => !chosen.has(c.hash));
  return { included: units.filter((c) => chosen.has(c.hash)), left, partial: left.length > 0 };
}

/** null se dá para continuar com esta seleção. */
export function selectionProblem({ included, partial }: Selection, view: Pick<ReleaseView, 'last' | 'commits' | 'truncated'>, start: string | null): string | null {
  if (view.commits.length === 0) return 'Não há commits novos desde a última versão.';
  if (included.length === 0) return 'Marque ao menos um commit.';
  if (!partial) return null;
  if (view.truncated) return 'Há commits mais antigos que os mostrados, e deixar algum de fora exigiria ver todos. Inclua todos ou lance antes uma versão com eles.';
  // Sem versão nem ponto de partida, a release nasce no primeiro commit.
  if (!view.last && !start && included[0] !== view.commits[0]) return 'O primeiro commit precisa entrar. Para deixá-lo de fora, escolha outro ponto de partida.';
  return null;
}

export interface Related {
  commit: ReleaseCommit;
  /** Commit anterior que ficou de fora e mexe nos mesmos arquivos. */
  missing: ReleaseCommit;
  files: string[];
}

/** Commits que entram e podem depender de um anterior que ficou. */
export function relatedCommits(commits: readonly ReleaseCommit[], opened: readonly string[], selected: readonly string[]): Related[] {
  const chosen = new Set(selected);
  const found: Related[] = [];
  const left: ReleaseCommit[] = [];
  for (const commit of unitsOf(commits, opened)) {
    if (!chosen.has(commit.hash)) {
      left.push(commit);
      continue;
    }
    const own = new Set(commit.files);
    for (const missing of left) {
      const files = missing.files.filter((f) => own.has(f));
      if (files.length > 0) found.push({ commit, missing, files });
    }
  }
  return found;
}

export const NO_PULL: ReleasePullDraft = { base: null, title: null, body: null };

/** Para onde e com que texto a release vai, enquanto a pessoa não mudar. */
export function pullOf(draft: ReleasePullDraft, { version, notes, branches, branch }: { version: string; notes: string; branches: readonly string[]; branch: string | null }): ReleasePullRequest {
  // A principal; quem lança de outra branch quer chegar nela.
  const base = ['main', 'master'].find((b) => branches.includes(b)) ?? branches.find((b) => b === branch) ?? branches[0] ?? '';
  return { base: draft.base !== null && branches.includes(draft.base) ? draft.base : base, title: draft.title ?? `Versão ${version}`, body: draft.body ?? notes };
}

export const newDraft = (view: Pick<ReleaseView, 'commits' | 'remotes'>): ReleaseDraft => ({
  branch: null,
  start: null,
  source: null,
  opened: [],
  selected: view.commits.map((c) => c.hash),
  left: [],
  version: null,
  files: null,
  intro: '',
  notes: [],
  target: 'prepare',
  remote: view.remotes.includes('origin') ? 'origin' : (view.remotes[0] ?? null),
  pull: NO_PULL,
});

/** Leva a montagem salva para o histórico atual; `gone` conta os commits marcados que sumiram. */
export function restoreDraft(draft: ReleaseDraft, view: Pick<ReleaseView, 'commits' | 'remotes'>): { draft: ReleaseDraft; gone: number } {
  const merges = new Set(view.commits.filter((c) => c.children?.length).map((c) => c.hash));
  const opened = draft.opened.filter((h) => merges.has(h));
  const units = unitsOf(view.commits, opened).map((c) => c.hash);
  const [selected, left] = [new Set(draft.selected), new Set(draft.left)];
  const here = new Set(units);
  const partial = units.some((h) => left.has(h));
  const known = (h: string): boolean => selected.has(h) || left.has(h);
  return {
    draft: {
      ...draft,
      opened,
      // Um commit novo só entra sozinho se nada tinha ficado de fora.
      selected: units.filter((h) => selected.has(h) || (!known(h) && !partial)),
      left: units.filter((h) => left.has(h) || (!known(h) && partial)),
      remote: draft.remote && view.remotes.includes(draft.remote) ? draft.remote : null,
    },
    gone: draft.selected.filter((h) => !here.has(h)).length,
  };
}

/** Marca ou desmarca, guardando o que foi visto e deixado. */
export function choose(draft: ReleaseDraft, commits: readonly ReleaseCommit[], hashes: readonly string[], on: boolean): ReleaseDraft {
  const change = new Set(hashes);
  const chosen = new Set(draft.selected);
  const units = unitsOf(commits, draft.opened).map((c) => c.hash);
  const selected = units.filter((h) => (change.has(h) ? on : chosen.has(h)));
  const now = new Set(selected);
  return { ...draft, selected, left: units.filter((h) => !now.has(h)) };
}

/** Abre ou fecha um merge. Os commits herdam a marca dele; ao fechar, ele fica marcado se todos estavam. */
export function toggleMerge(draft: ReleaseDraft, commits: readonly ReleaseCommit[], hash: string): ReleaseDraft {
  const merge = commits.find((c) => c.hash === hash);
  if (!merge?.children?.length) return draft;
  const inside = merge.children.map((c) => c.hash);
  const open = draft.opened.includes(hash);
  const on = open ? inside.every((h) => draft.selected.includes(h)) : draft.selected.includes(hash);
  const next = { ...draft, opened: open ? draft.opened.filter((h) => h !== hash) : [...draft.opened, hash] };
  return choose(next, commits, open ? [hash] : inside, on);
}
