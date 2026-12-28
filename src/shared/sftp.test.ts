import { describe, expect, it } from 'vitest';
import { baseName, chmodApplies, formatEta, isSafeName, joinPath, modeToOctal, modeToText, parentPath, parseOctal, sortEntries, translateFsError, type FileEntry } from './sftp';
import { keepBothName, planTransfer, resolveConflicts, type ExistingItem, type SourceItem } from './sftp-plan';

describe('caminhos', () => {
  it('junta e sobe em POSIX e no Windows', () => {
    expect(joinPath('posix', '/', 'etc')).toBe('/etc');
    expect(joinPath('posix', '/var/log', 'a b')).toBe('/var/log/a b');
    expect(joinPath('win32', 'C:\\', 'src')).toBe('C:\\src');
    expect(joinPath('win32', 'C:\\src', 'x')).toBe('C:\\src\\x');
    expect(joinPath('win32', '', 'C:\\')).toBe('C:\\');
    expect(['/var/log/', '/var', '/'].map((p) => parentPath('posix', p))).toEqual(['/var', '/', null]);
    expect(['C:\\a\\b', 'C:\\a', 'C:\\', '', '\\\\srv\\share\\x', '\\\\srv\\share'].map((p) => parentPath('win32', p))).toEqual(['C:\\a', 'C:\\', '', null, '\\\\srv\\share', '']);
    expect(baseName('win32', 'C:\\a\\b.txt')).toBe('b.txt');
    expect(baseName('posix', '/a/b\\c')).toBe('b\\c');
  });
  it('nomes que escapariam da pasta ou são inválidos no Windows', () => {
    for (const bad of ['..', '.', '', 'a/b', 'a\0']) expect(isSafeName('posix', bad)).toBe(false);
    for (const bad of ['..\\..\\evil.exe', 'C:evil', 'nul', 'COM1.txt', 'fim.', 'a?b', 'x:ads']) expect(isSafeName('win32', bad)).toBe(false);
    expect(isSafeName('posix', 'a:b')).toBe(true);
    expect(isSafeName('win32', '.env')).toBe(true);
  });
});

describe('permissões', () => {
  it('converte nos dois sentidos', () => {
    expect(modeToText(0o100744)).toBe('rwxr--r--');
    expect([0o100644, 0o4755].map(modeToOctal)).toEqual(['644', '4755']);
    expect(['755', '0644', '888', '7', ''].map(parseOctal)).toEqual([0o755, 0o644, null, null, null]);
    expect([chmodApplies('files', 'file'), chmodApplies('files', 'dir'), chmodApplies('dirs', 'dir'), chmodApplies('all', 'link')]).toEqual([true, false, true, false]);
  });
});

it('erros, tempo restante e ordenação', () => {
  expect(translateFsError({ code: 3 })).toBe('Permissão negada');
  expect(translateFsError({ code: 'ENOENT' })).toContain('não encontrado');
  expect([formatEta(4.2), formatEta(65), formatEta(3700), formatEta(Infinity)]).toEqual(['5 s', '1 min 5 s', '1 h 1 min', '']);
  const e = (name: string, over: Partial<FileEntry> = {}): FileEntry => ({ name, type: 'file', size: 1, mtime: 1, hidden: false, ...over });
  const list = [e('b10', { size: 5 }), e('b2', { size: 9 }), e('z', { type: 'dir' })];
  expect(sortEntries(list, 'name', false).map((x) => x.name)).toEqual(['z', 'b2', 'b10']);
  expect(sortEntries(list, 'size', true).map((x) => x.name)).toEqual(['z', 'b2', 'b10']);
});

describe('plano de transferência', () => {
  const src = (rel: string, type: 'file' | 'dir' = 'file'): SourceItem => ({ path: `/o/${rel}`, rel: rel.split('/'), type, size: 1, mtime: 1 });
  const there = (...names: string[]): Map<string, ExistingItem> => new Map(names.map((n) => [n.replace(/\/$/, ''), { type: n.endsWith('/') ? 'dir' : 'file', size: 9, mtime: 9 }]));

  it('pastas existentes são mescladas; arquivos iguais viram conflito', () => {
    const plan = planTransfer([src('logs', 'dir'), src('logs/a.txt'), src('logs/sub', 'dir'), src('logs/sub/b.txt')], there('logs/', 'logs/a.txt'), 'posix');
    expect(plan.ops.map((o) => [o.kind, o.rel.join('/'), o.kind === 'copy' && !!o.conflict])).toEqual([
      ['copy', 'logs/a.txt', true],
      ['mkdir', 'logs/sub', false],
      ['copy', 'logs/sub/b.txt', false],
    ]);
  });

  it('nome inseguro ou de outro tipo deixa a subárvore de fora', () => {
    const plan = planTransfer([src('..\\x', 'dir'), src('..\\x/a'), src('d', 'dir'), src('d/a'), src('ok')], there('d'), 'win32');
    expect(plan.ops.map((o) => o.rel.join('/'))).toEqual(['ok']);
    expect(plan.skipped.map((s) => s.name)).toEqual(['..\\x', 'd']);
  });

  it('no Windows, nomes que só diferem em maiúsculas são conflito', () => {
    const ops = planTransfer([src('README'), src('readme')], new Map(), 'win32').ops;
    expect(ops.map((o) => o.kind === 'copy' && !!o.conflict)).toEqual([false, true]);
  });

  it('"(1)" antes da extensão, sem colidir', () => {
    expect(keepBothName('a.tar.gz', (n) => n === 'a.tar (1).gz')).toBe('a.tar (2).gz');
    expect(keepBothName('.env', () => false)).toBe('.env (1)');
  });

  it('"aplicar aos próximos" pergunta uma vez só', async () => {
    const existing = there('a', 'b', 'c');
    const plan = planTransfer([src('a'), src('x'), src('b'), src('c')], existing, 'posix');
    const asked: string[] = [];
    const ops = await resolveConflicts(plan, existing, 'posix', async (item, _t, remaining) => {
      asked.push(`${item.rel[0]}:${remaining}`);
      return item.rel[0] === 'a' ? { choice: 'skip', applyToAll: false } : { choice: 'replace', applyToAll: true };
    });
    expect(asked).toEqual(['a:2', 'b:1']);
    expect(ops!.map((o) => [o.rel.join('/'), o.kind === 'copy' && o.replace])).toEqual([['x', false], ['b', true], ['c', true]]);
  });

  it('manter os dois não usa o nome de outro item da transferência; cancelar devolve null', async () => {
    const existing = there('a.txt');
    const plan = planTransfer([src('a.txt'), src('a (1).txt')], existing, 'posix');
    const ops = await resolveConflicts(plan, existing, 'posix', async () => ({ choice: 'keepBoth', applyToAll: false }));
    expect(ops!.map((o) => o.rel.join('/'))).toEqual(['a (2).txt', 'a (1).txt']);
    expect(await resolveConflicts(plan, existing, 'posix', async () => null)).toBeNull();
  });
});
