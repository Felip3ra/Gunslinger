import { describe, expect, it } from 'vitest';
import { joinCards, moveCard, newCards, rewriteResult, rewriteTodo, type RewriteCommit } from './rewrite';

const commits: RewriteCommit[] = ['a', 'b', 'c', 'd'].map((hash) => ({ hash, subject: hash, message: `msg ${hash}`, pushed: hash === 'a' || hash === 'b' }));
const order = (cards: { commits: string[] }[]): string => cards.map((c) => c.commits.join('+')).join(' ');

describe('rebase interativo', () => {
  it('move e junta cartões; as mensagens se somam na ordem dos commits', () => {
    const cards = newCards(commits);
    expect(order(moveCard(cards, 0, 3))).toBe('b c a d');
    expect(order(moveCard(cards, 3, 0))).toBe('d a b c');
    expect(order(moveCard(cards, 1, 2))).toBe('a b c d');
    const joined = joinCards(cards, 3, 1, commits);
    expect(order(joined)).toBe('a b+d c');
    expect(joined[1]!.message).toBe('msg b\n\nmsg d');
    // Soltar o mais antigo sobre o mais novo dá a mesma mensagem.
    expect(joinCards(cards, 1, 3, commits)[2]).toEqual(joined[1]);
    expect(order(joinCards(cards, 1, 1, commits))).toBe('a b c d');
  });

  it('o resultado diz o que é refeito e se algo enviado muda', () => {
    const cards = newCards(commits);
    expect(rewriteResult(cards, commits)).toMatchObject({ changed: false, pushed: false });
    expect(rewriteResult(joinCards(cards, 3, 2, commits), commits)).toEqual({
      changed: true,
      pushed: false,
      result: [{ subject: 'msg a', count: 1, fresh: false }, { subject: 'msg b', count: 1, fresh: false }, { subject: 'msg c', count: 2, fresh: true }],
    });
    expect(rewriteResult(cards.map((c, i) => ({ ...c, dropped: i === 1 })), commits)).toMatchObject({ pushed: true, changed: true });
    expect(rewriteResult(cards.map((c, i) => ({ ...c, dropped: i === 3 })), commits)).toMatchObject({ changed: true, pushed: false });
  });

  it('lista do Git: junta, troca a mensagem e declara o que sai', () => {
    const { todo, messages } = rewriteTodo([{ commits: ['a', 'c'], message: 'nova' }, { commits: ['b'], message: null }], ['d']);
    expect(todo.split('\n')).toEqual(['pick a', 'fixup c', expect.stringMatching(/^exec git commit --amend .*message-0"$/), 'pick b', 'drop d', '']);
    expect(messages).toEqual(['nova']);
  });
});
