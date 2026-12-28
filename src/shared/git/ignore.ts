/** O que ignorar a partir de um arquivo novo. */
export type IgnoreRule = 'file' | 'folder' | 'extension';

/** Para o `.gitignore`, `*`, `?` e `[` são coringas, e um espaço no fim some. */
const escape = (path: string): string => path.replace(/[\\*?[\]]/g, '\\$&').replace(/ +$/, (spaces) => '\\ '.repeat(spaces.length));

/** Linha do `.gitignore` da raiz, ou null se a regra não se aplica ao arquivo. */
export function ignoreLine(path: string, rule: IgnoreRule): string | null {
  // eslint-disable-next-line no-control-regex
  if (/[\x00-\x1f]/.test(path)) return null;
  if (rule === 'file') return `/${path.endsWith('/') ? `${escape(path.slice(0, -1))}/` : escape(path)}`;
  if (rule === 'folder') {
    const at = path.replace(/\/$/, '').lastIndexOf('/');
    return at > 0 ? `/${escape(path.slice(0, at))}/` : null;
  }
  const name = path.slice(path.lastIndexOf('/') + 1);
  const dot = name.lastIndexOf('.');
  return dot > 0 && dot < name.length - 1 ? `*${escape(name.slice(dot))}` : null;
}

/** `.gitignore` com a linha no fim, na quebra de linha que ele já usa; null se ela já está lá. */
export function addIgnore(text: string, line: string): string | null {
  if (text.split(/\r?\n/).includes(line)) return null;
  const eol = text.includes('\r\n') ? '\r\n' : '\n';
  return `${text}${text && !text.endsWith('\n') ? eol : ''}${line}${eol}`;
}
