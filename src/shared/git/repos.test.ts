import { describe, expect, it } from 'vitest';
import { bisectCulprit, bisectSteps, clonePlan, folderFromUrl, folderNameProblem, parseSubmodules, parseWorktrees, worktreeFolder } from './repos';
import { gitActionSchema, gitCloneSchema } from './schemas';

const A = 'a'.repeat(40);

describe('clonar', () => {
  it('nome da pasta sai do endereço', () => {
    for (const url of ['https://x.com/time/loja.git', 'git@x.com:time/loja.git', 'git@x.com:loja', 'C:\\repos\\loja\\', '/srv/loja.git/']) expect(folderFromUrl(url)).toBe('loja');
    expect(folderFromUrl('https://x.com/..')).toBe('');
  });
  it('recusa nomes que sairiam da pasta ou que o Windows não aceita', () => {
    for (const name of ['', ' ', '..', '.', 'a/b', 'a\\b', '-x', 'con', 'NUL.txt', 'x.', '.git', 'a:b']) expect(folderNameProblem(name), name).not.toBeNull();
    for (const name of ['loja', 'loja.net', 'minha loja', 'ação', '.dotfiles']) expect(folderNameProblem(name), name).toBeNull();
  });
  it('o endereço nunca vira uma opção do Git', () => {
    expect(clonePlan({ url: 'u', parent: 'p', name: 'n', submodules: true }).args).toEqual(['clone', '--progress', '--recurse-submodules', '--', 'u', 'n']);
    expect(gitCloneSchema.safeParse({ url: 'u', parent: 'p\0', name: 'n', submodules: false }).success).toBe(false);
  });
});

describe('listas do Git', () => {
  it('worktrees: branch, sem branch, travada e caminho com espaço', () => {
    const out = `worktree C:/a b/loja\nHEAD ${A}\nbranch refs/heads/feat/x\n\nworktree C:/w\nHEAD ${A}\ndetached\nlocked em uso\n\nworktree C:/n\nHEAD ${'0'.repeat(40)}\nbranch refs/heads/n\nlocked\n\n`;
    expect(parseWorktrees(out, (p) => p.toUpperCase())).toEqual([
      { path: 'C:/A B/LOJA', branch: 'feat/x', head: A, main: true, locked: false },
      { path: 'C:/W', branch: null, head: A, main: false, locked: true },
      { path: 'C:/N', branch: 'n', head: null, main: false, locked: true },
    ]);
  });
  it('submódulos: cada estado, com espaços e parênteses no nome', () => {
    expect(parseSubmodules([` ${A} lib (v1-2-gabc)`, `-${A} minha lib (x)`, `+${A} a b (heads/main)`, `U${A} c`, 'lixo', ''].join('\n'))).toEqual([
      { path: 'lib', hash: A, state: 'ready' },
      { path: 'minha lib (x)', hash: A, state: 'new' },
      { path: 'a b', hash: A, state: 'moved' },
      { path: 'c', hash: A, state: 'conflict' },
    ]);
  });
  it('pasta da worktree e testes do bisect', () => {
    expect(worktreeFolder('C:\\src\\loja\\', 'feat/novo cupom')).toBe('C:\\src\\loja-feat-novo-cupom');
    expect([0, 1, 2, 3, 100].map(bisectSteps)).toEqual([0, 0, 1, 2, 7]);
  });
  it('as ações recusam caminhos de fora do repositório', () => {
    expect(gitActionSchema.safeParse({ type: 'clean', paths: ['../x'] }).success).toBe(false);
    expect(gitActionSchema.safeParse({ type: 'updateSubmodules', paths: ['C:/x'] }).success).toBe(false);
    expect(gitActionSchema.safeParse({ type: 'bisectMark', as: 'run', hash: A }).success).toBe(false);
  });
});

describe('culpado do bisect', () => {
  it.each([
    ['Git até 2.54', `# first bad commit: [${A}] Muda o total`],
    ['Git 2.55 ou mais novo', `# first 'bad' commit: [${A}] Muda o total`],
    ['termos próprios', `# first 'lento' commit: [${A}] Muda o total`],
  ])('%s', (_, line) => expect(bisectCulprit(`git bisect start\n${line}\n`)).toBe(A));

  it('não confunde suspeitos nem marcas com o culpado', () => {
    expect(bisectCulprit(`# bad: [${A}] x\n# possible first 'bad' commit: [${A}] x\n`)).toBeNull();
  });
});
