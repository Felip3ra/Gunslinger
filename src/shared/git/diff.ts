import type { DiffHunk, GitDiff } from './types';

export const DIFF_MAX_BYTES = 1024 * 1024;
export const DIFF_MAX_LINES = 5000;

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
