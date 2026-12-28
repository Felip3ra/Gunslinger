/** Um commit do resultado: o que ele reúne (do mais antigo ao mais novo) e a mensagem, se mudar. */
export interface RewriteGroup {
  commits: string[];
  /** null: a mensagem do primeiro. */
  message: string | null;
}

export interface RewriteCommit {
  hash: string;
  subject: string;
  message: string;
  pushed: boolean;
}

export type GitRange = { ok: true; base: string | null; branch: string; head: string; commits: RewriteCommit[] } | { ok: false; message: string };

/** Cartão da tela: um grupo, que também pode estar marcado para sair. */
export interface RewriteCard extends RewriteGroup {
  dropped: boolean;
}

/** Pasta dentro da do Git com a lista e as mensagens; precisa durar até o rebase acabar, mesmo com conflitos. */
export const REWRITE_DIR = 'gunslinger-rebase';
// Relativo à pasta do Git, perguntada a ele: serve no Windows, no WSL e com qualquer caractere no caminho.
const inGitDir = (name: string): string => `"$(git rev-parse --git-dir)/${REWRITE_DIR}/${name}"`;
/** Editor da lista: troca a que o Git montou pela pronta. */
export const SEQUENCE_EDITOR = `cp ${inGitDir('todo')}`;

/** Lista do `git rebase -i` e as mensagens novas, uma por arquivo. */
export function rewriteTodo(groups: readonly RewriteGroup[], drop: readonly string[]): { todo: string; messages: string[] } {
  const messages: string[] = [];
  const lines = groups.flatMap(({ commits, message }) => {
    const own = commits.map((hash, i) => `${i === 0 ? 'pick' : 'fixup'} ${hash}`);
    if (message === null) return own;
    // Não `reword`, que abriria um editor.
    return [...own, `exec git commit --amend --allow-empty -F ${inGitDir(`message-${messages.push(message) - 1}`)}`];
  });
  return { todo: [...lines, ...drop.map((hash) => `drop ${hash}`)].join('\n') + '\n', messages };
}

// ---------- cartões (do mais antigo ao mais novo) ----------

export const newCards = (commits: readonly RewriteCommit[]): RewriteCard[] => commits.map((c) => ({ commits: [c.hash], message: null, dropped: false }));

/** Move o cartão para antes da posição `to` (contada com ele ainda no lugar). */
export function moveCard(cards: readonly RewriteCard[], from: number, to: number): RewriteCard[] {
  const rest = cards.filter((_, i) => i !== from);
  rest.splice(to > from ? to - 1 : to, 0, cards[from]!);
  return rest;
}

/** Junta `from` em `onto`, no lugar deste. As mensagens se somam, na ordem original dos commits. */
export function joinCards(cards: readonly RewriteCard[], from: number, onto: number, commits: readonly RewriteCommit[]): RewriteCard[] {
  if (from === onto || !cards[from] || !cards[onto]) return [...cards];
  const order = new Map(commits.map((c, i) => [c.hash, i]));
  const at = (card: RewriteCard): number => order.get(card.commits[0]!)!;
  const pair = [cards[from]!, cards[onto]!].sort((a, b) => at(a) - at(b));
  const joined: RewriteCard = {
    commits: pair.flatMap((c) => c.commits).sort((a, b) => order.get(a)! - order.get(b)!),
    message: pair.map((c) => messageOf(c, commits)).join('\n\n'),
    dropped: false,
  };
  return cards.flatMap((c, i) => (i === from ? [] : i === onto ? [joined] : [c]));
}

export const messageOf = (card: RewriteCard, commits: readonly RewriteCommit[]): string => card.message ?? commits.find((c) => c.hash === card.commits[0])?.message ?? '';

export interface RewriteResult {
  subject: string;
  count: number;
  /** Refeito com hash novo: ele mudou ou algum anterior mudou. */
  fresh: boolean;
}

/** Como a branch fica, do mais antigo ao mais novo, e se algo mudou. */
export function rewriteResult(cards: readonly RewriteCard[], commits: readonly RewriteCommit[]): { result: RewriteResult[]; changed: boolean; pushed: boolean } {
  const kept = cards.filter((c) => !c.dropped);
  const same = (card: RewriteCard | undefined, i: number): boolean => card?.commits.length === 1 && card.commits[0] === commits[i]?.hash && card.message === null;
  let intact = 0;
  while (intact < commits.length && same(kept[intact], intact)) intact++;
  return {
    result: kept.map((c, i) => ({ subject: messageOf(c, commits).split('\n')[0]!, count: c.commits.length, fresh: i >= intact })),
    changed: intact < commits.length,
    pushed: commits.slice(intact).some((c) => c.pushed),
  };
}
