/** Ajuda para escrever a mensagem do commit. */

/** Tipos do Conventional Commits, com o que cada um quer dizer. */
export const COMMIT_TYPES = [
  ['feat', 'novidade para quem usa'],
  ['fix', 'correção de um erro'],
  ['docs', 'só documentação'],
  ['style', 'formatação, sem mudar o que o código faz'],
  ['refactor', 'código reescrito, mesmo resultado'],
  ['perf', 'mais rápido'],
  ['test', 'testes'],
  ['build', 'build e dependências'],
  ['ci', 'pipelines'],
  ['chore', 'manutenção'],
  ['revert', 'desfaz um commit'],
] as const;

/** Acima disso, o assunto é cortado em muitas telas. */
export const SUBJECT_MAX = 72;

const PREFIX = new RegExp(`^(${COMMIT_TYPES.map(([t]) => t).join('|')})(\\([^()\\n]*\\))?(!)?: ?`);

/** Tipo no começo da mensagem, ou null. */
export const typeOf = (message: string): string | null => PREFIX.exec(message)?.[1] ?? null;

/** Troca, põe ou tira (null) o tipo; o escopo e o `!` ficam. */
export function withType(message: string, type: string | null): string {
  const found = PREFIX.exec(message);
  const rest = found ? message.slice(found[0].length) : message;
  return type ? `${type}${found?.[2] ?? ''}${found?.[3] ?? ''}: ${rest}` : rest;
}

export interface GitAuthor {
  name: string;
  email: string;
}

const TRAILER = /^[A-Za-z][A-Za-z-]*: \S/;
const CO_AUTHOR = /^co-authored-by: .*<([^<>]+)>\s*$/i;

/** E-mails dos coautores já na mensagem, em minúsculas. */
export const coAuthorsOf = (message: string): string[] => message.split('\n').flatMap((l) => CO_AUTHOR.exec(l)?.[1]?.toLowerCase() ?? []);

/** Acrescenta a linha que o GitHub e outros reconhecem, junto das que já estiverem no fim. */
export function addCoAuthor(message: string, { name, email }: GitAuthor): string {
  if (coAuthorsOf(message).includes(email.toLowerCase())) return message;
  const text = message.trimEnd();
  const line = `Co-authored-by: ${name} <${email}>`;
  if (!text) return `\n\n${line}`;
  const paragraphs = text.split(/\n[ \t]*\n/);
  // Só um parágrafo depois do assunto é de linhas assim: `fix: algo` não é uma.
  const trailers = paragraphs.length > 1 && paragraphs[paragraphs.length - 1]!.split('\n').every((l) => TRAILER.test(l));
  return `${text}${trailers ? '\n' : '\n\n'}${line}`;
}

/** Autores do `git log` (`%aN%x00%aE` por linha), dos que mais fizeram commits aos que menos. */
export function parseAuthors(output: string, own: string | null): GitAuthor[] {
  const found = new Map<string, GitAuthor & { count: number }>();
  for (const line of output.split('\n')) {
    const [name, email] = line.split('\0');
    if (!name || !email || /[<>]/.test(name + email) || email.toLowerCase() === own?.toLowerCase()) continue;
    const key = email.toLowerCase();
    const author = found.get(key);
    // O log vem do mais novo ao mais antigo: fica o nome mais recente.
    if (author) author.count++;
    else found.set(key, { name, email, count: 1 });
  }
  return [...found.values()].sort((a, b) => b.count - a.count).map(({ name, email }) => ({ name, email }));
}
