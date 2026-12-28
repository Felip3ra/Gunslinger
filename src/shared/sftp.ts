/** Arquivos no painel SFTP: tipos, caminhos, permissões e mensagens. Puro. */

export type PathStyle = 'posix' | 'win32';
export type FileSide = 'local' | 'remote';
export type FileType = 'file' | 'dir' | 'link' | 'other';

export interface FileEntry {
  name: string;
  type: FileType;
  /** Link que aponta para uma pasta (dá para entrar). */
  linkToDir?: boolean;
  size: number;
  /** Data de modificação em ms. */
  mtime: number;
  /** Só na coluna remota. */
  mode?: number;
  owner?: string;
  hidden: boolean;
}

export type ListResult = { ok: true; path: string; entries: FileEntry[] } | { ok: false; error: string };

export interface SftpState {
  panelId: string;
  connected: boolean;
  /** Motivo da queda. */
  message: string | null;
}

export type TransferStatus = 'waiting' | 'running' | 'done' | 'failed' | 'cancelled';
export interface TransferItem {
  id: string;
  panelId: string;
  direction: 'upload' | 'download';
  /** Caminho relativo ao que foi escolhido. */
  name: string;
  size: number;
  done: number;
  status: TransferStatus;
  error: string | null;
  bytesPerSec: number;
}

export type ConflictChoice = 'replace' | 'skip' | 'keepBoth';
export interface SftpConflict {
  conflictId: string;
  panelId: string;
  name: string;
  source: { size: number; mtime: number };
  target: { size: number; mtime: number };
  /** Conflitos que ainda faltam depois deste. */
  remaining: number;
}

export interface SftpEditChange {
  editId: string;
  panelId: string;
  name: string;
  hostName: string;
  /** O arquivo do servidor também mudou desde o download. */
  conflict: boolean;
}

// ---------- caminhos ----------

export function joinPath(style: PathStyle, dir: string, name: string): string {
  if (dir === '') return name;
  const sep = style === 'win32' ? '\\' : '/';
  return /[\\/]$/.test(dir) && (style === 'win32' || dir.endsWith('/')) ? dir + name : dir + sep + name;
}

/** Pasta acima; '' é a lista de unidades no Windows; null quando não há. */
export function parentPath(style: PathStyle, path: string): string | null {
  if (style === 'posix') {
    const clean = path.replace(/\/+$/, '');
    if (clean === '') return null;
    return clean.slice(0, clean.lastIndexOf('/')) || '/';
  }
  const clean = path.replace(/[\\/]+$/, '');
  if (clean === '') return null;
  if (/^[A-Za-z]:$/.test(clean) || /^\\\\[^\\]+\\[^\\]+$/.test(clean)) return '';
  const parent = clean.slice(0, Math.max(clean.lastIndexOf('\\'), clean.lastIndexOf('/')));
  return /^[A-Za-z]:$/.test(parent) ? `${parent}\\` : parent;
}

export function isAbsolutePath(style: PathStyle, path: string): boolean {
  return style === 'posix' ? path.startsWith('/') : /^([A-Za-z]:[\\/]|\\\\[^\\]+\\[^\\]+)/.test(path);
}

export function baseName(style: PathStyle, path: string): string {
  const parts = path.split(style === 'win32' ? /[\\/]+/ : /\/+/).filter(Boolean);
  return parts[parts.length - 1] ?? '';
}

const WIN_RESERVED = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\..*)?$/i;

/**
 * Nome que pode virar um arquivo dentro da pasta de destino. Os nomes vêm do outro lado da conexão:
 * um servidor não pode escolher um nome que escape da pasta (`..\\..\\algo`).
 */
export function isSafeName(style: PathStyle, name: string): boolean {
  if (name === '' || name === '.' || name === '..' || name.includes('/') || name.includes('\0')) return false;
  if (style === 'posix') return true;
  // eslint-disable-next-line no-control-regex
  return !/[\\:*?"<>|\x00-\x1f]/.test(name) && !/[. ]$/.test(name) && !WIN_RESERVED.test(name);
}

// ---------- permissões ----------

/** 0o755 → "rwxr-xr-x". */
export function modeToText(mode: number): string {
  let out = '';
  for (let shift = 6; shift >= 0; shift -= 3) {
    const bits = (mode >> shift) & 7;
    out += `${bits & 4 ? 'r' : '-'}${bits & 2 ? 'w' : '-'}${bits & 1 ? 'x' : '-'}`;
  }
  return out;
}

export function modeToOctal(mode: number): string {
  return (mode & 0o7777).toString(8).padStart(3, '0');
}

/** "755" ou "0755" → 0o755; null se inválido. */
export function parseOctal(text: string): number | null {
  return /^[0-7]{3,4}$/.test(text.trim()) ? parseInt(text.trim(), 8) : null;
}

export type ChmodScope = 'files' | 'dirs' | 'all';
export function chmodApplies(scope: ChmodScope, type: FileType): boolean {
  if (type === 'link' || type === 'other') return false;
  return scope === 'all' || (scope === 'dirs') === (type === 'dir');
}

// ---------- mensagens ----------

/** Erro do servidor SFTP (código numérico) ou do sistema de arquivos local, em português. */
export function translateFsError(err: unknown): string {
  const { code, message } = (err ?? {}) as { code?: string | number; message?: string };
  switch (code) {
    case 2:
    case 'ENOENT':
    case 'ENOTDIR':
      return 'Arquivo ou pasta não encontrado';
    case 3:
    case 'EACCES':
    case 'EPERM':
      return 'Permissão negada';
    case 'EEXIST':
      return 'Já existe um item com esse nome';
    case 'ENOSPC':
      return 'Sem espaço no disco';
    case 'EBUSY':
      return 'O arquivo está em uso por outro programa';
    case 6:
    case 7:
      return 'A conexão com o servidor caiu';
    case 4:
      return 'O servidor recusou a operação';
  }
  return message || 'Erro desconhecido';
}

export function formatEta(seconds: number): string {
  if (!Number.isFinite(seconds)) return '';
  const s = Math.ceil(seconds);
  if (s < 60) return `${s} s`;
  if (s < 3600) return `${Math.floor(s / 60)} min ${s % 60} s`;
  return `${Math.floor(s / 3600)} h ${Math.floor((s % 3600) / 60)} min`;
}

export type SortKey = 'name' | 'size' | 'mtime';
export function sortEntries(entries: readonly FileEntry[], key: SortKey, descending: boolean): FileEntry[] {
  const sign = descending ? -1 : 1;
  const isDir = (e: FileEntry): boolean => e.type === 'dir' || !!e.linkToDir;
  const byName = (a: FileEntry, b: FileEntry): number => a.name.localeCompare(b.name, 'pt-BR', { numeric: true, sensitivity: 'base' });
  // Pastas sempre primeiro.
  return [...entries].sort((a, b) => Number(isDir(b)) - Number(isDir(a)) || sign * (key === 'name' ? byName(a, b) : a[key] - b[key]) || byName(a, b));
}
