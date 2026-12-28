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

const END_OF_FILE = 'Estas linhas dependem do fim do arquivo, que não tem quebra de linha. Use o trecho inteiro.';

/**
 * Só as linhas escolhidas de um trecho (posições em `body`). As outras deixam de ser mudança: viram contexto no
 * lado em que o patch será aplicado, ou somem. Lança se o que sobra não dá um patch válido.
 */
function pickLines({ body }: RawHunk, lines: ReadonlySet<number>, reverse: boolean): string[] | null {
  interface Unit {
    sign: string;
    text: string;
    note: string;
    chosen: boolean;
  }
  const units: Unit[] = [];
  body.forEach((line, i) => {
    if (line.startsWith('\\')) units[units.length - 1]!.note = line;
    else units.push({ sign: line[0]!, text: line.slice(1), note: '', chosen: lines.has(i) });
  });
  if (!units.some((u) => u.chosen && u.sign !== ' ')) return null;
  const out: string[] = [];
  let [oldEnded, newEnded] = [false, false];
  const emit = (sign: string, { text, note }: Unit): void => {
    if ((sign !== '+' && oldEnded) || (sign !== '-' && newEnded)) throw new Error(END_OF_FILE);
    out.push(sign + text, ...(note ? [note] : []));
    if (note && sign !== '+') oldEnded = true;
    if (note && sign !== '-') newEnded = true;
  };
  // O lado que o arquivo tem agora: suas linhas não escolhidas continuam lá.
  const kept = reverse ? '+' : '-';
  const change = (u: Unit | undefined): void => {
    if (u?.chosen) emit(u.sign, u);
    else if (u?.sign === kept) emit(' ', u);
  };
  for (let i = 0; i < units.length; ) {
    if (units[i]!.sign === ' ') {
      emit(' ', units[i++]!);
      continue;
    }
    const block: Unit[] = [];
    while (i < units.length && units[i]!.sign !== ' ') block.push(units[i++]!);
    const [removed, added] = [block.filter((u) => u.sign === '-'), block.filter((u) => u.sign === '+')];
    // Em pares: a linha trocada fica no lugar da antiga, e não depois das que não foram escolhidas.
    for (let k = 0; k < Math.max(removed.length, added.length); k++) {
      change(removed[k]);
      change(added[k]);
    }
  }
  return out;
}

/** Num arquivo novo ou excluído, uma parte só não cria nem exclui: os dois lados têm o arquivo. */
function keepFile(header: string[]): string[] {
  const from = header.find((l) => l.startsWith('--- '));
  const to = header.find((l) => l.startsWith('+++ '));
  return header
    .filter((l) => !/^(new|deleted) file mode /.test(l))
    .map((l) => {
      if (l === from && /^--- \/dev\/null/.test(l)) return to!.replace(/^\+\+\+ ("?)b\//, '--- $1a/');
      if (l === to && /^\+\+\+ \/dev\/null/.test(l)) return from!.replace(/^--- ("?)a\//, '+++ $1b/');
      return l;
    });
}

/** Patch só com o trecho `index` (e, dele, só com as linhas `lines`). `reverse`: será aplicado com `--reverse` (desfazer preparo, descartar). */
export function hunkPatch(text: string, index: number, reverse: boolean, lines: readonly number[] | null = null): string | null {
  const patch = splitPatch(text);
  const hunk = patch?.hunks[index];
  if (!patch || !hunk) return null;
  // A mudança de permissão é do arquivo, não do trecho; os hashes não valem para um patch parcial.
  const header = patch.header.filter((l) => !/^(old mode|new mode|index) /.test(l));
  // Sem os outros trechos, as linhas não se deslocam. O `git apply` procura a partir daqui: com a posição
  // errada, um conteúdo repetido faria o trecho cair em outro lugar do arquivo.
  const start = reverse ? hunk.newStart : hunk.oldStart;
  if (lines) {
    const body = pickLines(hunk, new Set(lines), reverse);
    if (!body) return null;
    const count = (other: string): number => body.filter((l) => !l.startsWith('\\') && !l.startsWith(other)).length;
    const [before, after] = [count('+'), count('-')];
    // O lado que o patch deixaria vazio continua tendo linhas.
    const partial = (reverse ? before : after) > 0;
    return [...(partial ? keepFile(header) : header), `@@ -${start},${before} +${start},${after} @@\n`, ...body].join('');
  }
  return [...header, `@@ -${start},${hunk.oldCount} +${start},${hunk.newCount} @@\n`, ...hunk.body].join('');
}
