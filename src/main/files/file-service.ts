import { createHash, randomUUID } from 'node:crypto';
import { readFile, stat, writeFile } from 'node:fs/promises';
import { basename, isAbsolute } from 'node:path';
import { FILE_MAX_BYTES, type FileFormat, type FileOpenResult, type FileSaveRequest, type FileSaveResult } from '@shared/files';
import { BOM, toLegacy, utf8 } from './encoding';

interface OpenFile {
  path: string;
  /** Do conteúdo que a pessoa viu ou gravou por último. */
  hash: string;
  format: FileFormat;
  dirty: boolean;
}

const hashOf = (bytes: Buffer): string => createHash('sha256').update(bytes).digest('hex');
const CHANGED = 'Outro programa mudou este arquivo depois que ele foi aberto aqui.';
const errorCode = (err: unknown): string | undefined => (err as NodeJS.ErrnoException).code;

function formatOf(text: string, encoding: FileFormat['encoding']): FileFormat {
  const crlf = text.split('\r\n').length - 1;
  const lf = text.split('\n').length - 1 - crlf;
  const cr = text.split('\r').length - 1 - crlf;
  return { eol: crlf > lf ? '\r\n' : '\n', bom: text.startsWith(BOM), encoding, mixed: cr > 0 || (crlf > 0 && lf > 0) };
}

/** Arquivos abertos em abas do app. O renderer só grava num arquivo que abriu por aqui, pelo id dele. */
export class FileService {
  private readonly files = new Map<string, OpenFile>();

  async open(path: string): Promise<FileOpenResult> {
    const no = (reason: 'missing' | 'unsupported' | 'error', message: string): FileOpenResult => ({ ok: false, reason, message });
    if (!isAbsolute(path)) return no('error', 'O caminho do arquivo precisa ser completo.');
    try {
      const info = await stat(path);
      if (!info.isFile()) return no('unsupported', 'Isto não é um arquivo.');
      if (info.size > FILE_MAX_BYTES) return no('unsupported', 'O arquivo é grande demais para o editor do app.');
      const bytes = await readFile(path);
      if (bytes.includes(0)) return no('unsupported', 'É um arquivo binário, ou usa UTF-16, que o editor do app não abre.');
      const decoded = utf8(bytes);
      const text = decoded ?? new TextDecoder('windows-1252').decode(bytes);
      const format = formatOf(text, decoded === null ? 'windows-1252' : 'utf-8');
      const id = randomUUID();
      this.files.set(id, { path, hash: hashOf(bytes), format, dirty: false });
      return { ok: true, id, path, text: format.bom ? text.slice(1) : text, format };
    } catch (err) {
      if (errorCode(err) === 'ENOENT') return no('missing', `Arquivo não encontrado: ${path}`);
      return no('error', `Não foi possível abrir o arquivo: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  close(id: string): void {
    this.files.delete(id);
  }

  setDirty(id: string, dirty: boolean): void {
    const file = this.files.get(id);
    if (file) file.dirty = dirty;
  }

  /** Nomes do que se perderia ao sair. */
  unsaved(): string[] {
    return [...this.files.values()].filter((f) => f.dirty).map((f) => basename(f.path));
  }

  /** O arquivo ainda é o que está na aba? */
  async changed(id: string): Promise<boolean> {
    const file = this.files.get(id);
    return !!file && (await this.current(file)) !== file.hash;
  }

  /** null se o arquivo não existe mais. */
  private async current({ path }: OpenFile): Promise<string | null> {
    try {
      return hashOf(await readFile(path));
    } catch (err) {
      if (errorCode(err) === 'ENOENT') return null;
      throw err;
    }
  }

  async save({ id, text, overwrite, toUtf8 }: FileSaveRequest): Promise<FileSaveResult> {
    const file = this.files.get(id);
    if (!file) return { ok: false, reason: 'error', message: 'Este arquivo não está mais aberto.' };
    try {
      const now = await this.current(file);
      if (!overwrite && now !== file.hash) return { ok: false, reason: 'changed', message: now === null ? 'O arquivo foi apagado ou mudou de lugar.' : CHANGED };
      const encoding = toUtf8 ? 'utf-8' : file.format.encoding;
      const content = (file.format.bom ? BOM : '') + text.replace(/\r\n?/g, '\n').replace(/\n/g, file.format.eol);
      const bytes = encoding === 'utf-8' ? Buffer.from(content, 'utf8') : toLegacy(content);
      if (!bytes) return { ok: false, reason: 'encoding', message: 'O arquivo usa a codificação Windows-1252, que não tem alguns dos caracteres digitados.' };
      // Sobrescreve o mesmo arquivo: permissões, dono e atalhos continuam.
      await writeFile(file.path, bytes);
      Object.assign(file, { hash: hashOf(bytes), dirty: false, format: { ...file.format, encoding, mixed: false } });
      return { ok: true };
    } catch (err) {
      const denied = ['EACCES', 'EPERM', 'EROFS'].includes(errorCode(err) ?? '');
      return { ok: false, reason: 'error', message: denied ? 'Sem permissão para gravar neste arquivo.' : `Não foi possível salvar: ${err instanceof Error ? err.message : String(err)}` };
    }
  }
}
