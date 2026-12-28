import { describe, expect, it } from 'vitest';
import { branchNameProblem, formatCommand, insertableCommand, maskCredentials, planAction } from './actions';
import { parseDiff } from './diff';
import { graphWidth, layoutGraph, LOCAL_COLOR, LOCAL_ROW } from './graph';
import { parseLog, parseRefs } from './log';
import { parseNameStatus, parseStatus } from './status';

const z = (...parts: string[]): string => parts.join('\0') + '\0';

describe('parseStatus', () => {
  it('separa grupos, renomeações, conflitos e nomes difíceis', () => {
    const out = z(
      '# branch.oid abc123',
      '# branch.head main',
      '# branch.upstream origin/main',
      '# branch.ab +2 -1',
      '1 MM N... 100644 100644 100644 a b src/a b.ts',
      '2 R. N... 100644 100644 100644 a b R100 novo nome.ts',
      'antigo.ts',
      '1 .D N... 100644 100644 000000 a b apagado.ts',
      'u UU N... 100644 100644 100644 100644 a b c conflito é.ts',
      '? linha\nquebrada.txt',
    );
    const s = parseStatus(out);
    expect(s).toMatchObject({ head: 'abc123', branch: 'main', upstream: 'origin/main', ahead: 2, behind: 1, truncated: false });
    expect(s.files).toEqual([
      { path: 'src/a b.ts', group: 'staged', type: 'modified' },
      { path: 'src/a b.ts', group: 'unstaged', type: 'modified' },
      { path: 'novo nome.ts', oldPath: 'antigo.ts', group: 'staged', type: 'renamed' },
      { path: 'apagado.ts', group: 'unstaged', type: 'deleted' },
      { path: 'conflito é.ts', group: 'conflict', type: 'conflict', sides: { ours: true, theirs: true } },
      { path: 'linha\nquebrada.txt', group: 'untracked', type: 'added' },
    ]);
  });

  it('repositório sem commits, HEAD destacado e lista cortada', () => {
    expect(parseStatus(z('# branch.oid (initial)', '# branch.head main'))).toMatchObject({ head: null, branch: 'main', ahead: null });
    expect(parseStatus(z('# branch.oid abc', '# branch.head (detached)')).branch).toBeNull();
    const cut = parseStatus(z('? a', '? b', '? c'), 2);
    expect([cut.files.length, cut.truncated]).toEqual([2, true]);
  });

  it('arquivos de um commit', () => {
    expect(parseNameStatus(z('M', 'a.ts', 'R090', 'b.ts', 'c.ts', 'D', 'd.ts'))).toEqual([
      { path: 'a.ts', type: 'modified' },
      { oldPath: 'b.ts', path: 'c.ts', type: 'renamed' },
      { path: 'd.ts', type: 'deleted' },
    ]);
  });
});

describe('parseDiff', () => {
  it('numera as linhas e não confunde conteúdo com cabeçalho', () => {
    const d = parseDiff('diff --git a/x b/x\n--- a/x\n+++ b/x\n@@ -1,3 +1,3 @@ class A\n um\r\n--- dois\n+@@ -9 +9 @@\n tres\n\\ No newline at end of file\n@@ -10 +10,2 @@\n-a\n+b\n+c\n');
    expect(d.kind === 'text' && d.hunks).toEqual([
      {
        heading: 'class A',
        oldStart: 1,
        newStart: 1,
        lines: [
          { type: 'context', text: 'um', oldLine: 1, newLine: 1 },
          { type: 'del', text: '-- dois', oldLine: 2, newLine: null },
          { type: 'add', text: '@@ -9 +9 @@', oldLine: null, newLine: 2 },
          { type: 'context', text: 'tres', oldLine: 3, newLine: 3 },
          { type: 'note', text: 'Sem quebra de linha no fim do arquivo', oldLine: null, newLine: null },
        ],
      },
      {
        heading: '',
        oldStart: 10,
        newStart: 10,
        lines: [
          { type: 'del', text: 'a', oldLine: 10, newLine: null },
          { type: 'add', text: 'b', oldLine: null, newLine: 10 },
          { type: 'add', text: 'c', oldLine: null, newLine: 11 },
        ],
      },
    ]);
  });

  it('binário e só mudança de modo', () => {
    expect(parseDiff('diff --git a/x b/x\nBinary files a/x and b/x differ\n').kind).toBe('binary');
    expect(parseDiff('diff --git a/x b/x\nold mode 100644\nnew mode 100755\n')).toEqual({ kind: 'text', hunks: [], id: null });
  });
});

describe('log e refs', () => {
  it('lê commits e referências', () => {
    expect(parseLog('h1\0p1 p2\0Ana\x00100\0Junta\0h2\0\0Leo\x0050\0')).toEqual([
      { hash: 'h1', parents: ['p1', 'p2'], author: 'Ana', date: 100, subject: 'Junta' },
      { hash: 'h2', parents: [], author: 'Leo', date: 50, subject: '' },
    ]);
    const refs = parseRefs('h1\0\0refs/heads/main\0origin/main\0\nh1\0\0refs/remotes/origin/HEAD\0\0refs/remotes/origin/main\nt1\0h2\0refs/tags/v1\0\0\nh2\0\0refs/remotes/origin/feat/x\0\0\n');
    expect(refs).toEqual([
      { kind: 'branch', name: 'main', hash: 'h1', upstream: 'origin/main' },
      { kind: 'tag', name: 'v1', hash: 'h2' },
      { kind: 'remote', name: 'origin/feat/x', hash: 'h2' },
    ]);
  });
});

describe('layoutGraph', () => {
  const c = (hash: string, ...parents: string[]) => ({ hash, parents });

  it('merge: dois pais em trilhas distintas, que se juntam na base', () => {
    const rows = layoutGraph([c('m', 'a', 'b'), c('b', 'base'), c('a', 'base'), c('base')]);
    expect(rows.map((r) => r.lane)).toEqual([0, 1, 0, 0]);
    expect(rows[0]!.down).toEqual([
      { lane: 0, color: 0 },
      { lane: 1, color: 1 },
    ]);
    expect(rows[1]!.through).toEqual([{ lane: 0, color: 0 }]);
    expect(rows[3]!.up.map((l) => l.lane)).toEqual([0, 1]);
    expect(rows[3]!.down).toEqual([]);
    expect(graphWidth(rows)).toBe(2);
  });

  it('alterações locais ligam ao commit atual, que ganha a própria cor', () => {
    const rows = layoutGraph([c('outra', 'base'), c('head', 'base'), c('base')], 'head');
    expect(rows[0]).toMatchObject({ id: LOCAL_ROW, lane: 0, color: LOCAL_COLOR });
    expect(rows[1]).toMatchObject({ lane: 1, through: [{ lane: 0, color: LOCAL_COLOR }] });
    expect(rows[2]).toMatchObject({ lane: 0, up: [{ lane: 0, color: LOCAL_COLOR }] });
    expect(rows[2]!.color).toBeGreaterThanOrEqual(0);
    expect(layoutGraph([], null)).toEqual([{ id: LOCAL_ROW, lane: 0, color: LOCAL_COLOR, up: [], down: [], through: [] }]);
  });

  it('raízes separadas e octopus', () => {
    expect(layoutGraph([c('x'), c('y')]).map((r) => [r.lane, r.up.length, r.down.length])).toEqual([
      [0, 0, 0],
      [0, 0, 0],
    ]);
    expect(layoutGraph([c('o', 'a', 'b', 'd')])[0]!.down.map((l) => l.lane)).toEqual([0, 1, 2]);
  });

  it('carregar mais commits não muda as linhas já desenhadas, e as trilhas são contínuas', () => {
    // Histórico com merges regulares.
    const commits = Array.from({ length: 300 }, (_, i) => c(`c${i}`, ...[i + 1, ...(i % 7 === 0 ? [i + 4] : [])].filter((n) => n < 300).map((n) => `c${n}`)));
    const all = layoutGraph(commits);
    expect(layoutGraph(commits.slice(0, 200))).toEqual(all.slice(0, 200));
    for (let i = 1; i < all.length; i++) {
      const out = new Set([...all[i - 1]!.down, ...all[i - 1]!.through].map((l) => l.lane));
      const into = new Set([...all[i]!.up, ...all[i]!.through].map((l) => l.lane));
      expect(into).toEqual(out);
    }
  });
});

describe('ações', () => {
  it('caminhos vão pela entrada padrão, sem virar padrão nem opção', () => {
    const plan = planAction({ type: 'stage', paths: ['*', '-f', 'a b.txt', 'x'] }, 'main');
    expect(plan.args).toEqual(['--literal-pathspecs', 'add', '--pathspec-from-file=-', '--pathspec-file-nul']);
    expect(plan.input).toBe('*\0-f\0a b.txt\0x');
    expect(formatCommand(plan.display)).toBe('git add -- "*" -f "a b.txt" "… (+1)"');
    expect(insertableCommand(plan, 'pwsh')).toBeNull();
  });

  it('comando inserido respeita o shell e nunca se executa sozinho', () => {
    const plan = (path: string) => planAction({ type: 'discard', paths: [path] }, 'main');
    expect(insertableCommand(plan("d'água $(x).txt"), 'pwsh')).toBe("git --literal-pathspecs restore -- 'd''água $(x).txt'");
    expect(insertableCommand(plan("d'água"), 'gitbash')).toBe("git --literal-pathspecs restore -- 'd'\\''água'");
    expect(insertableCommand(plan('a b'), 'cmd')).toBe('git --literal-pathspecs restore -- "a b"');
    expect(insertableCommand(plan('%PATH%'), 'cmd')).toBeNull();
    expect(insertableCommand(plan('a "b"'), 'powershell')).toBeNull();
    expect(insertableCommand(plan('a b'), 'custom')).toBeNull();
    expect(insertableCommand(plan('a\nrm -rf x'), 'bash')).toBeNull();
  });

  it('push, pull e branches', () => {
    expect(planAction({ type: 'push', setUpstream: 'origin' }, 'feat').args).toEqual(['push', '--porcelain', '-u', 'origin', 'feat']);
    expect(planAction({ type: 'push', setUpstream: null }, 'feat').display).toEqual(['push']);
    expect(planAction({ type: 'pull', mode: 'ff' }, 'feat').args).toEqual(['pull', '--ff-only']);
    expect(planAction({ type: 'createBranch', name: 'x', start: 'abc', checkout: false }, null).args).toEqual(['branch', '--no-track', 'x', 'abc']);
  });

  it('nomes de branch', () => {
    for (const ok of ['feat/x', 'correção-1', 'a.b']) expect(branchNameProblem(ok), ok).toBeNull();
    for (const bad of ['', '-f', 'minha branch', 'a..b', 'a.lock', '/a', 'a/', 'a~1', '.a', 'HEAD', '@']) expect(branchNameProblem(bad), bad).not.toBeNull();
  });

  it('credenciais não aparecem', () => {
    expect(maskCredentials("fatal: 'https://ana:tok3n@host/r.git' e https://host/x@y")).toBe("fatal: 'https://***@host/r.git' e https://host/x@y");
  });
});
