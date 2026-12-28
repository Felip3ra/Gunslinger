import { wordDiff, type TextRange } from './merge';
import type { DiffHunk, DiffLine, GitDiff } from './types';

export const DIFF_MAX_BYTES = 1024 * 1024;
export const DIFF_MAX_LINES = 5000;

/** Cada linha removida com a que entrou no lugar dela, pela posição (índices em `lines`). */
export function pairLines(lines: readonly DiffLine[]): Map<number, number> {
  const pairs = new Map<number, number>();
  for (let i = 0; i < lines.length; ) {
    const [removed, added]: [number[], number[]] = [[], []];
    for (; i < lines.length && lines[i]!.type !== 'context'; i++) {
      if (lines[i]!.type === 'del') removed.push(i);
      if (lines[i]!.type === 'add') added.push(i);
    }
    for (let k = 0; k < Math.min(removed.length, added.length); k++) {
      pairs.set(removed[k]!, added[k]!);
      pairs.set(added[k]!, removed[k]!);
    }
    i++;
  }
  return pairs;
}

export interface SideRow {
  /** Índices em `lines`; null: não há linha desse lado. */
  left: number | null;
  right: number | null;
}

/** As linhas de um trecho com o antes à esquerda e o depois à direita. */
export function sideRows(lines: readonly DiffLine[]): SideRow[] {
  const rows: SideRow[] = [];
  for (let i = 0; i < lines.length; ) {
    if (lines[i]!.type === 'context') {
      rows.push({ left: i, right: i++ });
      continue;
    }
    const [removed, added]: [number[], number[]] = [[], []];
    let side = removed;
    for (; i < lines.length && lines[i]!.type !== 'context'; i++) {
      const { type } = lines[i]!;
      // O aviso de fim de arquivo é do lado da linha acima dele.
      if (type !== 'note') side = type === 'del' ? removed : added;
      side.push(i);
    }
    for (let k = 0; k < Math.max(removed.length, added.length); k++) rows.push({ left: removed[k] ?? null, right: added[k] ?? null });
  }
  return rows;
}

/** Acima disto a linha é outra, e destacar quase tudo só atrapalha. */
const MOSTLY_CHANGED = 0.7;
const MAX_WORDS_LINE = 1000;

/** Partes que mudaram entre a linha antiga e a nova; null se não vale destacar. */
export function changedWords(before: string, after: string): { before: TextRange[]; after: TextRange[] } | null {
  if (before === after || before.length > MAX_WORDS_LINE || after.length > MAX_WORDS_LINE) return null;
  const { ours, theirs } = wordDiff(before, after);
  const share = (ranges: TextRange[], text: string): number => ranges.reduce((sum, r) => sum + text.slice(r.from, r.to).trim().length, 0) / Math.max(1, text.trim().length);
  return Math.min(share(ours, before), share(theirs, after)) > MOSTLY_CHANGED ? null : { before: ours, after: theirs };
}

const HUNK = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@ ?(.*)$/;

/** Interpreta o diff unificado de um arquivo. */
export function parseDiff(text: string): GitDiff {
  const lines = text.split('\n');
  const hunks: DiffHunk[] = [];
  let i = 0;
  while (i < lines.length && !lines[i]!.startsWith('@@ ')) {
    if (/^Binary files .* differ\r?$/.test(lines[i]!) || lines[i]!.startsWith('GIT binary patch')) return { kind: 'binary' };
    i++;
  }
  while (i < lines.length) {
    const m = HUNK.exec(lines[i]!.replace(/\r$/, ''));
    if (!m) {
      i++;
      continue;
    }
    i++;
    let [oldLine, newLine] = [Number(m[1]), Number(m[3])];
    // As contagens dizem onde o trecho acaba: uma linha do arquivo pode se parecer com um cabeçalho.
    let [oldLeft, newLeft] = [Number(m[2] ?? 1), Number(m[4] ?? 1)];
    const hunk: DiffHunk = { heading: m[5] ?? '', oldStart: oldLine, newStart: newLine, lines: [] };
    hunks.push(hunk);
    while (i < lines.length && (oldLeft > 0 || newLeft > 0 || lines[i]!.startsWith('\\'))) {
      const line = lines[i++]!;
      const body = line.slice(1).replace(/\r$/, '');
      if (line.startsWith('+')) {
        hunk.lines.push({ type: 'add', text: body, oldLine: null, newLine: newLine++ });
        newLeft--;
      } else if (line.startsWith('-')) {
        hunk.lines.push({ type: 'del', text: body, oldLine: oldLine++, newLine: null });
        oldLeft--;
      } else if (line.startsWith('\\')) hunk.lines.push({ type: 'note', text: 'Sem quebra de linha no fim do arquivo', oldLine: null, newLine: null });
      else {
        hunk.lines.push({ type: 'context', text: body, oldLine: oldLine++, newLine: newLine++ });
        oldLeft--;
        newLeft--;
      }
    }
  }
  return { kind: 'text', hunks, id: null };
}
