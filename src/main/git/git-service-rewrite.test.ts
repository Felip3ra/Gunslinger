import { chmodSync, existsSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { GitAction } from '@shared/git/actions';
import { joinCards, moveCard, newCards, type RewriteCard } from '@shared/git/rewrite';
import { TestRepo } from './test-repo';

vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

let r: TestRepo;
beforeEach(async () => {
  r = await TestRepo.create();
});
afterEach(() => r.dispose());

const range = async (hash: string) => {
  const found = await r.inquiry.range(r.panelId, hash);
  if (!found.ok) throw new Error(found.message);
  return found;
};
type Range = Awaited<ReturnType<typeof range>>;
const action = ({ branch, head, base }: Range, cards: RewriteCard[]): GitAction => ({
  type: 'rewrite',
  branch,
  head,
  base,
  groups: cards.filter((c) => !c.dropped).map(({ commits, message }) => ({ commits, message })),
  drop: cards.filter((c) => c.dropped).flatMap((c) => c.commits),
});
const leftovers = (): boolean => existsSync(join(r.dir, '.git', 'gunslinger-rebase'));

describe('GitService: rebase interativo', () => {
  it('junta, renomeia, reordena e remove de uma vez, e desfaz', async () => {
    r.commit('base', 'base.txt', '0\n');
    const first = r.commit('um\n\ncorpo do um', 'a.txt', '1\n');
    r.commit('dois', 'b.txt', '2\n');
    r.commit('tres', 'c.txt', '3\n');
    const before = r.commit('quatro', 'd.txt', '4\n');
    const all = await range(first);
    expect(all).toMatchObject({ base: r.hash('HEAD~4'), branch: 'main', commits: [{ subject: 'um', pushed: false }, {}, {}, { hash: before }] });

    // tres sai, quatro entra em um, dois vai para o começo e muda de nome.
    let cards = newCards(all.commits);
    cards = cards.map((c, i) => (i === 2 ? { ...c, dropped: true } : i === 1 ? { ...c, message: '# dois "$(x)" ção\n\n`corpo`' } : c));
    cards = moveCard(joinCards(cards, 3, 0, all.commits), 1, 0);
    expect(await r.run(action(all, cards))).toMatchObject({ ok: true, command: `git rebase -i ${all.base}` });
    expect(r.git('log', '--format=%B%x00')).toBe(['um\n\ncorpo do um\n\nquatro\n\0', '# dois "$(x)" ção\n\n`corpo`\n\0', 'base\n\0'].join('\n'));
    expect(r.git('ls-files')).toBe('a.txt\nb.txt\nbase.txt\nd.txt');
    expect(leftovers()).toBe(false);

    const { undo } = await r.snap();
    expect(await r.run({ type: 'undo', ...undo! })).toMatchObject({ ok: true });
    expect(r.hash()).toBe(before);
  });

  it('desde o primeiro commit, com editor e autosquash configurados pelo usuário', async () => {
    r.git('config', 'rebase.autosquash', 'true');
    r.git('config', 'sequence.editor', 'false');
    r.git('config', 'core.editor', 'false');
    r.git('config', 'rebase.missingCommitsCheck', 'error');
    const first = r.commit('um', 'a.txt', '1\n');
    r.commit('dois', 'b.txt', '2\n');
    r.commit('fixup! um', 'c.txt', '3\n');
    const all = await range(first);
    expect(all.base).toBeNull();
    const cards = newCards(all.commits).map((c, i) => (i === 0 ? { ...c, message: 'primeiro' } : i === 1 ? { ...c, dropped: true } : c));
    expect(await r.run(action(all, cards))).toMatchObject({ ok: true });
    expect(await r.subjects()).toEqual(['fixup! um', 'primeiro']);
  });

  it('conflito no meio: as mensagens esperam por Continuar; abortar limpa', async () => {
    r.commit('base', 'a.txt', '0\n');
    const one = r.commit('um', 'a.txt', '1\n');
    const two = r.commit('dois', 'a.txt', '2\n');
    const all = await range(one);
    const cards = moveCard(newCards(all.commits).map((c, i) => (i === 1 ? { ...c, message: 'dois antes' } : c)), 1, 0);
    expect(await r.run(action(all, cards))).toMatchObject({ failure: 'conflict' });
    expect(leftovers()).toBe(true);
    expect(await r.run({ type: 'abortOp', op: 'rebase' })).toMatchObject({ ok: true });
    expect(leftovers()).toBe(false);
    expect(r.hash()).toBe(two);

    expect(await r.run(action(all, cards))).toMatchObject({ failure: 'conflict' });
    for (let i = 0; i < 2; i++) {
      r.write('a.txt', `resolvido ${i}\n`);
      await r.run({ type: 'markResolved', paths: ['a.txt'] });
      const result = await r.run({ type: 'continueOp', op: 'rebase' });
      expect(result).toMatchObject(i === 0 ? { failure: 'conflict' } : { ok: true });
    }
    expect(await r.subjects()).toEqual(['um', 'dois antes', 'base']);
    expect(leftovers()).toBe(false);
    expect((await r.snap()).undo).toMatchObject({ of: 'rebase', to: two });
  });

  it('hook que recusa a mensagem: para, e Continuar tenta de novo', async () => {
    r.commit('base', 'a.txt', '0\n');
    const one = r.commit('um', 'a.txt', '1\n');
    const hook = join(r.dir, '.git', 'hooks', 'commit-msg');
    writeFileSync(hook, '#!/bin/sh\ntest -f .git/liberado\n');
    chmodSync(hook, 0o755);
    const all = await range(one);
    expect(await r.run(action(all, newCards(all.commits).map((c) => ({ ...c, message: 'novo nome' }))))).toMatchObject({ ok: false, failure: 'git' });
    expect((await r.snap()).status.ongoing).toBe('rebase');
    writeFileSync(join(r.dir, '.git', 'liberado'), '');
    expect(await r.run({ type: 'continueOp', op: 'rebase' })).toMatchObject({ ok: true });
    expect(await r.subjects()).toEqual(['novo nome', 'base']);
  });

  it('recusa lista incompleta, branch que mudou, merges e alterações locais', async () => {
    r.commit('base', 'a.txt', '0\n');
    const one = r.commit('um', 'b.txt', '1\n');
    r.commit('dois', 'c.txt', '2\n');
    const all = await range(one);
    const cards = newCards(all.commits).reverse();
    expect(await r.run(action(all, cards.slice(1)))).toMatchObject({ failure: 'stale' });
    expect(await r.run(action(all, [...cards, cards[0]!]))).toMatchObject({ failure: 'stale' });
    r.write('b.txt', 'local\n');
    expect(await r.run(action(all, cards))).toMatchObject({ failure: 'dirty' });
    expect(leftovers()).toBe(false);
    r.git('restore', '.');
    r.git('switch', '-q', '-c', 'lado', 'HEAD~1');
    const side = r.commit('lado', 'l.txt', 'l\n');
    r.git('switch', '-q', 'main');
    expect(await r.inquiry.range(r.panelId, side)).toMatchObject({ ok: false, message: expect.stringContaining('não faz parte') });
    r.git('merge', '-q', '--no-edit', 'lado');
    expect(await r.run(action(all, cards))).toMatchObject({ failure: 'stale' });
    expect(await r.inquiry.range(r.panelId, one)).toMatchObject({ ok: false, message: expect.stringContaining('merge') });
  });
});

describe('GitInquiry', () => {
  const found = async (query: Parameters<typeof r.inquiry.query>[1]) => {
    const result = await r.inquiry.query(r.panelId, query);
    if (!result.ok) throw new Error(result.message);
    return result.found;
  };

  it('pesquisa por mensagem, autor, arquivo e conteúdo, em todas as branches', async () => {
    r.commit('Cria [cupom]', 'loja [1].txt', 'preco = 10\n');
    r.git('switch', '-q', '-c', 'outra');
    r.commit('Muda preço', 'loja [1].txt', 'preco = 20\n--all\n');
    r.git('switch', '-q', 'main');
    const subjects = async (by: 'message' | 'author' | 'file' | 'content', text: string) => (await found({ kind: 'search', by, text })).map((c) => c.subject);
    expect(await subjects('message', '[CUPOM]')).toEqual(['Cria [cupom]']);
    expect(await subjects('message', '.*')).toEqual([]);
    expect(await subjects('author', 'ana@')).toHaveLength(2);
    expect(await subjects('file', 'LOJA [1')).toHaveLength(2);
    expect(await subjects('file', '*')).toEqual([]);
    expect(await subjects('content', 'preco = 20')).toEqual(['Muda preço']);
    expect(await subjects('content', '--all')).toEqual(['Muda preço']);
  });

  it('histórico e autoria seguem renomeações; linhas locais ficam sem commit', async () => {
    const body = Array.from({ length: 12 }, (_, i) => `linha ${i}`).join('\n');
    const one = r.commit('cria', 'velho é.txt', `${body}\n`);
    r.git('mv', 'velho é.txt', 'novo.txt');
    r.git('commit', '-q', '-m', 'renomeia');
    const three = r.commit('muda', 'novo.txt', `${body.replace('linha 3', 'LINHA 3')}\n`);
    const history = await found({ kind: 'file', path: 'novo.txt', hash: null });
    expect(history.map((c) => [c.subject, c.path])).toEqual([['muda', 'novo.txt'], ['renomeia', 'novo.txt'], ['cria', 'velho é.txt']]);

    r.write('novo.txt', `${body.replace('linha 3', 'LINHA 3')}\nlocal\n`);
    const blame = await r.inquiry.blame(r.panelId, 'novo.txt', null);
    if (!blame.ok) throw new Error(blame.message);
    const of = (line: number) => blame.commits[blame.lines[line]!.commit]!;
    expect(of(0)).toMatchObject({ hash: one, path: 'velho é.txt', subject: 'cria', author: 'Ana' });
    expect(of(3)).toMatchObject({ hash: three, path: 'novo.txt' });
    expect(blame.lines[12]).toMatchObject({ text: 'local' });
    expect(of(12).hash).toBeNull();
    expect(await r.inquiry.blame(r.panelId, 'velho é.txt', one)).toMatchObject({ ok: true, commits: [{ hash: one }] });
    expect(await r.inquiry.blame(r.panelId, 'nada.txt', null)).toMatchObject({ ok: false });
  });

  it('autoria de um arquivo em Windows-1252 mantém o autor e o texto', async () => {
    writeFileSync(join(r.dir, 'a.txt'), Buffer.from('açúcar\r\nfim\r\n', 'latin1'));
    r.git('add', '-A');
    r.git('commit', '-q', '-m', 'opção', '--author=João <j@exemplo.com>');
    expect(await r.inquiry.blame(r.panelId, 'a.txt', null)).toMatchObject({ commits: [{ author: 'João', subject: 'opção' }], lines: [{ text: 'açúcar' }, { text: 'fim' }] });
  });

  it('reflog marca o commit fora das branches, que volta com uma branch', async () => {
    r.commit('um', 'a.txt', '1\n');
    const lost = r.commit('perdido', 'a.txt', '2\n');
    r.git('reset', '-q', '--hard', 'HEAD~1');
    const entries = await found({ kind: 'reflog' });
    expect(entries.map((e) => [e.subject, e.lost])).toEqual([['um', false], ['perdido', true], ['um', false]]);
    expect(entries[0]!.note).toContain('reset');
    expect(Math.abs(entries[0]!.date - Date.now() / 1000)).toBeLessThan(120);
    expect(await r.run({ type: 'createBranch', name: 'volta', start: lost, checkout: false })).toMatchObject({ ok: true });
    expect((await found({ kind: 'reflog' })).some((e) => e.lost)).toBe(false);
  });
});
