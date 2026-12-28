import { chmodSync, existsSync, readdirSync, utimesSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MergeConflict, MergeDraft, MergePart, MergeReadResult } from '@shared/git/merge';
import { GitMerge } from './git-merge';
import { MergeDrafts } from './merge-drafts';
import { MergeMemory } from './merge-memory';
import { TestRepo } from './test-repo';

vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

let r: TestRepo;
let merge: GitMerge;
beforeEach(async () => {
  r = await TestRepo.create();
  merge = new GitMerge(r.runner, (id) => r.service.location(id), (key, work) => r.service.exclusive(key, work), new MergeDrafts(join(r.base, 'rascunhos')), new MergeMemory(join(r.base, 'memoria')));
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
});

describe('GitMerge: rascunho', () => {
  const draft = (id: string): MergeDraft => ({ id, from: 'fresh', text: 'meio\n', ranges: [{ from: 0, to: 5, choice: 'edited' }] });
  const folder = (): string => join(r.base, 'rascunhos');

  it('volta na leitura seguinte, some ao concluir e ao ser apagado', async () => {
    conflict('a\n', 'b\n', 'c\n');
    const { id, format, draft: none } = await read();
    expect(none).toBeNull();
    // A última pedida é a que fica, mesmo sem esperar pela anterior.
    void merge.keep(r.panelId, 'a.txt', { ...draft(id), text: 'velho\n' });
    expect(await merge.keep(r.panelId, 'a.txt', draft(id))).toBe(true);
    expect((await read()).draft).toEqual(draft(id));
    await merge.keep(r.panelId, 'a.txt', null);
    expect((await read()).draft).toBeNull();
    await merge.keep(r.panelId, 'a.txt', draft(id));
    expect(await merge.save(r.panelId, { path: 'a.txt', id, text: 'x\n', format })).toMatchObject({ ok: true });
    expect(readdirSync(folder())).toEqual([]);
  });

  it('o que não pôde ser guardado é lembrado até o painel fechar; arquivo estragado não atrapalha', async () => {
    conflict('a\n', 'b\n', 'c\n');
    const { id } = await read();
    await merge.keep(r.panelId, 'a.txt', draft(id));
    const [name] = readdirSync(folder());
    writeFileSync(join(folder(), name!), '{"version":1');
    expect((await read()).draft).toBeNull();
    rmSync(folder(), { recursive: true });
    writeFileSync(folder(), 'no lugar da pasta');
    expect(await merge.keep(r.panelId, 'a.txt', draft(id))).toBe(false);
    expect(merge.unsavedMerges()).toEqual(['a.txt']);
    merge.forget(r.panelId);
    expect(merge.unsavedMerges()).toEqual([]);
  });

  it('apaga só rascunhos com mais de 30 dias', async () => {
    const drafts = new MergeDrafts(folder());
    const id = 'a'.repeat(64);
    await drafts.set('k', 'novo', draft(id));
    await drafts.set('k', 'velho', draft(id));
    const [one] = readdirSync(folder());
    utimesSync(join(folder(), one!), new Date(0), new Date(0));
    writeFileSync(join(folder(), 'outro.json'), '');
    utimesSync(join(folder(), 'outro.json'), new Date(0), new Date(0));
    await drafts.prune();
    expect(existsSync(join(folder(), one!))).toBe(false);
    expect(readdirSync(folder())).toHaveLength(2);
  });
});

describe('refazer um conflito', () => {
  const redo = { type: 'redoConflict', path: 'a.txt' } as const;

  it('merge: volta aos dois lados, reconhecidos como novos; sem conflito, recusa', async () => {
    conflict(BASE, BASE.replace('2', 'dois'), BASE.replace('2', 'two'));
    expect((await r.snap()).resolved).toEqual([]);
    expect(await r.run(redo)).toMatchObject({ failure: 'stale' });
    const found = await read();
    await merge.save(r.panelId, { path: 'a.txt', id: found.id, text: 'solução\n', format: found.format });
    expect((await r.snap()).resolved).toEqual(['a.txt']);
    expect(await r.service.preview(r.panelId, redo)).toMatchObject({ command: 'git checkout --merge -- a.txt' });
    expect(await r.run(redo)).toMatchObject({ ok: true });
    expect(await r.files()).toEqual(['conflict:a.txt']);
    expect(await read()).toMatchObject({ current: null, fresh: found.fresh });
    r.git('checkout', '-q', '--ours', 'a.txt');
    r.git('add', 'a.txt');
    r.git('commit', '-q', '--no-edit');
    expect((await r.snap()).resolved).toEqual([]);
  });

  it('rebase: não oferece o conflito de um passo anterior', async () => {
    put('outro\n', 'b.txt');
    conflict('a\n', 'main\n', 'feat\n');
    r.git('merge', '--abort');
    r.git('switch', '-q', 'feat');
    put('feat b\n', 'b.txt');
    commit('b na feat');
    r.git('switch', '-q', 'main');
    put('main b\n', 'b.txt');
    commit('b na main');
    r.git('switch', '-q', 'feat');
    expect(() => r.git('rebase', '-q', 'main')).toThrow();
    put('resolvido a\n');
    r.git('add', 'a.txt');
    expect((await r.snap()).resolved).toEqual(['a.txt']);
    expect(() => r.git('-c', 'core.editor=true', 'rebase', '--continue')).toThrow();
    put('resolvido b\n', 'b.txt');
    r.git('add', 'b.txt');
    expect((await r.snap()).resolved).toEqual(['b.txt']);
    expect(await r.run(redo)).toMatchObject({ failure: 'stale' });
    expect(await r.run({ type: 'redoConflict', path: 'b.txt' })).toMatchObject({ ok: true });
  });
});
