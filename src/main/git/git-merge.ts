import { createHash } from 'node:crypto';
import { lstat, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { formatCommand, planAction } from '@shared/git/actions';
import { isUntouched, markerSize, MERGE_MAX_BYTES, MERGE_MAX_LINES, parseMergeFile, parseWorking, type MergeDraft, type MergeFormat, type MergePart, type MergeReadResult, type MergeSaveRequest, type MergeSaveResult, type MergeSources } from '@shared/git/merge';
import type { ToolBytesResult } from '../tools/run-tool';
import type { MergeDrafts } from './merge-drafts';
import type { MergeMemory } from './merge-memory';
import type { GitRunner, RepoLocation } from './git-runner';

const TIMEOUT_MS = 60_000;
const REGULAR = /^100(?:644|755)$/;
const STAGES = { 1: 'base', 2: 'ours', 3: 'theirs' } as const;
const BOM = '\uFEFF';

/** Motivo para não abrir (ou não gravar), escrito para a pessoa. */
class Refusal extends Error {}

/** Cada byte de Windows-1252 e o caractere dele, nos dois sentidos. */
const legacy = new TextDecoder('windows-1252').decode(Uint8Array.from({ length: 256 }, (_, i) => i));
const legacyBytes = new Map([...legacy].map((c, i) => [c, i]));

function toLegacy(text: string): Buffer | null {
  const bytes = Buffer.alloc(text.length);
  let i = 0;
  for (const c of text) {
    const byte = legacyBytes.get(c);
    if (byte === undefined) return null;
    bytes[i++] = byte;
  }
  return bytes;
}

function utf8(bytes: Buffer): string | null {
  try {
    return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
  } catch {
    return null;
  }
}

/** Uma codificação para todas as versões: misturadas, uma delas apareceria com letras trocadas. */
function decodeAll(all: Buffer[]): { texts: string[]; encoding: MergeFormat['encoding'] } {
  const texts = all.map(utf8);
  if (texts.every((t) => t !== null)) return { texts, encoding: 'utf-8' };
  // eslint-disable-next-line no-control-regex
  if (texts.some((t) => t !== null && /[^\x00-\x7f]/.test(t))) throw new Refusal('As versões deste arquivo usam codificações diferentes.');
  return { texts: all.map((b) => new TextDecoder('windows-1252').decode(b)), encoding: 'windows-1252' };
}

/** null se não há quebra de linha. */
function eolOf(text: string): MergeFormat['eol'] | null {
  const crlf = text.split('\r\n').length - 1;
  const lf = text.split('\n').length - 1;
  if (text.split('\r').length - 1 !== crlf || (crlf > 0 && crlf !== lf)) throw new Refusal('O arquivo mistura fins de linha do Windows e do Linux.');
  return lf === 0 ? null : crlf > 0 ? '\r\n' : '\n';
}

const plain = (text: string): string => (text.startsWith(BOM) ? text.slice(1) : text).replace(/\r\n/g, '\n');

interface Found {
  id: string;
  file: string;
  bytes: Buffer;
  blobs: Record<'base' | 'ours' | 'theirs', Buffer>;
  markerSize: number;
}

/** Editor de conflitos: lê as três versões de um arquivo e grava o resultado, se nada mudou no meio. */
export class GitMerge {
  /** Trabalho que não foi possível guardar no disco, por painel: só existe na janela. */
  private readonly unsaved = new Map<string, Set<string>>();

  constructor(
    private readonly git: GitRunner,
    private readonly locate: (panelId: string) => RepoLocation,
    private readonly exclusive: <T>(repoKey: string, work: () => Promise<T>) => Promise<T>,
    private readonly drafts: MergeDrafts,
    private readonly memory: MergeMemory,
  ) {}

  /** Guarda o trabalho não concluído; null apaga. */
  async keep(panelId: string, path: string, draft: MergeDraft | null): Promise<boolean> {
    const { key } = this.locate(panelId);
    const lost = this.unsaved.get(panelId) ?? new Set();
    this.unsaved.set(panelId, lost);
    try {
      await this.drafts.set(key, path, draft);
      lost.delete(path);
      return true;
    } catch {
      if (draft) lost.add(path);
      return false;
    }
  }
  forget(panelId: string): void {
    this.unsaved.delete(panelId);
  }
  unsavedMerges(): string[] {
    return [...new Set([...this.unsaved.values()].flatMap((s) => [...s]))];
  }

  async read(panelId: string, path: string): Promise<MergeReadResult> {
    try {
      const location = this.locate(panelId);
      const found = await this.find(location, path);
      const { blobs } = found;
      const { texts, encoding } = decodeAll([blobs.ours, blobs.base, blobs.theirs, found.bytes]);
      const [ours, base, theirs, working] = texts as [string, string, string, string];
      const eols = new Set([ours, base, theirs].map(eolOf).filter((e) => e !== null));
      if (eols.size > 1) throw new Refusal('Os dois lados usam fins de linha diferentes (Windows e Linux).');
      // O Git pode gravar as próprias marcas com outro fim de linha; elas não são do arquivo.
      const eol = eolOf(working.replace(/^(?:<{7,}|={7,}|>{7,}|\|{7,}).*\n?/gm, '')) ?? [...eols][0] ?? '\n';
      const sources: MergeSources = { ours: plain(ours), base: plain(base), theirs: plain(theirs) };
      const bom = ours.startsWith(BOM) || working.startsWith(BOM);
      // Num conflito na primeira linha, o BOM de cada lado fica depois da marca.
      const current = parseWorking(bom ? plain(working).replace(/^\uFEFF/gm, '') : plain(working), sources, found.markerSize);
      // O merge compara de um jeito, e `checkout --merge`, que refaz um conflito, de outro.
      let fresh = await this.merge(location, sources, true);
      let untouched = isUntouched(current, fresh);
      if (!untouched) {
        const other = await this.merge(location, sources, false);
        if (isUntouched(current, other)) [fresh, untouched] = [other, true];
      }
      return {
        ok: true,
        id: found.id,
        sources,
        fresh,
        current: untouched ? null : current,
        format: { eol, bom, encoding },
        markerSize: found.markerSize,
        remembered: await this.memory.find(location.commonDir, [...fresh, ...current].filter((p) => typeof p !== 'string')),
        draft: await this.drafts.get(location.key, path),
      };
    } catch (err) {
      if (err instanceof Refusal) return { ok: false, message: err.message };
      throw err;
    }
  }

  save(panelId: string, { path, id, text, format, solutions = [] }: MergeSaveRequest): Promise<MergeSaveResult> {
    const location = this.locate(panelId);
    return this.exclusive(location.key, async () => {
      const found = await this.find(location, path).catch((err: unknown) => (err instanceof Refusal ? null : Promise.reject(err)));
      if (found?.id !== id) return { ok: false, reason: 'stale', message: 'O arquivo ou o conflito mudou por fora desde que foi aberto aqui. Nada foi gravado.' };
      const content = (format.bom ? BOM : '') + text.replace(/\r\n?/g, '\n').replace(/\n/g, format.eol);
      const bytes = format.encoding === 'utf-8' ? Buffer.from(content, 'utf8') : toLegacy(content);
      if (!bytes) return { ok: false, reason: 'encoding', message: 'O arquivo usa a codificação Windows-1252, que não tem alguns dos caracteres do resultado.' };
      const plan = planAction({ type: 'markResolved', paths: [path] }, null);
      // Sobrescreve o mesmo arquivo: permissões e dono continuam.
      try {
        await writeFile(found.file, bytes);
      } catch (err) {
        return { ok: false, reason: 'error', message: `Não foi possível gravar o arquivo: ${err instanceof Error ? err.message : String(err)}` };
      }
      const r = await this.git.run(location.toplevel, plan.args, { write: true, timeoutMs: TIMEOUT_MS, ...(plan.input !== undefined ? { input: plan.input } : {}) });
      if (r.exitCode === 0) {
        await this.drafts.set(location.key, path, null).catch(() => undefined);
        await this.memory.learn(location.commonDir, solutions).catch(() => undefined);
        return { ok: true, command: formatCommand(plan.display) };
      }
      // Sem a marca, o arquivo volta ao que era: a pessoa tenta de novo a partir daqui.
      await writeFile(found.file, found.bytes);
      return { ok: false, reason: 'error', message: `O Git não marcou o arquivo como resolvido, e ele voltou ao que era. ${r.stderr.trim()}` };
    });
  }

  private async run(location: RepoLocation, args: string[]): Promise<ToolBytesResult> {
    const r = await this.git.run(location.toplevel, args, { timeoutMs: TIMEOUT_MS });
    // Sem código e sem prazo estourado: a saída passou do que o app aceita ler.
    if (r.found && r.exitCode === null && !r.timedOut) throw new Refusal('O arquivo é grande demais para o editor.');
    if (r.exitCode !== 0) throw new Error(r.stderr.trim() || 'O Git não respondeu.');
    return r;
  }

  private async find(location: RepoLocation, path: string): Promise<Found> {
    const stages = (await this.run(location, ['--literal-pathspecs', 'ls-files', '--unmerged', '-z', '--', path])).stdout.toString('utf8');
    const oids: Partial<Record<'base' | 'ours' | 'theirs', string>> = {};
    for (const entry of stages.split('\0')) {
      const m = /^(\d+) ([0-9a-f]+) ([123])\t([\s\S]*)$/.exec(entry);
      if (!m || m[4] !== path) continue;
      if (!REGULAR.test(m[1]!)) throw new Refusal('Este item é um link ou um submódulo, não um arquivo de texto.');
      oids[STAGES[Number(m[3]) as 1 | 2 | 3]] = m[2]!;
    }
    if (!oids.ours && !oids.theirs) throw new Refusal('Este arquivo não está mais em conflito.');
    if (!oids.ours || !oids.theirs) throw new Refusal('Um dos lados não tem este arquivo.');

    const attributes = (await this.run(location, ['check-attr', '-z', 'filter', 'working-tree-encoding', 'conflict-marker-size', '--', path])).stdout.toString('utf8').split('\0');
    const attribute = (name: string): string | null => {
      const value = attributes[attributes.indexOf(name) + 1];
      return !value || ['unspecified', 'unset', 'set'].includes(value) ? null : value;
    };
    if (attribute('filter') || attribute('working-tree-encoding')) throw new Refusal('O Git converte este arquivo ao gravá-lo (filtro ou codificação em .gitattributes).');

    const file = join(location.toplevel, path);
    const stat = await lstat(file).catch(() => null);
    if (!stat?.isFile()) throw new Refusal('O arquivo não está na pasta.');
    if (stat.size > 2 * MERGE_MAX_BYTES) throw new Refusal('O arquivo é grande demais para o editor.');
    const blob = async (oid: string | undefined): Promise<Buffer> => (oid ? (await this.run(location, ['cat-file', 'blob', oid])).stdout : Buffer.alloc(0));
    const [bytes, base, ours, theirs] = await Promise.all([readFile(file), blob(oids.base), blob(oids.ours), blob(oids.theirs)]);
    for (const b of [bytes, base, ours, theirs]) if (b.includes(0)) throw new Refusal('É um arquivo binário.');
    for (const b of [base, ours, theirs]) if (b.length > MERGE_MAX_BYTES || b.toString('latin1').split('\n').length > MERGE_MAX_LINES) throw new Refusal('O arquivo é grande demais para o editor.');
    const size = Number(attribute('conflict-marker-size'));
    return {
      id: createHash('sha256').update(stages).update('\0').update(bytes).digest('hex'),
      file,
      bytes,
      blobs: { base, ours, theirs },
      markerSize: Number.isInteger(size) && size > 0 && size < 1000 ? size : 7,
    };
  }

  /** O mesmo merge que o Git fez, com marcas que o conteúdo não imita. */
  private async merge(location: RepoLocation, sources: MergeSources, histogram: boolean): Promise<MergePart[]> {
    // O Git do WSL não enxerga a pasta temporária do Windows; a do repositório, sim.
    const dir = await mkdtemp(join(location.remote ? location.gitDir : tmpdir(), 'gunslinger-merge-'));
    try {
      await Promise.all((['ours', 'base', 'theirs'] as const).map((name) => writeFile(join(dir, name), sources[name])));
      const size = markerSize(sources);
      const run = (...options: string[]): Promise<ToolBytesResult> => this.git.run(dir, ['merge-file', '-p', '--diff3', ...options, `--marker-size=${size}`, 'ours', 'base', 'theirs'], { timeoutMs: TIMEOUT_MS });
      // O `merge-file` só aceita escolher o algoritmo a partir do Git 2.44 (129: opção desconhecida).
      let r = await run(...(histogram ? ['--diff-algorithm=histogram'] : []));
      if (r.exitCode === 129) r = await run();
      // O código de saída é o número de conflitos (até 127).
      if (r.exitCode === null || r.exitCode > 127) throw new Error(r.stderr.trim() || 'O Git não conseguiu comparar as versões.');
      return parseMergeFile(r.stdout.toString('utf8'), size, sources);
    } finally {
      await rm(dir, { recursive: true, force: true }).catch(() => undefined);
    }
  }
}
