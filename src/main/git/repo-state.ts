import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { GitOngoing, GitRef, GitRepoStatus, GitSides } from '@shared/git/types';

/** Operação interrompida, pelos arquivos que o Git deixa na pasta dele. */
export class RepoState {
  constructor(private readonly gitDir: string) {}

  private has(name: string): boolean {
    return existsSync(join(this.gitDir, name));
  }

  private text(...names: string[]): string | null {
    for (const name of names) {
      try {
        return readFileSync(join(this.gitDir, name), 'utf8').trim();
      } catch {
        // Tenta o próximo: o rebase usa uma de duas pastas.
      }
    }
    return null;
  }

  ongoing(): GitOngoing | null {
    if (this.has('rebase-merge') || this.has('rebase-apply/rebasing')) return 'rebase';
    if (this.has('MERGE_HEAD')) return 'merge';
    if (this.has('CHERRY_PICK_HEAD')) return 'cherryPick';
    if (this.has('REVERT_HEAD')) return 'revert';
    // Vários commits: entre um e outro, só a lista do que falta indica a operação.
    const todo = this.text('sequencer/todo');
    return todo ? (/^revert\b/.test(todo) ? 'revert' : 'cherryPick') : null;
  }

  bisecting(): boolean {
    return this.has('BISECT_LOG');
  }

  /** Dados da busca que só estão nos arquivos; os termos podem ter sido trocados pelo usuário. */
  bisect(): { start: string; terms: { bad: string; good: string }; log: string } {
    const [bad, good] = (this.text('BISECT_TERMS') ?? '').split(/\r?\n/);
    return { start: this.text('BISECT_START') ?? '', terms: { bad: bad || 'bad', good: good || 'good' }, log: this.text('BISECT_LOG') ?? '' };
  }

  /** Branch e commit em que ela estava quando a operação em andamento começou. */
  start(status: Pick<GitRepoStatus, 'branch' | 'head'>, ongoing: GitOngoing | null): { branch: string; head: string } | null {
    if (ongoing === 'rebase') {
      const branch = this.text('rebase-merge/head-name', 'rebase-apply/head-name');
      const head = this.text('rebase-merge/orig-head', 'rebase-apply/orig-head');
      return branch?.startsWith('refs/heads/') && head ? { branch: branch.slice(11), head } : null;
    }
    const head = (ongoing === 'cherryPick' || ongoing === 'revert' ? this.text('sequencer/head') : null) ?? status.head;
    return status.branch && head ? { branch: status.branch, head } : null;
  }

  /** De quem é cada lado do conflito. Num rebase, os lados do Git ficam trocados em relação ao que se espera. */
  sides(status: Pick<GitRepoStatus, 'branch' | 'head'>, ongoing: GitOngoing | null, refs: readonly GitRef[], subject: (hash: string) => string | undefined): GitSides | null {
    if (!ongoing) return null;
    const short = (hash: string): string => hash.slice(0, 8);
    const commit = (hash: string | null): string => (hash ? [short(hash), subject(hash)].filter(Boolean).join(' ') : 'o outro commit');
    const name = (hash: string | null): string => refs.find((r) => r.hash === hash && r.kind !== 'tag')?.name ?? commit(hash);
    const current = status.branch ?? (status.head ? short(status.head) : 'HEAD');
    switch (ongoing) {
      case 'merge': {
        const named = /^Merge (?:remote-tracking )?branch '([^']+)'/.exec(this.text('MERGE_MSG') ?? '')?.[1];
        return { ours: current, theirs: named ?? name(this.text('MERGE_HEAD')) };
      }
      case 'rebase': {
        const branch = this.text('rebase-merge/head-name', 'rebase-apply/head-name')?.replace(/^refs\/heads\//, '') ?? 'sua branch';
        const applying = this.text('REBASE_HEAD', 'rebase-merge/stopped-sha');
        const [done, total] = [this.text('rebase-merge/msgnum', 'rebase-apply/next'), this.text('rebase-merge/end', 'rebase-apply/last')];
        return { ours: name(this.text('rebase-merge/onto', 'rebase-apply/onto')), theirs: applying ? `${branch} (${commit(applying)})` : branch, ...(done && total ? { step: `${done} de ${total}` } : {}) };
      }
      case 'cherryPick':
        return { ours: current, theirs: commit(this.text('CHERRY_PICK_HEAD')) };
      case 'revert':
        return { ours: current, theirs: `sem ${commit(this.text('REVERT_HEAD'))}` };
    }
  }
}
