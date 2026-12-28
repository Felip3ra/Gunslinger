import type { SFTPWrapper, Stats } from 'ssh2';
import { joinPath, type FileEntry, type FileType } from '@shared/sftp';
import { alreadyExists, type FileStat, type RandomFile, type SideFs } from './side-fs';

const NO_SUCH_FILE = 2;
const OP_UNSUPPORTED = 8;
const S_IFMT = 0o170000;
const TYPES: Record<number, FileType> = { 0o100000: 'file', 0o040000: 'dir', 0o120000: 'link' };
const typeOf = (mode: number): FileType => TYPES[mode & S_IFMT] ?? 'other';
/** Quantos links de uma pasta são consultados ao mesmo tempo. */
const LINK_STATS = 16;

type Callback<T> = (err: Error | null | undefined, value: T) => void;
const call = <T>(fn: (cb: Callback<T>) => void): Promise<T> => new Promise((resolve, reject) => fn((err, value) => (err ? reject(err) : resolve(value))));

/** Arquivos do servidor pelo subsistema SFTP. */
export class RemoteFs implements SideFs {
  readonly style = 'posix' as const;

  constructor(private readonly sftp: SFTPWrapper) {}

  resolve(path: string): Promise<string> {
    return call<string>((cb) => this.sftp.realpath(path || '.', cb));
  }

  async list(dir: string): Promise<FileEntry[]> {
    const items = await call<{ filename: string; longname: string; attrs: Stats }[]>((cb) => this.sftp.readdir(dir, cb));
    const entries = items
      .filter((i) => i.filename !== '.' && i.filename !== '..')
      .map((i): FileEntry => {
        // `ls -l`: permissões, links, dono, grupo…
        const owner = /^\S{10,}\s+\d+\s+(\S+)\s+(\S+)/.exec(i.longname);
        return {
          name: i.filename,
          type: typeOf(i.attrs.mode),
          size: i.attrs.size,
          mtime: i.attrs.mtime * 1000,
          mode: i.attrs.mode & 0o7777,
          owner: owner ? `${owner[1]}:${owner[2]}` : `${i.attrs.uid}:${i.attrs.gid}`,
          hidden: i.filename.startsWith('.'),
        };
      });
    const links = entries.filter((e) => e.type === 'link');
    for (let i = 0; i < links.length; i += LINK_STATS) {
      await Promise.all(
        links.slice(i, i + LINK_STATS).map(async (e) => {
          const s = await this.stat(joinPath('posix', dir, e.name)).catch(() => null);
          if (s?.type === 'dir') e.linkToDir = true;
          else if (s) e.size = s.size;
        }),
      );
    }
    return entries;
  }

  async stat(path: string): Promise<FileStat | null> {
    try {
      const s = await call<Stats>((cb) => this.sftp.stat(path, cb));
      return { type: typeOf(s.mode), size: s.size, mtime: s.mtime * 1000, mode: s.mode & 0o7777, uid: s.uid };
    } catch (err) {
      if ((err as { code?: number }).code === NO_SUCH_FILE) return null;
      throw err;
    }
  }

  mkdir(path: string): Promise<void> {
    return call<void>((cb) => this.sftp.mkdir(path, cb as (err?: Error | null) => void));
  }

  async rename(from: string, to: string): Promise<void> {
    if (await call<Stats>((cb) => this.sftp.lstat(to, cb)).then(() => true, () => false)) throw alreadyExists();
    await call<void>((cb) => this.sftp.rename(from, to, cb as (err?: Error | null) => void));
  }

  async replace(from: string, to: string): Promise<void> {
    try {
      // OpenSSH: troca atômica. Sem a extensão, o ssh2 lança na hora.
      await call<void>((cb) => this.sftp.ext_openssh_rename(from, to, cb as (err?: Error | null) => void));
    } catch (err) {
      const { code, message } = err as { code?: number; message?: string };
      if (code !== OP_UNSUPPORTED && !/does not support/i.test(message ?? '')) throw err;
      // O original só some depois de o novo estar no lugar.
      const backup = `${to}.gsbak`;
      await this.rename(to, backup);
      try {
        await this.rename(from, to);
      } catch (renameErr) {
        await this.rename(backup, to).catch(() => undefined);
        throw renameErr;
      }
      await this.removeFile(backup);
    }
  }

  removeFile(path: string): Promise<void> {
    return call<void>((cb) => this.sftp.unlink(path, cb as (err?: Error | null) => void));
  }

  removeDir(path: string): Promise<void> {
    return call<void>((cb) => this.sftp.rmdir(path, cb as (err?: Error | null) => void));
  }

  chmod(path: string, mode: number): Promise<void> {
    return call<void>((cb) => this.sftp.chmod(path, mode, cb as (err?: Error | null) => void));
  }

  async open(path: string, mode: 'r' | 'w' | 'r+'): Promise<RandomFile> {
    const { sftp } = this;
    const handle = await call<Buffer>((cb) => sftp.open(path, mode, cb));
    return {
      read: (position, length) =>
        new Promise((resolve, reject) => {
          const buffer = Buffer.allocUnsafe(length);
          sftp.read(handle, buffer, 0, length, position, (err, bytesRead) => {
            // Fim do arquivo chega como erro de código 1 em alguns servidores.
            if (err && (err as { code?: number }).code !== 1) reject(err);
            else resolve(buffer.subarray(0, err ? 0 : bytesRead));
          });
        }),
      write: (position, data) => call<void>((cb) => sftp.write(handle, data, 0, data.length, position, cb as (err?: Error | null) => void)),
      close: () => call<void>((cb) => sftp.close(handle, cb as (err?: Error | null) => void)),
    };
  }
}
