import type { FileEntry, FileType, PathStyle } from '@shared/sftp';

export interface FileStat {
  type: FileType;
  size: number;
  mtime: number;
  mode?: number | undefined;
  uid?: number | undefined;
}

/** Arquivo aberto com leitura e gravação em qualquer posição (o servidor responde fora de ordem). */
export interface RandomFile {
  /** Lê até `length` bytes; vazio no fim do arquivo. */
  read(position: number, length: number): Promise<Buffer>;
  write(position: number, data: Buffer): Promise<void>;
  close(): Promise<void>;
}

/** Um dos lados do painel (esta máquina ou o servidor), com as mesmas operações. */
export interface SideFs {
  readonly style: PathStyle;
  /** Caminho absoluto; '' é a pasta inicial. */
  resolve(path: string): Promise<string>;
  list(dir: string): Promise<FileEntry[]>;
  /** null se não existe. Segue links. */
  stat(path: string): Promise<FileStat | null>;
  mkdir(path: string): Promise<void>;
  /** Falha se o destino já existe. */
  rename(from: string, to: string): Promise<void>;
  /** Põe `from` no lugar de `to`, que pode existir. */
  replace(from: string, to: string): Promise<void>;
  removeFile(path: string): Promise<void>;
  removeDir(path: string): Promise<void>;
  chmod(path: string, mode: number): Promise<void>;
  /** 'w' cria ou esvazia; 'r+' abre para continuar. */
  open(path: string, mode: 'r' | 'w' | 'r+'): Promise<RandomFile>;
}

export const alreadyExists = (): Error => Object.assign(new Error('Já existe um item com esse nome'), { code: 'EEXIST' });
