import type { RandomFile, SideFs } from './side-fs';

const CHUNK = 32 * 1024;
const CONCURRENCY = 64;
/** Trecho conferido antes de retomar. */
const TAIL = 64 * 1024;

export class CancelledError extends Error {
  constructor(message = 'Cancelado') {
    super(message);
  }
}

/** Interrompe a espera de uma operação quando a transferência é cancelada ou a conexão cai. */
export function abortable<T>(work: Promise<T>, signal: AbortSignal): Promise<T> {
  if (signal.aborted) {
    work.catch(() => undefined);
    return Promise.reject(signal.reason as Error);
  }
  return new Promise((resolve, reject) => {
    const onAbort = (): void => reject(signal.reason as Error);
    signal.addEventListener('abort', onAbort, { once: true });
    work.then(resolve, reject).finally(() => signal.removeEventListener('abort', onAbort));
  });
}

async function readFully(file: RandomFile, position: number, length: number): Promise<Buffer> {
  const parts: Buffer[] = [];
  let got = 0;
  while (got < length) {
    const part = await file.read(position + got, length - got);
    if (part.length === 0) break;
    parts.push(part);
    got += part.length;
  }
  return parts.length === 1 ? parts[0]! : Buffer.concat(parts);
}

export interface CopyProgress {
  /** Bytes gravados desde o início sem falhas no meio: de onde dá para retomar. */
  contiguous: number;
}

/**
 * Copia blocos em paralelo, de qualquer lado para qualquer lado. Os blocos terminam fora de ordem:
 * `progress.contiguous` diz até onde o destino está completo, para a retomada não confiar em buracos.
 */
export async function copyChunks(source: RandomFile, target: RandomFile, size: number, progress: CopyProgress, signal: AbortSignal, onBytes: (n: number) => void): Promise<void> {
  let next = progress.contiguous;
  const finished = new Map<number, number>();
  let failed = false;
  const worker = async (): Promise<void> => {
    while (next < size && !failed) {
      const position = next;
      const length = Math.min(CHUNK, size - position);
      next += length;
      const data = await abortable(readFully(source, position, length), signal);
      if (data.length < length) throw new Error('O arquivo mudou durante a transferência');
      await abortable(target.write(position, data), signal);
      finished.set(position, length);
      for (let len = finished.get(progress.contiguous); len !== undefined; len = finished.get(progress.contiguous)) {
        finished.delete(progress.contiguous);
        progress.contiguous += len;
      }
      onBytes(length);
    }
  };
  const workers = Array.from({ length: CONCURRENCY }, () =>
    worker().catch((err: unknown) => {
      failed = true;
      throw err;
    }),
  );
  const results = await Promise.allSettled(workers);
  const error = results.find((r) => r.status === 'rejected');
  if (error) throw (error as PromiseRejectedResult).reason;
}

/** De onde retomar: 0 se o parcial não existe, é maior que a origem ou o fim dele não bate com ela. */
export async function resumeOffset(source: RandomFile, targetFs: SideFs, partial: string, contiguous: number, size: number): Promise<number> {
  const stat = await targetFs.stat(partial);
  if (!stat || stat.size > size) return 0;
  const offset = Math.min(contiguous, stat.size);
  if (offset <= 0) return 0;
  const start = Math.max(0, offset - TAIL);
  const file = await targetFs.open(partial, 'r');
  try {
    const [mine, theirs] = await Promise.all([readFully(file, start, offset - start), readFully(source, start, offset - start)]);
    return mine.equals(theirs) ? offset : 0;
  } finally {
    await file.close().catch(() => undefined);
  }
}
