import { closeSync, fstatSync, ftruncateSync, lstatSync, mkdirSync, openSync, readdirSync, readSync, renameSync, rmdirSync, statSync, unlinkSync, writeSync, type Stats } from 'node:fs';
import { join, posix } from 'node:path';
import { utils, type SFTPWrapper } from 'ssh2';

const { STATUS_CODE, OPEN_MODE } = utils.sftp;

export interface SftpFixture {
  /** Pasta local que faz o papel de `/` no servidor. */
  root: string;
  /** Modos pedidos por chmod (o Windows não guarda o bit de execução). */
  modes: Map<string, number>;
  /** Atraso de cada bloco, para dar tempo de cancelar ou derrubar. */
  delayMs: number;
  /** Caminhos que respondem "permissão negada". */
  denied: Set<string>;
}

/** Subsistema SFTP de teste sobre uma pasta local; a pasta inicial é `/home`. */
export function serveSftp(sftp: SFTPWrapper, fx: SftpFixture): void {
  const files = new Map<number, number>();
  const dirs = new Map<number, { path: string; sent: boolean }>();
  let next = 0;
  const real = (p: string): string => join(fx.root, ...posix.resolve('/home', p).split('/').filter(Boolean));
  const abs = (p: string): string => posix.resolve('/home', p);
  const toHandle = (n: number): Buffer => {
    const b = Buffer.alloc(4);
    b.writeUInt32BE(n);
    return b;
  };
  const attrs = (path: string, s: Stats) => ({
    mode: (s.isDirectory() ? 0o040000 : s.isSymbolicLink() ? 0o120000 : 0o100000) | (fx.modes.get(abs(path)) ?? (s.isDirectory() ? 0o755 : 0o644)),
    uid: 1000,
    gid: 1000,
    size: s.size,
    atime: Math.floor(s.atimeMs / 1000),
    mtime: Math.floor(s.mtimeMs / 1000),
  });
  const attempt = (reqid: number, path: string | null, work: () => void): void => {
    if (path && fx.denied.has(abs(path))) return sftp.status(reqid, STATUS_CODE.PERMISSION_DENIED);
    try {
      work();
    } catch (err) {
      sftp.status(reqid, (err as NodeJS.ErrnoException).code === 'ENOENT' ? STATUS_CODE.NO_SUCH_FILE : STATUS_CODE.FAILURE);
    }
  };
  const ok = (reqid: number): void => sftp.status(reqid, STATUS_CODE.OK);
  const later = (work: () => void): void => void (fx.delayMs ? setTimeout(work, fx.delayMs) : work());

  sftp.on('REALPATH', (reqid, path) => sftp.name(reqid, [{ filename: abs(path), longname: abs(path), attrs: {} as never }]));
  sftp.on('STAT', (reqid, path) => attempt(reqid, path, () => sftp.attrs(reqid, attrs(path, statSync(real(path))))));
  sftp.on('LSTAT', (reqid, path) => attempt(reqid, path, () => sftp.attrs(reqid, attrs(path, lstatSync(real(path))))));
  sftp.on('OPENDIR', (reqid, path) =>
    attempt(reqid, path, () => {
      readdirSync(real(path));
      dirs.set(++next, { path, sent: false });
      sftp.handle(reqid, toHandle(next));
    }),
  );
  sftp.on('READDIR', (reqid, handle) => {
    const dir = dirs.get(handle.readUInt32BE(0));
    if (!dir) return sftp.status(reqid, STATUS_CODE.FAILURE);
    if (dir.sent) return sftp.status(reqid, STATUS_CODE.EOF);
    dir.sent = true;
    const names = readdirSync(real(dir.path)).map((filename) => {
      const path = posix.join(abs(dir.path), filename);
      return { filename, longname: `-rw-r--r--    1 deploy   www          0 Jan  1 00:00 ${filename}`, attrs: attrs(path, lstatSync(real(path))) };
    });
    if (names.length === 0) return sftp.status(reqid, STATUS_CODE.EOF);
    return sftp.name(reqid, names);
  });
  sftp.on('OPEN', (reqid, path, flags) =>
    attempt(reqid, path, () => {
      const write = !!(flags & OPEN_MODE.WRITE);
      const mode = !write ? 'r' : flags & OPEN_MODE.TRUNC ? 'w+' : 'r+';
      files.set(++next, openSync(real(path), mode));
      sftp.handle(reqid, toHandle(next));
    }),
  );
  sftp.on('CLOSE', (reqid, handle) => {
    const id = handle.readUInt32BE(0);
    const fd = files.get(id);
    if (fd !== undefined) closeSync(fd);
    files.delete(id);
    dirs.delete(id);
    ok(reqid);
  });
  sftp.on('READ', (reqid, handle, offset, length) =>
    later(() =>
      attempt(reqid, null, () => {
        const buffer = Buffer.alloc(length);
        const n = readSync(files.get(handle.readUInt32BE(0))!, buffer, 0, length, offset);
        if (n === 0) sftp.status(reqid, STATUS_CODE.EOF);
        else sftp.data(reqid, buffer.subarray(0, n));
      }),
    ),
  );
  sftp.on('WRITE', (reqid, handle, offset, data) => {
    const copy = Buffer.from(data);
    later(() =>
      attempt(reqid, null, () => {
        const fd = files.get(handle.readUInt32BE(0))!;
        if (fstatSync(fd).size < offset) ftruncateSync(fd, offset);
        writeSync(fd, copy, 0, copy.length, offset);
        ok(reqid);
      }),
    );
  });
  const simple = (work: (path: string) => void) => (reqid: number, path: string): void =>
    attempt(reqid, path, () => {
      work(path);
      ok(reqid);
    });
  sftp.on('MKDIR', simple((p) => mkdirSync(real(p))));
  sftp.on('RMDIR', simple((p) => rmdirSync(real(p))));
  sftp.on('REMOVE', simple((p) => unlinkSync(real(p))));
  sftp.on('RENAME', (reqid, from, to) =>
    attempt(reqid, from, () => {
      renameSync(real(from), real(to));
      ok(reqid);
    }),
  );
  sftp.on('SETSTAT', (reqid, path, a) =>
    attempt(reqid, path, () => {
      statSync(real(path));
      if (a.mode !== undefined) fx.modes.set(abs(path), a.mode & 0o7777);
      ok(reqid);
    }),
  );
  // Conexão derrubada no meio de uma cópia: solta os arquivos (o Windows não deixa mexer em arquivo aberto).
  sftp.on('close', () => {
    for (const fd of files.values()) closeSync(fd);
    files.clear();
  });
}
