import { promises as fs, type Stats } from 'node:fs';
import { homedir } from 'node:os';
import { posix, win32 } from 'node:path';
import type { FileEntry, FileType, PathStyle } from '@shared/sftp';
import { alreadyExists, type FileStat, type RandomFile, type SideFs } from './side-fs';

const typeOf = (s: { isFile(): boolean; isDirectory(): boolean; isSymbolicLink(): boolean }): FileType =>
  s.isSymbolicLink() ? 'link' : s.isDirectory() ? 'dir' : s.isFile() ? 'file' : 'other';

const exists = (path: string): Promise<boolean> => fs.lstat(path).then(() => true, () => false);

/** Arquivos desta máquina. No Windows, a pasta '' é a lista de unidades. */
export class LocalFs implements SideFs {
  constructor(
    readonly style: PathStyle,
    private readonly home: () => string = homedir,
  ) {}

  async resolve(path: string): Promise<string> {
    const p = this.style === 'win32' ? win32 : posix;
    if (path === '') return this.home();
    if (!p.isAbsolute(path)) throw new Error('Informe um caminho completo');
    return p.normalize(path);
  }

  async drives(): Promise<FileEntry[]> {
    const letters = [...'ABCDEFGHIJKLMNOPQRSTUVWXYZ'].map((l) => `${l}:\\`);
    const found = await Promise.all(letters.map((d) => fs.access(d).then(() => true, () => false)));
    return letters.filter((_, i) => found[i]).map((name) => ({ name, type: 'dir', size: 0, mtime: 0, hidden: false }));
  }

  async list(dir: string): Promise<FileEntry[]> {
    const p = this.style === 'win32' ? win32 : posix;
    const items = await fs.readdir(dir, { withFileTypes: true });
    return Promise.all(
      items.map(async (d): Promise<FileEntry> => {
        const type = typeOf(d);
        const path = p.join(dir, d.name);
        // Arquivos do sistema podem recusar o stat: aparecem sem tamanho nem data.
        const s: Stats | null = await (type === 'link' ? fs.stat(path) : fs.lstat(path)).catch(() => null);
        return { name: d.name, type, ...(type === 'link' && s?.isDirectory() ? { linkToDir: true } : {}), size: s?.size ?? 0, mtime: s?.mtimeMs ?? 0, hidden: d.name.startsWith('.') };
      }),
    );
  }

  async stat(path: string): Promise<FileStat | null> {
    try {
      const s = await fs.stat(path);
      return { type: typeOf(s), size: s.size, mtime: s.mtimeMs };
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') return null;
      throw err;
    }
  }

  async mkdir(path: string): Promise<void> {
    await fs.mkdir(path);
  }

  async rename(from: string, to: string): Promise<void> {
    // Só trocar maiúsculas do próprio nome não é conflito no Windows.
    const same = this.style === 'win32' && from.toLowerCase() === to.toLowerCase();
    if (!same && (await exists(to))) throw alreadyExists();
    await fs.rename(from, to);
  }

  replace(from: string, to: string): Promise<void> {
    return fs.rename(from, to);
  }

  removeFile(path: string): Promise<void> {
    return fs.unlink(path);
  }

  removeDir(path: string): Promise<void> {
    return fs.rmdir(path);
  }

  chmod(path: string, mode: number): Promise<void> {
    return fs.chmod(path, mode);
  }

  async open(path: string, mode: 'r' | 'w' | 'r+'): Promise<RandomFile> {
    const file = await fs.open(path, mode);
    return {
      read: async (position, length) => {
        const { buffer, bytesRead } = await file.read(Buffer.allocUnsafe(length), 0, length, position);
        return buffer.subarray(0, bytesRead);
      },
      write: async (position, data) => {
        for (let sent = 0; sent < data.length; ) sent += (await file.write(data, sent, data.length - sent, position + sent)).bytesWritten;
      },
      close: () => file.close(),
    };
  }
}
