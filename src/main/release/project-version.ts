import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

/** Arquivos que podem declarar a versão, como o `git ls-files` os encontra. */
export const VERSION_FILES = ['package.json', 'package-lock.json', '*.csproj', 'Directory.Build.props', '*/Directory.Build.props'];

/** O mesmo, para os nomes de um commit (`git ls-tree` não aceita esses padrões). */
export const isVersionFile = (path: string): boolean => /^package(-lock)?\.json$|\.csproj$|(^|\/)Directory\.Build\.props$/.test(path);

type Span = { start: number; end: number };
const SPACE = /\s/;

/** Onde está o texto (sem as aspas) no caminho pedido de um JSON; null se não está lá. */
function jsonString(text: string, path: readonly string[]): Span | null {
  let i = 0;
  const skip = (): void => {
    while (i < text.length && SPACE.test(text[i]!)) i++;
  };
  const string = (): Span => {
    const start = ++i;
    while (i < text.length && text[i] !== '"') i += text[i] === '\\' ? 2 : 1;
    return { start, end: i++ };
  };
  // Percorre um valor; `want` é o que falta do caminho, ou null se este ramo não interessa.
  const value = (want: readonly string[] | null): Span | null => {
    skip();
    if (text[i] === '"') {
      const span = string();
      return want?.length === 0 ? span : null;
    }
    if (text[i] !== '{' && text[i] !== '[') {
      while (i < text.length && !/[,\]}\s]/.test(text[i]!)) i++;
      return null;
    }
    const object = text[i] === '{';
    const close = object ? '}' : ']';
    i++;
    let found: Span | null = null;
    for (skip(); i < text.length && text[i] !== close; skip()) {
      const before = i;
      let next: readonly string[] | null = null;
      if (object) {
        const key = string();
        if (want && want.length > 0 && text.slice(key.start, key.end) === want[0]) next = want.slice(1);
        skip();
        i++; // dois-pontos
      }
      found = value(next) ?? found;
      skip();
      if (text[i] === ',') i++;
      if (i === before) return null; // malformado
    }
    i++;
    return found;
  };
  return value(path);
}

/** Onde a versão está escrita. O texto vem em latin1: um caractere por byte, então nada mais muda. */
function spans(path: string, text: string): Span[] {
  const name = path.split('/').pop()!;
  const some = (...list: (Span | null)[]): Span[] => list.filter((s): s is Span => s !== null);
  if (name === 'package.json') return some(jsonString(text.replace(/^\u00ef\u00bb\u00bf/, '   '), ['version']));
  if (name === 'package-lock.json') {
    const json = text.replace(/^\u00ef\u00bb\u00bf/, '   ');
    return some(jsonString(json, ['version']), jsonString(json, ['packages', '', 'version']));
  }
  // Comentários viram espaços, para o lugar encontrado valer no texto original.
  const xml = text.replace(/<!--[\s\S]*?-->/g, (c) => ' '.repeat(c.length));
  const m = /<Version>\s*([^<\s$]+)\s*<\/Version>/.exec(xml);
  if (!m) return [];
  const start = m.index + m[0].indexOf(m[1]!, '<Version>'.length);
  return [{ start, end: start + m[1]!.length }];
}

/** Versão declarada no conteúdo do arquivo, ou null. */
export function declaredVersion(path: string, content: Buffer): string | null {
  const text = content.toString('latin1');
  const [first] = spans(path, text);
  return first ? text.slice(first.start, first.end) : null;
}

/** O mesmo arquivo com outra versão: só os bytes dela mudam. null se ele não declara versão. */
export function withVersion(path: string, content: Buffer, version: string): Buffer | null {
  let text = content.toString('latin1');
  const list = spans(path, text);
  if (list.length === 0) return null;
  for (const { start, end } of [...list].sort((a, b) => b.start - a.start)) text = text.slice(0, start) + version + text.slice(end);
  return Buffer.from(text, 'latin1');
}

export const readDeclared = async (root: string, path: string): Promise<string | null> => {
  const content = await readFile(join(root, path)).catch(() => null);
  return content && declaredVersion(path, content);
};

/** Grava a versão nos arquivos e devolve como desfazer. */
export async function writeVersion(root: string, files: readonly string[], version: string): Promise<() => Promise<void>> {
  const originals: { file: string; content: Buffer }[] = [];
  const undo = async (): Promise<void> => {
    for (const { file, content } of originals) await writeFile(file, content);
  };
  try {
    for (const path of files) {
      const file = join(root, path);
      const content = await readFile(file).catch(() => null);
      const next = content && withVersion(path, content, version);
      if (!content || !next || next.equals(content)) continue;
      originals.push({ file, content });
      await writeFile(file, next);
    }
  } catch (err) {
    await undo();
    throw err;
  }
  return undo;
}
