import type { CheckState, PullCheck } from './types';

export const TITLE_MAX = 250;

/** Problema do título, ou null. */
export function titleProblem(title: string): string | null {
  if (!title.trim()) return 'Escreva o título.';
  // As ferramentas o leriam como uma opção.
  if (title.trim().startsWith('-')) return 'O título não pode começar com hífen.';
  return title.length > TITLE_MAX ? `O título passa de ${TITLE_MAX} caracteres.` : null;
}

/** Título e descrição para começar. `subjects`: commits só da branch, do mais novo ao mais antigo. */
export function pullDraft(branch: string, subjects: readonly string[]): { title: string; body: string } {
  if (subjects.length === 1) return { title: subjects[0]!.slice(0, TITLE_MAX), body: '' };
  const name = branch.slice(branch.lastIndexOf('/') + 1).replace(/[-_]+/g, ' ').trim();
  return { title: name && name[0]!.toUpperCase() + name.slice(1), body: [...subjects].reverse().map((s) => `- ${s}`).join('\n') };
}

/** Resultado de todos juntos; null se não há nenhum. */
export function checksState(checks: readonly PullCheck[]): CheckState | null {
  const has = (state: CheckState): boolean => checks.some((c) => c.state === state);
  return has('fail') ? 'fail' : has('running') ? 'running' : has('pass') ? 'pass' : checks.length > 0 ? 'skipped' : null;
}

export function checksText(checks: readonly PullCheck[]): string {
  const count = (state: CheckState): number => checks.filter((c) => c.state === state).length;
  const [fail, running, pass] = [count('fail'), count('running'), count('pass')];
  if (checks.length === 0) return 'sem testes';
  return [fail && `${fail} com falha`, running && `${running} rodando`, pass && (pass === 1 ? '1 passou' : `${pass} passaram`)].filter(Boolean).join(', ') || 'testes pulados';
}
