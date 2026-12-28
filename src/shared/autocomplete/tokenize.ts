import type { ShellType } from '../model/profiles';

export type ShellFamily = 'posix' | 'powershell' | 'cmd';

export function shellFamily(type: ShellType): ShellFamily {
  if (type === 'cmd') return 'cmd';
  return type === 'powershell' || type === 'pwsh' ? 'powershell' : 'posix';
}

export interface CurrentWord {
  /** Posição da palavra na linha. */
  start: number;
  /** Texto como foi digitado, com aspas e escapes. */
  raw: string;
  /** Valor sem aspas nem escapes. */
  value: string;
}

export interface CommandLine {
  /** Palavras completas do comando atual (depois do último `|`, `&&`, `;`), antes da palavra sob o cursor. */
  words: string[];
  /** Palavra sob o cursor (vazia depois de um espaço). */
  current: CurrentWord;
}

const ESCAPE: Record<ShellFamily, string> = { posix: '\\', powershell: '`', cmd: '^' };
const OPERATORS: Record<ShellFamily, string> = { posix: '|&;', powershell: '|&;', cmd: '|&' };

/** Separa a linha (até o cursor) em palavras, com as aspas e escapes da família do shell. */
export function parseLine(line: string, family: ShellFamily): CommandLine {
  let words: string[] = [];
  let start = -1;
  let value = '';
  let quote: string | null = null;
  const open = (i: number): void => {
    if (start < 0) start = i;
  };
  for (let i = 0; i < line.length; i++) {
    const c = line[i]!;
    if (quote) {
      if (c === quote) quote = null;
      else if (quote === '"' && c === ESCAPE[family] && family !== 'cmd' && i + 1 < line.length) value += line[++i];
      else value += c;
      continue;
    }
    if (c === '"' || (c === "'" && family !== 'cmd')) {
      open(i);
      quote = c;
    } else if (c === ESCAPE[family] && i + 1 < line.length) {
      open(i);
      value += line[++i];
    } else if (/\s/.test(c)) {
      if (start >= 0) words.push(value);
      start = -1;
      value = '';
    } else if (OPERATORS[family].includes(c)) {
      words = [];
      start = -1;
      value = '';
    } else {
      open(i);
      value += c;
    }
  }
  const from = start < 0 ? line.length : start;
  return { words, current: { start: from, raw: line.slice(from), value } };
}

/** Escreve um valor de modo que o shell o leia como uma palavra só, sem interpretar nada. */
export function quoteWord(value: string, family: ShellFamily): string {
  if (/^[\p{L}\p{N}_./\\:@+=,-]+$/u.test(value) && !(family === 'posix' && value.includes('\\')) && !(family === 'powershell' && /^@|,/.test(value))) return value;
  switch (family) {
    case 'posix':
      return `'${value.replace(/'/g, String.raw`'\''`)}'`;
    case 'powershell':
      return `'${value.replace(/'/g, "''")}'`;
    case 'cmd':
      return `"${value}"`;
  }
}
