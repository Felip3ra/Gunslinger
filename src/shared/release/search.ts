import type { ReleaseCommit } from './types';

const plain = (text: string): string => text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

function matches(commit: ReleaseCommit, words: readonly string[]): boolean {
  const text = plain([commit.subject, commit.author, ...commit.files].join('\n'));
  return words.every((w) => text.includes(w) || (w.length >= 4 && commit.hash.startsWith(w)));
}

/**
 * Commits com todas as palavras na mensagem, no autor, nos arquivos ou no começo do hash, sem ligar para
 * acentos e maiúsculas. Um merge também aparece por um commit de dentro dele; aberto, mostra só os achados.
 */
export function searchCommits(commits: readonly ReleaseCommit[], text: string): ReleaseCommit[] {
  const words = plain(text).split(/\s+/).filter(Boolean);
  if (words.length === 0) return [...commits];
  return commits.flatMap((commit) => {
    // Os arquivos de um merge são os de dentro: sozinhos, não dizem que ele inteiro interessa.
    if (matches(commit.children?.length ? { ...commit, files: [] } : commit, words)) return [commit];
    const children = commit.children?.filter((c) => matches(c, words)) ?? [];
    return children.length > 0 ? [{ ...commit, children }] : [];
  });
}
