import type { MergeConflict } from './merge';

/** Atalhos para resolver conflitos. Nenhum decide sozinho: quem aplica é a pessoa, e vê o resultado antes de concluir. */

/** Um conflito que a pessoa já resolveu e o texto que ficou. */
export interface MergeSolution extends MergeConflict {
  text: string;
}

/** As linhas sem recuo, linhas vazias e espaços repetidos. */
const bare = (text: string): string =>
  text
    .split('\n')
    .map((l) => l.trim().replace(/\s+/g, ' '))
    .filter(Boolean)
    .join('\n');

/**
 * O lado a manter quando um deles só mexeu em espaços; null se os dois mudaram o conteúdo. Com o mesmo conteúdo
 * dos dois lados, vale o atual.
 */
export function spacesOnly({ ours, base, theirs }: MergeConflict): 'ours' | 'theirs' | null {
  const [a, b, c] = [bare(ours), bare(base), bare(theirs)];
  if (a === c || c === b) return 'ours';
  return a === b ? 'theirs' : null;
}

/** O mesmo conflito, também com os lados trocados, como num rebase depois de um merge. */
export const conflictKey = ({ ours, base, theirs }: MergeConflict): string => JSON.stringify([base, ...[ours, theirs].sort()]);
