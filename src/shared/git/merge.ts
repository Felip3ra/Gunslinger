/**
 * Conflitos de um arquivo em trechos. Aqui o texto é sempre com `\n` e sem BOM; o main cuida do
 * que o arquivo tinha de verdade. "ours" e "theirs" são os lados do Git (num rebase, trocados).
 */

import type { MergeSolution } from './assist';

export interface MergeConflict {
  ours: string;
  /** O que havia antes dos dois lados. */
  base: string;
  theirs: string;
}
/** Texto que o Git já juntou ou um conflito, na ordem do arquivo. */
export type MergePart = string | MergeConflict;
export interface MergeSources {
  ours: string;
  base: string;
  theirs: string;
}

export interface MergeFormat {
  eol: '\n' | '\r\n';
  bom: boolean;
  encoding: 'utf-8' | 'windows-1252';
}

export type MergeChoice = 'ours' | 'theirs' | 'oursFirst' | 'theirsFirst' | 'ignored' | 'remembered' | 'edited';
export interface MergeRange {
  /** Posições no resultado, sempre em começo de linha (ou no fim do texto). */
  from: number;
  to: number;
  /** null: ainda não decidido. */
  choice: MergeChoice | null;
}
/** Trabalho não concluído, guardado para depois. */
export interface MergeDraft {
  /** `id` da leitura de que ele partiu. */
  id: string;
  /** De onde: das duas versões ou do arquivo já mexido. */
  from: 'fresh' | 'current';
  text: string;
  ranges: MergeRange[];
}

export type MergeReadResult =
  | {
      ok: true;
      /** Identifica as versões e o arquivo lidos; gravar com outro é recusado. */
      id: string;
      sources: MergeSources;
      fresh: MergePart[];
      /** O arquivo já foi mexido por fora: o que está nele. */
      current: MergePart[] | null;
      format: MergeFormat;
      markerSize: number;
      /** Conflitos daqui que a pessoa já resolveu antes. */
      remembered: MergeSolution[];
      /** Pode ser de um conflito que mudou: vale só se o `id` for o mesmo. */
      draft: MergeDraft | null;
    }
  | { ok: false; message: string };

export interface MergeSaveRequest {
  path: string;
  id: string;
  text: string;
  format: MergeFormat;
  /** O que ficou em cada conflito, para sugerir se ele voltar. */
  solutions?: MergeSolution[];
}
export type MergeSaveResult = { ok: true; command: string } | { ok: false; reason: 'stale' | 'encoding' | 'error'; message: string };

export const MERGE_MAX_BYTES = 2 * 1024 * 1024;
export const MERGE_MAX_LINES = 20_000;

/** Linhas com a própria quebra, para nada se perder. */
export const mergeLines = (text: string): string[] => text.match(/[^\n]*\n|[^\n]+$/g) ?? [];
const closed = (text: string): string => (text === '' || text.endsWith('\n') ? text : `${text}\n`);

/** Um texto depois do outro, sem grudar a última linha de um na primeira do outro. */
export const joinText = (a: string, b: string): string => (b === '' ? a : closed(a) + b);

/** Trechos em que duas listas diferem: `a[aFrom, aTo)` no lugar de `b[bFrom, bTo)`. */
export interface DiffRun {
  aFrom: number;
  aTo: number;
  bFrom: number;
  bTo: number;
}

/** Diferença mínima (Myers); acima de `maxEdits`, tudo entre o começo e o fim em comum conta como diferente. */
export function diffRuns(a: readonly string[], b: readonly string[], maxEdits = 1000): DiffRun[] {
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start++;
  let [aEnd, bEnd] = [a.length, b.length];
  while (aEnd > start && bEnd > start && a[aEnd - 1] === b[bEnd - 1]) [aEnd, bEnd] = [aEnd - 1, bEnd - 1];
  const [n, m] = [aEnd - start, bEnd - start];
  if (n === 0 && m === 0) return [];
  const whole = [{ aFrom: start, aTo: aEnd, bFrom: start, bTo: bEnd }];
  if (n === 0 || m === 0) return whole;

  const max = Math.min(n + m, maxEdits);
  const v = new Int32Array(2 * max + 3);
  const at = max + 1;
  const trace: Int32Array[] = [];
  for (let d = 0; d <= max; d++) {
    trace.push(v.slice(at - d - 1, at + d + 2));
    for (let k = -d; k <= d; k += 2) {
      let x = k === -d || (k !== d && v[at + k - 1]! < v[at + k + 1]!) ? v[at + k + 1]! : v[at + k - 1]! + 1;
      while (x < n && x - k < m && a[start + x] === b[start + x - k]) x++;
      v[at + k] = x;
      if (x < n || x - k < m) continue;
      // Volta pelo caminho, juntando edições vizinhas.
      const runs: DiffRun[] = [];
      let [cx, cy] = [n, m];
      for (let e = d; e > 0; e--) {
        const old = trace[e]!;
        const get = (diagonal: number): number => old[diagonal + e + 1]!;
        const ck = cx - cy;
        const from = ck === -e || (ck !== e && get(ck - 1) < get(ck + 1)) ? ck + 1 : ck - 1;
        const [px, py] = [get(from), get(from) - from];
        const [ex, ey] = from > ck ? [px, py + 1] : [px + 1, py];
        const next = runs[0];
        if (next && next.aFrom === start + ex && next.bFrom === start + ey) [next.aFrom, next.bFrom] = [start + px, start + py];
        else runs.unshift({ aFrom: start + px, aTo: start + ex, bFrom: start + py, bTo: start + ey });
        [cx, cy] = [px, py];
      }
      return runs;
    }
  }
  return whole;
}

/** Posição em `b` que corresponde a uma de `a`. `end`: o fim de um trecho (senão, o começo). */
function across(runs: readonly DiffRun[], index: number, end: boolean): number {
  let shift = 0;
  for (const r of runs) {
    if (index < r.aFrom || (index === r.aFrom && !end)) break;
    // No meio de uma diferença não há correspondência exata: vale a ponta dela.
    if (index < r.aTo) return end ? r.bTo : r.bFrom;
    shift = r.bTo - r.aTo;
  }
  return index + shift;
}

/** Tira do conflito as linhas que os dois lados têm em comum nas pontas: nelas não há o que decidir. */
function trim(c: MergeConflict): MergePart[] {
  const [a, b] = [mergeLines(c.ours), mergeLines(c.theirs)];
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start++;
  let end = 0;
  while (end < a.length - start && end < b.length - start && a[a.length - 1 - end] === b[b.length - 1 - end]) end++;
  // A base perde as mesmas linhas, quando as tem: senão, apareceriam duas vezes no resultado.
  const base = mergeLines(c.base);
  let baseStart = 0;
  while (baseStart < start && baseStart < base.length && base[baseStart] === a[baseStart]) baseStart++;
  let baseEnd = 0;
  while (baseEnd < end && baseEnd < base.length - baseStart && base[base.length - 1 - baseEnd] === a[a.length - 1 - baseEnd]) baseEnd++;
  const middle = { ours: a.slice(start, a.length - end).join(''), base: base.slice(baseStart, base.length - baseEnd).join(''), theirs: b.slice(start, b.length - end).join('') };
  const same = middle.ours === '' && middle.theirs === '';
  return [a.slice(0, start).join(''), ...(same ? [] : [middle]), a.slice(a.length - end).join('')];
}

/** Junta textos vizinhos e descarta os vazios. */
function tidy(parts: MergePart[]): MergePart[] {
  const out: MergePart[] = [];
  for (const p of parts) {
    if (p === '') continue;
    const last = out.at(-1);
    if (typeof p === 'string' && typeof last === 'string') out[out.length - 1] = last + p;
    else out.push(p);
  }
  return out;
}

/** O Git fecha com `\n` a última linha de cada lado antes de uma marca, mesmo que o arquivo não termine assim. */
function reopen(parts: MergePart[], sources: MergeSources): MergePart[] {
  const last = parts.at(-1);
  if (last === undefined || typeof last === 'string') return parts;
  const open = (part: string, source: string): string => (source !== '' && !source.endsWith('\n') && part.endsWith('\n') ? part.slice(0, -1) : part);
  return [...parts.slice(0, -1), { ours: open(last.ours, sources.ours), base: open(last.base, sources.base), theirs: open(last.theirs, sources.theirs) }];
}

const longestRun = (line: string): number => /^(<+|=+|>+|\|+)/.exec(line)?.[0].length ?? 0;
/** Tamanho de marca que nenhuma linha das versões imita. */
export const markerSize = (sources: MergeSources): number =>
  Object.values(sources)
    .flatMap((t: string) => mergeLines(t))
    .reduce((max, line) => Math.max(max, longestRun(line)), 14) + 1;

/** Interpreta `git merge-file -p --diff3 --marker-size=<size>`, com o tamanho de `markerSize`. */
export function parseMergeFile(output: string, size: number, sources: MergeSources): MergePart[] {
  const parts: MergePart[] = [];
  let side: keyof MergeConflict | null = null;
  let conflict: Record<keyof MergeConflict, string[]> = { ours: [], base: [], theirs: [] };
  let text: string[] = [];
  const is = (line: string, mark: string): boolean => line.startsWith(mark.repeat(size));
  for (const line of mergeLines(output)) {
    if (!side && is(line, '<')) {
      parts.push(text.join(''));
      [text, side, conflict] = [[], 'ours', { ours: [], base: [], theirs: [] }];
    } else if (side === 'ours' && is(line, '|')) side = 'base';
    else if (side && side !== 'theirs' && is(line, '=')) side = 'theirs';
    else if (side === 'theirs' && is(line, '>')) {
      parts.push({ ours: conflict.ours.join(''), base: conflict.base.join(''), theirs: conflict.theirs.join('') });
      side = null;
    } else (side ? conflict[side] : text).push(line);
  }
  parts.push(text.join(''));
  return tidy(reopen(tidy(parts), sources).flatMap((p) => (typeof p === 'string' ? [p] : trim(p))));
}

const project = (parts: readonly MergePart[], side: 'ours' | 'theirs'): string => parts.map((p) => (typeof p === 'string' ? p : p[side])).join('');

const marker = (line: string, mark: string, size: number): boolean => line.startsWith(mark.repeat(size)) && /^(?: .*)?\n?$/.test(line.slice(size));

/** Linhas que são marcas do Git, e não conteúdo de uma das versões. */
export function hasMarkers(text: string, sources: MergeSources, size = 7): boolean {
  const known = new Set(Object.values(sources).flatMap((t: string) => mergeLines(closed(t))));
  return mergeLines(closed(text)).some((l) => (marker(l, '<', size) || marker(l, '>', size)) && !known.has(l));
}

/**
 * O arquivo como está na pasta, com as marcas que o Git deixou. Marcas incompletas (alguém apagou uma
 * delas) ficam como texto.
 */
export function parseWorking(text: string, sources: MergeSources, size: number): MergePart[] {
  const known = new Set(Object.values(sources).flatMap((t: string) => mergeLines(closed(t))));
  const lines = mergeLines(text);
  const within = (part: string, source: string): boolean => `\n${closed(source)}`.includes(`\n${part}`);
  const parts: MergePart[] = [];
  let plain = 0;
  for (let i = 0; i < lines.length; i++) {
    if (!marker(lines[i]!, '<', size) || known.has(lines[i]!)) continue;
    let end = i + 1;
    while (end < lines.length && (!marker(closed(lines[end]!), '>', size) || known.has(closed(lines[end]!)))) end++;
    if (end === lines.length) break;
    // `=======` também sublinha títulos: vale a divisão em que cada parte existe no lado dela.
    const splits: { conflict: MergeConflict; base: boolean }[] = [];
    for (let s = i + 1; s < end; s++) {
      if (lines[s] !== `${'='.repeat(size)}\n`) continue;
      const b = lines.findIndex((l, j) => j > i && j < s && marker(l, '|', size) && !known.has(l));
      splits.push({ conflict: { ours: lines.slice(i + 1, b < 0 ? s : b).join(''), base: b < 0 ? '' : lines.slice(b + 1, s).join(''), theirs: lines.slice(s + 1, end).join('') }, base: b >= 0 });
    }
    const split = splits.find(({ conflict: c }) => within(c.ours, sources.ours) && within(c.theirs, sources.theirs)) ?? splits[0];
    if (!split) continue;
    parts.push(lines.slice(plain, i).join(''), split.base ? split.conflict : { ...split.conflict, base: NO_BASE });
    plain = end + 1;
    i = end;
  }
  parts.push(lines.slice(plain).join(''));
  return withBase(reopen(tidy(parts), sources), sources);
}

/** Marca interna: o estilo padrão do Git não escreve a base no arquivo. */
const NO_BASE = '\0';

function withBase(parts: MergePart[], sources: MergeSources): MergePart[] {
  const base = mergeLines(sources.base);
  const missing = parts.some((p) => typeof p !== 'string' && p.base.startsWith(NO_BASE));
  const runs = missing ? diffRuns(mergeLines(sources.ours), base) : [];
  const ranges = missing ? locate(parts, sources.ours, 'ours') : [];
  let n = 0;
  return tidy(
    parts.flatMap((p) => {
      if (typeof p === 'string') return [p];
      const r = ranges[n++];
      return trim(r && p.base.startsWith(NO_BASE) ? { ...p, base: base.slice(across(runs, r.from, false), across(runs, r.to, true)).join('') } : p);
    }),
  );
}

/** O arquivo é o que o Git deixou? O estilo das marcas pode dividir os conflitos de outro jeito, mas os lados são os mesmos. */
export function isUntouched(working: readonly MergePart[], fresh: readonly MergePart[]): boolean {
  if (working.some((p) => typeof p !== 'string') !== fresh.some((p) => typeof p !== 'string')) return false;
  return project(working, 'ours') === project(fresh, 'ours') && project(working, 'theirs') === project(fresh, 'theirs');
}

export interface LineRange {
  /** Primeira linha (de 0) e a seguinte à última. */
  from: number;
  to: number;
}

/** Onde cada conflito está no texto inteiro de um dos lados. */
export function locate(parts: readonly MergePart[], source: string, side: keyof MergeConflict): LineRange[] {
  const lines = mergeLines(source).map(closed);
  const merged: string[] = [];
  const found: { at: number; lines: string[] }[] = [];
  for (const p of parts) {
    const own = mergeLines(typeof p === 'string' ? p : p[side]).map(closed);
    if (typeof p !== 'string') found.push({ at: merged.length, lines: own });
    merged.push(...own);
  }
  const runs = diffRuns(merged, lines);
  let last = 0;
  return found.map(({ at, lines: own }) => {
    const guess = Math.max(last, across(runs, at, false));
    const fits = (i: number): boolean => i >= last && i + own.length <= lines.length && own.every((l, j) => lines[i + j] === l);
    let from = Math.min(guess, lines.length);
    // O lado inteiro tem as linhas do conflito em algum ponto; o mais perto do esperado é o certo.
    if (own.length > 0) for (let d = 0; d <= lines.length; d++) {
      const hit = [guess + d, guess - d].find(fits);
      if (hit === undefined) continue;
      from = hit;
      break;
    }
    last = Math.min(lines.length, from + own.length);
    return { from, to: last };
  });
}

/** Palavras, espaços e símbolos. */
const tokens = (text: string): string[] => text.match(/[\p{L}\p{N}_]+|\s+|[^\p{L}\p{N}_\s]/gu) ?? [];

export interface TextRange {
  from: number;
  to: number;
}

/** O que difere entre os dois lados de um conflito, em posições de cada texto. */
export function wordDiff(ours: string, theirs: string): { ours: TextRange[]; theirs: TextRange[] } {
  const [a, b] = [tokens(ours), tokens(theirs)];
  const offsets = (list: string[]): number[] => {
    let sum = 0;
    return [0, ...list.map((t) => (sum += t.length))];
  };
  const [ao, bo] = [offsets(a), offsets(b)];
  const runs = diffRuns(a, b, 400);
  const pick = (from: number, to: number): TextRange[] => (from < to ? [{ from, to }] : []);
  return { ours: runs.flatMap((r) => pick(ao[r.aFrom]!, ao[r.aTo]!)), theirs: runs.flatMap((r) => pick(bo[r.bFrom]!, bo[r.bTo]!)) };
}

/** Os dois lados mudaram a mesma linha: juntar um depois do outro costuma precisar de ajuste. */
export function sameLineChanged({ ours, base, theirs }: MergeConflict): boolean {
  const lines = mergeLines(base);
  const touched = (side: string): Set<number> => new Set(diffRuns(lines, mergeLines(side)).flatMap((r) => (r.bFrom < r.bTo ? Array.from({ length: r.aTo - r.aFrom }, (_, i) => r.aFrom + i) : [])));
  const [a, b] = [touched(ours), touched(theirs)];
  return [...a].some((i) => b.has(i) && lines[i]!.trim() !== '');
}
