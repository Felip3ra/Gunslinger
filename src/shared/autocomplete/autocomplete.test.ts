import { describe, expect, it } from 'vitest';
import type { RunnableCommand } from '../runnable';
import { locateSpec } from './specs';
import {
  branchSuggestions,
  inlineRest,
  insertionFor,
  localSuggestions,
  nextWord,
  pathSuggestions,
  rankSuggestions,
  remoteQueries,
  type SuggestContext,
} from './suggest';
import { parseLine, quoteWord } from './tokenize';

const NOW = 1_700_000_000_000;
const DAY = 86_400_000;
const all = { history: true, saved: true, project: true, specs: true, git: true, paths: true };
const ctx = (input: string, over: Partial<SuggestContext> = {}): SuggestContext => ({
  input, family: 'posix', cwd: 'C:\\src\\loja', now: NOW, sources: all, history: [], saved: [], scripts: [], project: [], ...over,
});
const entry = (command: string, over = {}) => ({ command, cwd: 'C:\\src\\loja', at: NOW, exitCode: 0, count: 1, ...over });
const runnable = (title: string, text: string): RunnableCommand => ({
  id: title, source: 'saved', title, text, description: '', group: '', cwd: null, targetProfileId: null, projectId: null, variables: {}, confirm: false, preflight: [],
});
const suggest = (c: SuggestContext) => rankSuggestions(c.input, localSuggestions(c));

describe('parseLine', () => {
  it('respeita aspas e escapes de cada shell', () => {
    expect(parseLine(String.raw`cat a\ b 'c d' "e`, 'posix')).toEqual({ words: ['cat', 'a b', 'c d'], current: { start: 15, raw: '"e', value: 'e' } });
    expect(parseLine('gc a` b', 'powershell').current.value).toBe('a b');
    expect(parseLine("type it's", 'cmd').current.value).toBe("it's");
    expect(parseLine('cd C:\\src\\', 'cmd').current.value).toBe('C:\\src\\');
  });
  it('considera só o último comando da linha', () => {
    expect(parseLine('npm ci && git sw', 'posix')).toMatchObject({ words: ['git'], current: { start: 14, value: 'sw' } });
    expect(parseLine('git ', 'posix').current).toEqual({ start: 4, raw: '', value: '' });
  });
  it('quoteWord não deixa o shell interpretar o nome', () => {
    expect(quoteWord('src/app.ts', 'posix')).toBe('src/app.ts');
    expect(quoteWord("a'b $(x)", 'posix')).toBe(String.raw`'a'\''b $(x)'`);
    expect(quoteWord('a b', 'cmd')).toBe('"a b"');
  });
});

describe('specs', () => {
  it('navega na árvore, ignora opções e marca branches e caminhos', () => {
    expect(locateSpec(['dotnet', 'ef', '--verbose', 'migrations'])?.subs).toContain('add');
    expect(locateSpec(['git', 'switch'])?.arg).toBe('branch');
    expect(locateSpec(['git.exe', 'switch', 'main'])?.subs).toEqual([]);
    expect(locateSpec(['cd'])?.arg).toBe('path');
    expect(locateSpec(['git', 'constructor'])?.subs).toEqual([]);
    expect(locateSpec(['toString'])).toBeNull();
  });
});

describe('sugestões', () => {
  it('histórico: prefixo, mesma pasta, frequência; falhas por último e sem repetir', () => {
    const history = [
      entry('npm run lint', { exitCode: 1, count: 50 }),
      entry('npm run build', { cwd: 'D:\\outra', count: 9 }),
      entry('npm run dev'),
      entry('npm run old', { at: NOW - 60 * DAY, count: 5 }),
      entry('echo npm run x'),
    ];
    const list = suggest(ctx('npm run ', { history, sources: { ...all, specs: false } })).map((s) => s.text);
    expect(list).toEqual(['npm run dev', 'npm run old', 'npm run build', 'npm run lint', 'echo npm run x']);
  });

  it('scripts do projeto na forma curta do pnpm; npm sempre com run', () => {
    const scripts = ['dev', 'build', 'test'].map((name) => ({ packageManager: 'pnpm' as const, name }));
    const list = suggest(ctx('pnpm ', { scripts })).filter((s) => s.source === 'project');
    expect(list.map((s) => s.text)).toEqual(['pnpm dev', 'pnpm build', 'pnpm run test']);
    expect(suggest(ctx('npm run d', { scripts: [{ packageManager: 'npm', name: 'dev' }] }))[0]!.text).toBe('npm run dev');
  });

  it('comando salvo com variáveis entra na lista, nunca na sugestão inline', () => {
    const c = ctx('dotnet ef mig', { saved: [runnable('Nova migration', 'dotnet ef migrations add {nome}')], sources: { ...all, specs: false } });
    const list = suggest(c);
    expect(list[0]).toMatchObject({ source: 'saved', command: { title: 'Nova migration' } });
    expect(inlineRest(c.input, list)).toBeNull();
  });

  it('a lista tem no máximo 10 e o histórico não esconde as outras origens', () => {
    const history = Array.from({ length: 20 }, (_, i) => entry(`git x${i}`));
    const list = suggest(ctx('git ', { history }));
    expect(list).toHaveLength(10);
    expect(list.filter((s) => s.source === 'history')).toHaveLength(5);
    expect(suggest(ctx('git x', { history })).filter((s) => s.source === 'history')).toHaveLength(10);
  });

  it('fontes desligadas não aparecem; linha vazia não sugere', () => {
    expect(suggest(ctx('git ', { sources: { ...all, specs: false } }))).toEqual([]);
    expect(suggest(ctx('  '))).toEqual([]);
  });

  it('branches e caminhos', () => {
    expect(remoteQueries('git switch feature/p', 'posix')).toEqual({ branches: true, pathPrefix: null });
    expect(remoteQueries('cd s', 'posix')).toEqual({ branches: false, pathPrefix: 's' });
    expect(remoteQueries('curl https://x/y', 'posix').pathPrefix).toBeNull();
    const list = rankSuggestions('git switch fe', branchSuggestions('git switch fe', 'posix', ['main', 'feature/pedidos']));
    expect(inlineRest('git switch fe', list)).toBe('ature/pedidos');
    const entries = [{ name: 'src', dir: true }, { name: 'setup.txt', dir: false }, { name: 'Sala 1', dir: true }];
    expect(pathSuggestions('cd s', 'posix', entries).map((s) => s.text)).toEqual(['cd src/', "cd 'Sala 1/'"]);
    expect(pathSuggestions('type .\\s', 'cmd', entries).map((s) => s.text)).toEqual(['type .\\src\\', 'type .\\setup.txt', 'type ".\\Sala 1\\"']);
  });

  it('nome com quebra de linha nunca chega ao shell', () => {
    const evil = pathSuggestions('cat ', 'posix', [{ name: 'x\nrm -rf', dir: false }]);
    expect(rankSuggestions('cat ', evil)).toEqual([]);
    expect(insertionFor('cat ', 'cat x\r', true)).toBeNull();
  });
});

describe('inserção', () => {
  it('acrescenta o resto ou troca só o que difere', () => {
    expect(insertionFor('git sw', 'git switch', true)).toBe('itch');
    expect(insertionFor('cd s', "cd 'Sala 1/'", true)).toBe("\x7f'Sala 1/'");
    expect(insertionFor('cd s', 'cd Src/', false)).toBeNull();
    expect(insertionFor('x😀', 'y', true)).toBe('\x7f\x7fy');
  });
  it('próxima palavra', () => {
    expect(nextWord(' update --project x')).toBe(' update');
    expect(nextWord('ature')).toBe('ature');
  });
});
