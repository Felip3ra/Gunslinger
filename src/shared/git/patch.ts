/**
 * Um trecho isolado de um diff, para `git apply`. O texto vem decodificado como latin1, em que cada
 * byte é um caractere: o conteúdo volta idêntico, seja qual for a codificação do arquivo.
 */

const HUNK = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/;

interface RawHunk {
  oldStart: number;
  oldCount: number;
  newStart: number;
  newCount: number;
  body: string[];
}

interface RawPatch {
  header: string[];
  hunks: RawHunk[];
}

/** Linhas com a própria quebra (`\n`), para nada se perder. */
const linesOf = (text: string): string[] => text.match(/[^\n]*\n|[^\n]+$/g) ?? [];

/** null quando o diff não é de um arquivo de texto comum (renomeado, submódulo, link, tipo alterado). */
export function splitPatch(text: string): RawPatch | null {
  const lines = linesOf(text);
  const header: string[] = [];
  let i = 0;
  while (i < lines.length && !lines[i]!.startsWith('@@ ')) header.push(lines[i++]!);
  if (!header[0]?.startsWith('diff --git ') || header.some((l) => /^(rename|copy|similarity) |^(index .*|new file mode|deleted file mode) 1[26]0000$/.test(l.trimEnd()))) return null;
  const hunks: RawHunk[] = [];
  while (i < lines.length) {
    const m = HUNK.exec(lines[i]!);
    // Outro arquivo depois deste (mudança de tipo) ou formato desconhecido.
    if (!m) return null;
    i++;
    const hunk: RawHunk = { oldStart: Number(m[1]), oldCount: Number(m[2] ?? 1), newStart: Number(m[3]), newCount: Number(m[4] ?? 1), body: [] };
    let [oldLeft, newLeft] = [hunk.oldCount, hunk.newCount];
    while (i < lines.length && (oldLeft > 0 || newLeft > 0 || lines[i]!.startsWith('\\'))) {
      const line = lines[i++]!;
      if (!line.startsWith('\\')) {
        if (!line.startsWith('+')) oldLeft--;
        if (!line.startsWith('-')) newLeft--;
      }
      hunk.body.push(line);
    }
    if (oldLeft !== 0 || newLeft !== 0) return null;
    hunks.push(hunk);
  }
  return hunks.length > 0 ? { header, hunks } : null;
}

/** Patch só com o trecho `index`. `reverse`: será aplicado com `--reverse` (desfazer preparo, descartar). */
export function hunkPatch(text: string, index: number, reverse: boolean): string | null {
  const patch = splitPatch(text);
  const hunk = patch?.hunks[index];
  if (!patch || !hunk) return null;
  // A mudança de permissão é do arquivo, não do trecho; os hashes não valem para um patch parcial.
  const header = patch.header.filter((l) => !/^(old mode|new mode|index) /.test(l));
  // Sem os outros trechos, as linhas não se deslocam. O `git apply` procura a partir daqui: com a posição
  // errada, um conteúdo repetido faria o trecho cair em outro lugar do arquivo.
  const start = reverse ? hunk.newStart : hunk.oldStart;
  return [...header, `@@ -${start},${hunk.oldCount} +${start},${hunk.newCount} @@\n`, ...hunk.body].join('');
}
