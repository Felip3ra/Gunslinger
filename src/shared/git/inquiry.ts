import { parseNameStatus } from './status';
import type { GitCommit } from './types';

/** Perguntas sobre o histórico; as respostas são listas de commits. */
export type GitQuery =
  | { kind: 'search'; by: 'message' | 'author' | 'file' | 'content'; text: string }
  /** `hash` null: a partir do commit atual. */
  | { kind: 'file'; path: string; hash: string | null }
  | { kind: 'reflog' }
  /** Commits de `to` que `from` não tem. */
  | { kind: 'between'; from: string; to: string };

export interface GitFound extends GitCommit {
  /** Histórico de arquivo: o nome dele naquele commit. */
  path?: string;
  /** Reflog: o que aconteceu. */
  note?: string;
  /** Reflog: nenhuma branch ou tag alcança o commit. */
  lost?: boolean;
}
export type GitInquiryResult = { ok: true; found: GitFound[]; more: boolean } | { ok: false; message: string };

export interface BlameLine {
  /** Índice em `commits`. */
  commit: number;
  text: string;
}
export interface BlameCommit {
  /** null: linha ainda não commitada. */
  hash: string | null;
  author: string;
  date: number;
  subject: string;
  /** Nome do arquivo naquele commit. */
  path: string;
}
export type GitBlame = { ok: true; commits: BlameCommit[]; lines: BlameLine[] } | { ok: false; message: string };

const FIELDS = '%H%x00%P%x00%an%x00%at%x00%s%x00';
/** `\x01` abre cada registro: com `--name-status`, o número de campos varia. */
export const FILE_FORMAT = `%x01${FIELDS}`;
export const REFLOG_FORMAT = `%x01${FIELDS}%gs%x00%gd%x00`;

/** Argumentos do `git log` de uma pesquisa. O texto vai sempre colado à opção ou escapado num caminho. */
export function searchArgs({ by, text }: Extract<GitQuery, { kind: 'search' }>): { options: string[]; paths: string[] } {
  switch (by) {
    case 'message':
      return { options: ['-i', '--fixed-strings', `--grep=${text}`], paths: [] };
    case 'author':
      return { options: ['-i', '--fixed-strings', `--author=${text}`], paths: [] };
    case 'content':
      return { options: [`-S${text}`], paths: [] };
    case 'file': {
      // Parte do nome ou do caminho. Os coringas vão entre colchetes: no Windows, o Git troca `\` por `/`.
      const name = text.replace(/\\/g, '/').replace(/^\/+|\/+$/g, '').replace(/[*?[\]]/g, '[$&]');
      return { options: [], paths: [`:(icase,glob)**/*${name}*`, `:(icase,glob)**/*${name}*/**`] };
    }
  }
}

function records(output: string): { commit: GitCommit; rest: string[] }[] {
  return output.split('\x01').flatMap((record) => {
    const [hash, parents, author, date, subject, ...rest] = record.split('\0');
    return hash && /^[0-9a-f]{40,64}$/.test(hash) ? [{ commit: { hash, parents: parents!.split(' ').filter(Boolean), author: author!, date: Number(date), subject: subject! }, rest }] : [];
  });
}

export function parseFileHistory(output: string, path: string): GitFound[] {
  let name = path;
  return records(output).map(({ commit, rest }) => {
    // O Git põe uma quebra ou um campo vazio entre o cabeçalho e os arquivos.
    const file = parseNameStatus(rest.join('\0').replace(/^[\0\n]+/, ''))[0];
    const found = { ...commit, path: file?.path ?? name };
    name = file?.oldPath ?? found.path;
    return found;
  });
}

/** `%gd` com `--date=unix` é `HEAD@{1700000000}`: a hora em que aconteceu, não a do commit. */
export const parseReflog = (output: string): GitFound[] => records(output).map(({ commit, rest: [note, at] }) => ({ ...commit, note: note ?? '', date: Number(/@\{(\d+)/.exec(at ?? '')?.[1] ?? commit.date) }));

/** Desfaz as aspas do Git em nomes (`"velho \\303\\251.txt"`), que são bytes em UTF-8. */
export function unquotePath(name: string): string {
  if (!/^".*"$/.test(name)) return name;
  const special: Record<string, number> = { a: 7, b: 8, t: 9, n: 10, v: 11, f: 12, r: 13 };
  const bytes = [...name.slice(1, -1).matchAll(/\\([0-7]{3})|\\(.)|(.)/gs)].map(([, octal, escaped, plain]) => (octal ? parseInt(octal, 8) : escaped ? (special[escaped] ?? escaped.charCodeAt(0)) : plain!.charCodeAt(0)));
  return new TextDecoder().decode(new Uint8Array(bytes));
}

/**
 * Interpreta `git blame --porcelain`, com cada byte em um caractere (latin1): os dados do commit estão
 * em UTF-8, mas o conteúdo está na codificação do arquivo. `meta` e `content` decodificam cada parte. Os dados de cada
 * commit vêm só na primeira vez.
 */
export function parseBlame(output: string, meta: (raw: string) => string, content: (raw: string) => string): Extract<GitBlame, { ok: true }> {
  const commits: BlameCommit[] = [];
  const known = new Map<string, number>();
  const lines: BlameLine[] = [];
  let hash = '';
  let info = { author: '', date: 0, subject: '', path: '' };
  /** Commit + nome do arquivo: um mesmo commit pode ter juntado linhas de dois arquivos. */
  const last = new Map<string, typeof info>();
  for (const line of output.split('\n')) {
    const head = /^([0-9a-f]{40,64}) \d+ \d+/.exec(line);
    if (line.startsWith('\t')) {
      last.set(hash, info);
      const key = `${hash} ${info.path}`;
      let at = known.get(key);
      if (at === undefined) {
        at = commits.push({ ...info, hash: /^0+$/.test(hash) ? null : hash }) - 1;
        known.set(key, at);
      }
      lines.push({ commit: at, text: content(line.slice(1).replace(/\r$/, '')) });
    } else if (head) {
      hash = head[1]!;
      info = { ...(last.get(hash) ?? { author: '', date: 0, subject: '', path: '' }) };
    } else if (line.startsWith('author ')) info.author = meta(line.slice(7));
    else if (line.startsWith('author-time ')) info.date = Number(line.slice(12));
    else if (line.startsWith('summary ')) info.subject = meta(line.slice(8));
    else if (line.startsWith('filename ')) info.path = unquotePath(line.slice(9));
  }
  return { ok: true, commits, lines };
}
