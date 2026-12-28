import { chmodSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MergeConflict, MergePart, MergeReadResult } from '@shared/git/merge';
import { GitMerge } from './git-merge';
import { TestRepo } from './test-repo';

vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

let r: TestRepo;
let merge: GitMerge;
beforeEach(async () => {
  r = await TestRepo.create();
  merge = new GitMerge(r.runner, (id) => r.service.location(id), (key, work) => r.service.exclusive(key, work));
});
afterEach(() => r.dispose());

type Read = Extract<MergeReadResult, { ok: true }>;
const read = async (path = 'a.txt'): Promise<Read> => {
  const result = await merge.read(r.panelId, path);
  if (!result.ok) throw new Error(result.message);
  return result;
};
const conflicts = (parts: MergePart[]): MergeConflict[] => parts.filter((p) => typeof p !== 'string');
const pick = (parts: MergePart[], side: keyof MergeConflict): string => parts.map((p) => (typeof p === 'string' ? p : p[side])).join('');
const bytes = (name = 'a.txt'): Buffer => readFileSync(join(r.dir, name));
const put = (content: string | Buffer, name = 'a.txt'): void => writeFileSync(join(r.dir, name), content);
const commit = (message: string): void => {
  r.git('add', '-A');
  r.git('commit', '-q', '-m', message);
};

/** Deixa a.txt em conflito num merge de `feat` em `main`. */
function conflict(base: string | Buffer | null, ours: string | Buffer, theirs: string | Buffer): void {
  put('x', 'outro.txt');
  if (base !== null) put(base);
  commit('base');
  r.git('switch', '-q', '-c', 'feat');
  put(theirs);
  commit('na feat');
  r.git('switch', '-q', 'main');
  put(ours);
  commit('na main');
  expect(() => r.git('merge', '-q', 'feat')).toThrow();
}

const BASE = 'topo\n1\n2\n3\n4\n5\n6\n7\nfim\n';

describe('GitMerge: ler', () => {
  it('merge: junta o que não conflita, traz a base e não muda nada', async () => {
    conflict(BASE, BASE.replace('2', 'dois').replace('topo', 'TOPO'), BASE.replace('2', 'two').replace('fim', 'FIM'));
    const before = bytes();
    const found = await read();
    expect(found).toMatchObject({ current: null, format: { eol: '\n', bom: false, encoding: 'utf-8' } });
    expect(found.fresh).toEqual(['TOPO\n1\n', { ours: 'dois\n', base: '2\n', theirs: 'two\n' }, '3\n4\n5\n6\n7\nFIM\n']);
    expect(bytes()).toEqual(before);
    expect(r.git('status', '--porcelain')).toBe('UU a.txt');
  });

  it.each(['merge', 'diff3'])('o arquivo que o Git deixou é reconhecido no estilo %s, com CRLF convertido por autocrlf', async (style) => {
    r.git('config', 'merge.conflictStyle', style);
    r.git('config', 'core.autocrlf', 'true');
    // Os dois lados acrescentam a mesma linha junto da que conflita: cada estilo divide de um jeito.
    conflict('a\r\nb\r\nc\r\n', 'a\r\nigual\r\nb1\r\n}\r\nx\r\nc\r\n', 'a\r\nigual\r\nb2\r\n}\r\ny\r\nc\r\n');
    const found = await read();
    expect(found).toMatchObject({ current: null, format: { eol: '\r\n' } });
    expect(await merge.save(r.panelId, { path: 'a.txt', id: found.id, text: pick(found.fresh, 'theirs'), format: found.format })).toEqual({ ok: true, command: 'git add -- a.txt' });
    expect(bytes().toString()).toBe('a\r\nigual\r\nb2\r\n}\r\ny\r\nc\r\n');
    expect(await r.files()).toEqual(['staged:a.txt']);
  });

  it('arquivo criado dos dois lados, sem quebra no fim', async () => {
    conflict(null, 'meu', 'dele');
    expect((await read()).fresh).toEqual([{ ours: 'meu', base: '', theirs: 'dele' }]);
    expect((await read()).current).toBeNull();
  });

  it('metade resolvida por fora: traz o que está no arquivo e o recomeço', async () => {
    conflict(BASE, BASE.replace('2', 'dois').replace('fim', 'final'), BASE.replace('2', 'two').replace('fim', 'end'));
    put(bytes().toString().replace(/<{7}[^>]*dois\n[^>]*>{7} feat\n/, 'à mão\n'));
    const found = await read();
    expect(conflicts(found.fresh)).toHaveLength(2);
    expect(found.current).toEqual(['topo\n1\nà mão\n3\n4\n5\n6\n7\n', { ours: 'final\n', base: 'fim\n', theirs: 'end\n' }]);
  });

  it('rebase, cópia e stash: cada lado tem o texto de quem o escreveu', async () => {
    conflict(BASE, BASE.replace('2', 'main'), BASE.replace('2', 'feat'));
    r.git('merge', '--abort');
    const feat = r.hash('feat');
    r.git('switch', '-q', 'feat');
    expect(() => r.git('rebase', '-q', 'main')).toThrow();
    expect((await r.snap()).sides!.theirs).toContain('feat (');
    expect(conflicts((await read()).fresh)).toEqual([{ ours: 'main\n', base: '2\n', theirs: 'feat\n' }]);
    r.git('rebase', '--abort');
    r.git('switch', '-q', 'main');
    expect(() => r.git('cherry-pick', feat)).toThrow();
    expect(conflicts((await read()).fresh)).toEqual([{ ours: 'main\n', base: '2\n', theirs: 'feat\n' }]);
    r.git('cherry-pick', '--abort');
    r.git('switch', '-q', 'feat');
    put(BASE.replace('2', 'guardado'));
    r.git('stash', '-q');
    r.git('switch', '-q', 'main');
    expect(() => r.git('stash', 'pop')).toThrow();
    expect(conflicts((await read()).fresh)[0]).toMatchObject({ ours: 'main\n', theirs: 'guardado\n' });
  });

  it('explica o que não abre', async () => {
    const message = async (path = 'a.txt'): Promise<string> => {
      const result = await merge.read(r.panelId, path);
      return result.ok ? 'abriu' : result.message;
    };
    const again = (base: string | Buffer, ours: string | Buffer, theirs: string | Buffer): void => {
      r.git('reset', '-q', '--hard', r.git('rev-list', '--max-parents=0', 'HEAD').split('\n')[0]!);
      r.git('branch', '-q', '-D', 'feat');
      conflict(base, ours, theirs);
    };
    conflict(Buffer.from([0, 1]), Buffer.from([0, 2]), Buffer.from([0, 3]));
    expect(await message()).toContain('binário');
    expect(await message('outro.txt')).toContain('não está mais em conflito');
    again('a\n', 'b\r\nb\n', 'c\n');
    expect(await message()).toContain('mistura');
    again('a\n', 'b\n', 'c\r\n');
    expect(await message()).toContain('fins de linha diferentes');
    again('a\n', 'é\n', Buffer.from([0xe1, 0x0a]));
    expect(await message()).toContain('codificações diferentes');
    again('a\n', '1\n'.repeat(20_001), '2\n');
    expect(await message()).toContain('grande demais');
  });
});

describe('GitMerge: gravar', () => {
  it('mantém BOM, Windows-1252 byte a byte e a permissão', async () => {
    const line = (word: string): Buffer => Buffer.concat([Buffer.from('x\r\n'), Buffer.from([0xe9, 0x20, 0x81, 0x80]), Buffer.from(`\r\n${word}\r\n`)]);
    conflict(line('base'), line('meu'), line('dele'));
    chmodSync(join(r.dir, 'a.txt'), 0o755);
    const { mode } = statSync(join(r.dir, 'a.txt'));
    const found = await read();
    expect(found.format).toEqual({ eol: '\r\n', bom: false, encoding: 'windows-1252' });
    const request = { path: 'a.txt', id: found.id, format: found.format };
    const before = bytes();
    expect(await merge.save(r.panelId, { ...request, text: `${pick(found.fresh, 'ours')}日本` })).toMatchObject({ reason: 'encoding' });
    expect(bytes()).toEqual(before);
    expect(await merge.save(r.panelId, { ...request, text: pick(found.fresh, 'ours') })).toMatchObject({ ok: true });
    expect(bytes()).toEqual(line('meu'));
    expect(statSync(join(r.dir, 'a.txt')).mode).toBe(mode);
  });

  it('BOM em UTF-8 volta', async () => {
    conflict('\uFEFFa\n', '\uFEFFé\n', '\uFEFFc\n');
    const found = await read();
    expect(found.fresh).toEqual([{ ours: 'é\n', base: 'a\n', theirs: 'c\n' }]);
    await merge.save(r.panelId, { path: 'a.txt', id: found.id, text: 'é\nc\n', format: found.format });
    expect(bytes().toString()).toBe('\uFEFFé\nc\n');
  });

  it('recusa se o arquivo mudou, se o conflito acabou ou se o índice está preso', async () => {
    conflict('a\n', 'b\n', 'c\n');
    const found = await read();
    const request = { path: 'a.txt', id: found.id, text: 'novo\n', format: found.format };
    const left = bytes();
    put('por fora\n');
    expect(await merge.save(r.panelId, request)).toMatchObject({ reason: 'stale' });
    expect(bytes().toString()).toBe('por fora\n');
    put(left);
    const lock = join(r.dir, '.git', 'index.lock');
    writeFileSync(lock, '');
    expect(await merge.save(r.panelId, request)).toMatchObject({ reason: 'error' });
    expect(bytes()).toEqual(left);
    rmSync(lock);
    expect(await merge.save(r.panelId, request)).toMatchObject({ ok: true });
    expect(await merge.save(r.panelId, request)).toMatchObject({ reason: 'stale' });
  });

  it('lembra o que não foi gravado até o painel fechar', () => {
    merge.setUnsaved('p', ['a.txt']);
    merge.setUnsaved('q', ['a.txt', 'b.txt']);
    expect(merge.unsavedMerges()).toEqual(['a.txt', 'b.txt']);
    merge.forget('q');
    merge.setUnsaved('p', []);
    expect(merge.unsavedMerges()).toEqual([]);
  });
});
