export const FILE_MAX_BYTES = 5 * 1024 * 1024;

export interface FileFormat {
  eol: '\n' | '\r\n';
  bom: boolean;
  encoding: 'utf-8' | 'windows-1252';
  /** Mistura fins de linha; ao salvar, todos ficam como `eol`. */
  mixed: boolean;
}
/** `unsupported`: binário, grande demais ou não é um arquivo; outro programa pode abrir. */
export type FileOpenResult = { ok: true; id: string; path: string; text: string; format: FileFormat } | { ok: false; reason: 'missing' | 'unsupported' | 'error'; message: string };
/** `changed`: outro programa mudou ou apagou o arquivo; `encoding`: há caracteres que a codificação dele não tem. */
export type FileSaveResult = { ok: true } | { ok: false; reason: 'changed' | 'encoding' | 'error'; message: string };
export interface FileSaveRequest {
  id: string;
  text: string;
  /** Substitui o que outro programa gravou. */
  overwrite: boolean;
  /** Passa o arquivo para UTF-8. */
  toUtf8: boolean;
}
