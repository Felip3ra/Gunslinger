import { describe, expect, it } from 'vitest';
import { parseTyped, splitTyped } from './typed';

const ok = (text: string) => {
  const r = parseTyped(text);
  if (!r.ok) throw new Error(`${text}: ${r.problem}`);
  return r.command;
};
const refused = (text: string) => {
  const r = parseTyped(text);
  return r.ok ? null : r;
};

describe('splitTyped', () => {
  it('trata aspas, sem passar por um shell', () => {
    expect(splitTyped('commit -m "arruma o  frete" -a')).toEqual(['commit', '-m', 'arruma o  frete', '-a']);
    expect(splitTyped(`log --author='Ana Júlia'`)).toEqual(['log', '--author=Ana Júlia']);
    expect(splitTyped('commit -m "disse \\"oi\\" & saiu"')).toEqual(['commit', '-m', 'disse "oi" & saiu']);
    expect(splitTyped('add C:\\loja\\a.txt ""')).toEqual(['add', 'C:\\loja\\a.txt', '']);
    expect(splitTyped('show HEAD^ stash@{1}')).toEqual(['show', 'HEAD^', 'stash@{1}']);
  });
  it('recusa o que só um shell entende', () => {
    for (const text of ['log | more', 'status && del a', 'log > x', 'log $(whoami)', 'log $HOME', 'log `x`', 'commit -m "sem fim']) expect(splitTyped(text), text).toBeNull();
  });
});

describe('parseTyped', () => {
  it('aceita com ou sem o git na frente', () => {
    expect(ok('git reset --mixed HEAD~1')).toMatchObject({ args: ['reset', '--mixed', 'HEAD~1'], risk: null, undo: { of: 'reset', mode: 'mixed' } });
    expect(ok('reset --mixed HEAD~1').args).toEqual(['reset', '--mixed', 'HEAD~1']);
    expect(ok('fetch origin').kind).toBe('network');
  });
  it('avisa do que se perde, também com opções abreviadas ou agrupadas', () => {
    const risky = [
      'reset --hard', 'reset --har HEAD~2', 'reset --h', 'clean -fd', 'clean -xdf', 'restore a.txt', 'restore -SW a.txt', 'checkout -- a.txt', 'checkout HEAD a.txt', 'checkout -f main', 'switch -f main', 'switch --discard-changes main', 'switch -C main',
      'push -f', 'push --force-with-lease', 'push origin +main', 'push origin :velha', 'push origin --delete velha', 'push -uf origin main', 'push -n -f', 'branch -D x', 'branch -d --force x', 'branch -f main HEAD~1', 'tag -d v1', 'stash drop', 'stash clear', 'reflog expire --all', 'gc --prune=now',
      'rebase --abort', 'merge --abort', 'worktree remove -f ../x', 'rm -f a.txt', 'rm -rf pasta', 'update-ref -d HEAD', 'remote remove origin', 'fetch -f origin', 'submodule update --force',
    ];
    for (const text of risky) expect(ok(text).risk, text).toBeTruthy();
  });
  it('não incomoda no que é seguro', () => {
    const safe = ['status', 'log --oneline -20', 'reset HEAD~1', 'reset --soft HEAD~1', 'clean -n', 'restore --staged a.txt', 'checkout -b nova main', 'switch main', 'push', 'push -u origin main', 'branch -d x', 'branch nova', 'stash', 'stash pop', 'commit -s -m "x"', 'commit -am "force -f"', 'commit --amend --no-edit', 'add -f a.txt', 'tag v1', 'tag -a v1 -m "drop -d"', 'merge pix', 'rebase main', 'config -f x user.name', 'diff --name-only'];
    for (const text of safe) expect(ok(text), text).toMatchObject({ risk: null });
  });
  it('checkout de um nome só pode ser um arquivo', () => {
    expect(ok('checkout a.txt').maybeFile).toBe('a.txt');
    expect(ok('checkout .').maybeFile).toBe('.');
    expect(ok('checkout -b nova').maybeFile).toBeNull();
    expect(ok('checkout -').maybeFile).toBeNull();
  });
  it('manda para o terminal o que precisa dele', () => {
    for (const text of ['rebase -i HEAD~3', 'add -p', 'commit -p -m x', 'config --edit', 'rebase --exec "npm test" main', 'rebase -x x main', 'submodule foreach ls', 'bisect run npm test', 'mergetool', '-c a=b status', '--git-dir=x status', 'meuatalho', 'log --help', 'credential fill', 'fetch --upload-pack=x', 'grep -Oless x']) expect(refused(text)?.terminal, text).toBe(true);
  });
  it('pede a mensagem que o editor pediria', () => {
    expect(refused('commit')).toMatchObject({ terminal: false, problem: expect.stringContaining('-m') });
    expect(refused('commit -a')?.terminal).toBe(false);
    expect(refused('tag -a v1')?.terminal).toBe(false);
    expect(refused('  ')?.terminal).toBe(false);
    expect(refused('status\ndel a')?.ok).toBe(false);
  });
});
