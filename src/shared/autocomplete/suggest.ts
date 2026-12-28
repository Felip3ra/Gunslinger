import type { CommandHistoryEntry } from '../command-history';
import { samePath } from '../cd-command';
import type { PackageManager } from '../model';
import type { RunnableCommand } from '../runnable';
import { extractVariables } from '../variables';
import { locateSpec, SPECS } from './specs';
import { parseLine, quoteWord, type CommandLine, type ShellFamily } from './tokenize';

export type SuggestionSource = 'history' | 'saved' | 'project' | 'git' | 'paths' | 'specs';
export const suggestionSources: readonly SuggestionSource[] = ['history', 'saved', 'project', 'git', 'paths', 'specs'];

export const SOURCE_LABELS: Record<SuggestionSource, string> = {
  history: 'Histórico',
  saved: 'Comando salvo',
  project: 'Projeto',
  specs: 'Subcomando',
  paths: 'Arquivo',
  git: 'Branch',
};

export interface Suggestion {
  source: SuggestionSource;
  /** Linha inteira como ficaria depois de aceitar (com {variáveis}, quando `command` existe). */
  text: string;
  /** O que a lista mostra. */
  label: string;
  /** Comando com variáveis: pergunta os valores antes de inserir. */
  command?: RunnableCommand;
}

export interface ProjectScript {
  packageManager: PackageManager;
  name: string;
}

export interface SuggestContext {
  /** Texto digitado no prompt, até o cursor (que está no fim). */
  input: string;
  family: ShellFamily;
  cwd: string | null;
  now: number;
  sources: Record<SuggestionSource, boolean>;
  history: readonly CommandHistoryEntry[];
  saved: readonly RunnableCommand[];
  /** Scripts do package.json que vale na pasta atual. */
  scripts: readonly ProjectScript[];
  /** Comandos prontos do projeto que valem na pasta atual (EF, perfis, Node). */
  project: readonly RunnableCommand[];
}

export interface PathEntry {
  name: string;
  dir: boolean;
}

export const MAX_SUGGESTIONS = 10;
/** Com outras origens disponíveis, o histórico não ocupa a lista inteira. */
const HISTORY_SHARE = 5;
const HALF_LIFE_MS = 7 * 24 * 60 * 60 * 1000;
// Um caractere de controle (nome de arquivo com quebra de linha, por exemplo) viraria Enter no shell.
// eslint-disable-next-line no-control-regex
const CONTROL = /[\x00-\x1f\x7f]/;

const startsWithCI = (text: string, prefix: string): boolean => text.toLowerCase().startsWith(prefix.toLowerCase());

/** Frequência com decaimento: um uso de 7 dias atrás vale metade de um de agora. */
const frecency = (e: CommandHistoryEntry, now: number): number => e.count * 0.5 ** (Math.max(0, now - e.at) / HALF_LIFE_MS);

function historySuggestions(ctx: SuggestContext): Suggestion[] {
  const failed = (e: CommandHistoryEntry): boolean => e.exitCode !== null && e.exitCode !== 0;
  const needle = ctx.input.trim().toLowerCase();
  return ctx.history
    .filter((e) => e.command !== ctx.input && e.command.toLowerCase().includes(needle))
    .map((e) => ({ e, prefix: e.command.startsWith(ctx.input), here: samePath(e.cwd, ctx.cwd), score: frecency(e, ctx.now) }))
    .sort((a, b) => Number(b.prefix) - Number(a.prefix) || Number(failed(a.e)) - Number(failed(b.e)) || Number(b.here) - Number(a.here) || b.score - a.score)
    .map(({ e }) => ({ source: 'history', text: e.command, label: e.command }));
}

function runnableSuggestion(source: 'saved' | 'project', c: RunnableCommand): Suggestion {
  return { source, text: c.text, label: source === 'saved' ? `${c.title}: ${c.text}` : c.text, ...(extractVariables(c.text).length > 0 ? { command: c } : {}) };
}

function savedSuggestions(ctx: SuggestContext): Suggestion[] {
  const needle = ctx.input.trim().toLowerCase();
  return ctx.saved.filter((c) => c.text.toLowerCase().includes(needle) || c.title.toLowerCase().includes(needle)).map((c) => runnableSuggestion('saved', c));
}

/** `pnpm dev`/`yarn dev` são válidos, a não ser que o nome seja um subcomando do próprio gerenciador. */
function scriptCommand(script: ProjectScript, input: string, family: ShellFamily): string {
  const { packageManager: pm, name } = script;
  const short = (pm === 'pnpm' || pm === 'yarn') && !startsWithCI(input, `${pm} r`) && !SPECS[pm]?.subs?.[name];
  return `${pm} ${short ? '' : 'run '}${quoteWord(name, family)}`;
}

function projectSuggestions(ctx: SuggestContext): Suggestion[] {
  const scripts = ctx.scripts.map((s): Suggestion => {
    const text = scriptCommand(s, ctx.input, ctx.family);
    return { source: 'project', text, label: text };
  });
  const commands = ctx.project.filter((c) => !c.disabledReason && c.text).map((c) => runnableSuggestion('project', c));
  return [...scripts, ...commands].filter((s) => startsWithCI(s.text, ctx.input));
}

const replaceWord = (input: string, line: CommandLine, word: string): string => input.slice(0, line.current.start) + word;

function specSuggestions(ctx: SuggestContext, line: CommandLine): Suggestion[] {
  const { value } = line.current;
  const make = (word: string): Suggestion => {
    const text = replaceWord(ctx.input, line, word);
    return { source: 'specs', text, label: text.trimStart() };
  };
  if (line.words.length === 0) return value ? Object.keys(SPECS).filter((n) => n.startsWith(value)).map(make) : [];
  const at = locateSpec(line.words);
  if (!at) return [];
  const names = value.startsWith('-') ? at.options.filter((o) => !line.words.includes(o)) : at.subs;
  return names.filter((n) => n.startsWith(value)).map(make);
}

/** Sugestões das fontes em memória (a cada tecla). */
export function localSuggestions(ctx: SuggestContext): Suggestion[] {
  if (!ctx.input.trim()) return [];
  const line = parseLine(ctx.input, ctx.family);
  return [
    ...(ctx.sources.history ? historySuggestions(ctx) : []),
    ...(ctx.sources.saved ? savedSuggestions(ctx) : []),
    ...(ctx.sources.project ? projectSuggestions(ctx) : []),
    ...(ctx.sources.specs ? specSuggestions(ctx, line) : []),
  ];
}

/** Consultas que a linha pede às fontes do disco e do Git. */
export function remoteQueries(input: string, family: ShellFamily): { branches: boolean; pathPrefix: string | null } {
  if (!input.trim()) return { branches: false, pathPrefix: null };
  const line = parseLine(input, family);
  const { value } = line.current;
  if (value.startsWith('-')) return { branches: false, pathPrefix: null };
  const at = locateSpec(line.words);
  const looksLikePath = /[\\/]/.test(value) || value.startsWith('.');
  // `git switch feature/x`: a barra é do nome do branch.
  if (at?.arg === 'branch') return { branches: true, pathPrefix: null };
  return { branches: false, pathPrefix: !/^[a-z]+:\/\//i.test(value) && (looksLikePath || at?.arg === 'path') ? value : null };
}

export function branchSuggestions(input: string, family: ShellFamily, branches: readonly string[]): Suggestion[] {
  const line = parseLine(input, family);
  return branches
    .filter((b) => b !== line.current.value && startsWithCI(b, line.current.value))
    .map((b) => ({ source: 'git', text: replaceWord(input, line, quoteWord(b, family)), label: b }));
}

export function pathSuggestions(input: string, family: ShellFamily, entries: readonly PathEntry[]): Suggestion[] {
  const line = parseLine(input, family);
  const { value } = line.current;
  const cut = Math.max(value.lastIndexOf('/'), family === 'posix' ? -1 : value.lastIndexOf('\\')) + 1;
  const dir = value.slice(0, cut);
  const separator = family === 'cmd' && !dir.includes('/') ? '\\' : family === 'powershell' && dir.includes('\\') ? '\\' : '/';
  const onlyDirs = ['cd', 'chdir', 'pushd', 'rmdir', 'rd', 'set-location', 'sl'].includes(line.words[0]?.toLowerCase() ?? '');
  return entries
    .filter((e) => (e.dir || !onlyDirs) && startsWithCI(e.name, value.slice(cut)))
    .map((e) => {
      const name = e.name + (e.dir ? separator : '');
      const full = dir + name;
      // `~` só é expandido fora de aspas.
      const word = /^~[\\/]/.test(full) ? full.slice(0, 2) + quoteWord(full.slice(2), family) : quoteWord(full, family);
      return { source: 'paths', text: replaceWord(input, line, word), label: name };
    });
}

/** Junta as fontes: quem começa com o texto digitado primeiro, sem repetir textos, até 10 itens. */
export function rankSuggestions(input: string, all: readonly Suggestion[], canErase = true): Suggestion[] {
  const seen = new Set<string>([input]);
  const valid = all.filter((s) => {
    if (seen.has(s.text) || CONTROL.test(s.text) || (!canErase && !s.text.startsWith(input))) return false;
    seen.add(s.text);
    return true;
  });
  const order = (s: Suggestion): number => (s.text.startsWith(input) ? 0 : suggestionSources.length) + suggestionSources.indexOf(s.source);
  // sort é estável: a ordem dentro de cada fonte se mantém.
  const sorted = [...valid].sort((a, b) => order(a) - order(b));
  const others = sorted.filter((s) => s.source !== 'history').length;
  let history = Math.max(HISTORY_SHARE, MAX_SUGGESTIONS - others);
  return sorted.filter((s) => s.source !== 'history' || history-- > 0).slice(0, MAX_SUGGESTIONS);
}

/** Restante da melhor sugestão que continua exatamente o que foi digitado. */
export function inlineRest(input: string, ranked: readonly Suggestion[]): string | null {
  const best = ranked.find((s) => !s.command && s.text.length > input.length && s.text.startsWith(input));
  return best ? best.text.slice(input.length) : null;
}

export const nextWord = (rest: string): string => /^\s*\S+/.exec(rest)?.[0] ?? rest;

/**
 * O que digitar no shell para a linha `current` virar `target`: apaga só o que difere e escreve o resto.
 * Nunca contém Enter. null quando não dá para fazer isso com segurança neste shell.
 */
export function insertionFor(current: string, target: string, canErase: boolean): string | null {
  if (CONTROL.test(target)) return null;
  const from = [...current];
  const to = [...target];
  let common = 0;
  while (common < from.length && common < to.length && from[common] === to[common]) common++;
  const erase = from.length - common;
  if (erase > 0 && !canErase) return null;
  return '\x7f'.repeat(erase) + to.slice(common).join('');
}
