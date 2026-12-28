import type { GitRunner } from './git-runner';

const TIMEOUT_MS = 20_000;

/**
 * Arquivos que dariam conflito ao juntar os dois commits, sem mexer na pasta, no índice nem nas branches.
 * null se não dá para saber: `merge-tree --write-tree` existe a partir do Git 2.38.
 */
export async function forecastConflicts(git: GitRunner, cwd: string, ours: string, theirs: string): Promise<string[] | null> {
  const r = await git.run(cwd, ['merge-tree', '--write-tree', '--name-only', '--no-messages', '-z', ours, theirs], { timeoutMs: TIMEOUT_MS });
  // 0: sem conflitos; 1: com; o resto é erro.
  if (r.exitCode !== 0 && r.exitCode !== 1) return null;
  const [tree, ...paths] = r.stdout.toString('utf8').split('\0');
  return /^[0-9a-f]{40,64}$/.test(tree!.trim()) ? [...new Set(paths.filter(Boolean))] : null;
}
