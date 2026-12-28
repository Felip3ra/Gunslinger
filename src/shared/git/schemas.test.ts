import { describe, expect, it } from 'vitest';
import { gitActionSchema, gitHashSchema, gitPathSchema } from './schemas';

describe('schemas do Git', () => {
  it('caminhos ficam dentro do repositório', () => {
    for (const ok of ['a.txt', 'src/a b.ts', '..a/b', '-f', '*']) expect(gitPathSchema.safeParse(ok).success, ok).toBe(true);
    for (const bad of ['', '/etc/passwd', 'C:/x', '../x', 'a/../../x', 'a\0b']) expect(gitPathSchema.safeParse(bad).success, bad).toBe(false);
  });
  it('só operações conhecidas e hashes completos', () => {
    expect(gitActionSchema.safeParse({ type: 'pull', mode: 'ff' }).success).toBe(true);
    expect(gitActionSchema.safeParse({ type: 'exec', args: ['-c', 'x'] }).success).toBe(false);
    expect(gitActionSchema.safeParse({ type: 'createBranch', name: 'x', start: '--orphan', checkout: true }).success).toBe(false);
    expect(gitHashSchema.safeParse('HEAD').success).toBe(false);
    // O patch nunca vem do renderer: só qual trecho, de qual diff.
    const parsed = gitActionSchema.parse({ type: 'stageHunk', path: 'a', hunk: 0, diffId: 'a'.repeat(64), patch: 'x' });
    expect(parsed).not.toHaveProperty('patch');
    // Referências só por hash completo ou nome; nada de opções no lugar delas.
    const hash = 'a'.repeat(40);
    expect(gitActionSchema.safeParse({ type: 'revert', commits: ['--no-commit'], mainline: null }).success).toBe(false);
    expect(gitActionSchema.safeParse({ type: 'reset', mode: 'merge', branch: 'main', head: hash, hash }).success).toBe(false);
    expect(gitActionSchema.safeParse({ type: 'stashPush', message: 'a\nb', untracked: false }).success).toBe(false);
  });
});
