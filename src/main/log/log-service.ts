import { appendFile, mkdir, readFile, rename, stat } from 'node:fs/promises';
import { join } from 'node:path';

export const LOG_FILE = 'gunslinger.log';
const MAX_BYTES = 1024 * 1024;
const MAX_ENTRY = 8000;

export type LogLevel = 'info' | 'warn' | 'error';

/** Texto de um erro qualquer, com a pilha quando existe. */
export function describeError(err: unknown): string {
  if (err instanceof Error) return err.stack ?? `${err.name}: ${err.message}`;
  return typeof err === 'string' ? err : JSON.stringify(err) ?? String(err);
}

/** Uma entrada por linha física inicial; as demais linhas (pilha) ficam recuadas. */
export function formatEntry(at: Date, level: LogLevel, source: string, text: string): string {
  const body = text.slice(0, MAX_ENTRY).replace(/\r\n?/g, '\n').trimEnd().replace(/\n/g, '\n    ');
  return `${at.toISOString()} ${level.toUpperCase()} [${source}] ${body}\n`;
}

/**
 * Log local em `logs/gunslinger.log`, com uma versão anterior (`.1`) ao passar de 1 MB.
 * Nunca lança: falhar ao gravar o log não pode virar outro erro. Nada sai da máquina.
 */
export class LogService {
  private queue: Promise<void> = Promise.resolve();

  constructor(
    readonly dir: string,
    private readonly now: () => Date = () => new Date(),
    private readonly maxBytes = MAX_BYTES,
  ) {}

  get path(): string {
    return join(this.dir, LOG_FILE);
  }

  write(level: LogLevel, source: string, detail: unknown): void {
    const entry = formatEntry(this.now(), level, source, describeError(detail));
    this.queue = this.queue.then(() => this.append(entry)).catch(() => undefined);
  }

  error(source: string, err: unknown): void {
    console.error(`[${source}]`, err);
    this.write('error', source, err);
  }

  /** Espera as gravações pendentes (diagnóstico, saída do app). */
  async flush(): Promise<void> {
    await this.queue;
  }

  /** Últimas linhas do log ('' se ainda não existe). */
  async tail(lines: number): Promise<string> {
    await this.flush();
    const text = await readFile(this.path, 'utf8').catch(() => '');
    return text.trimEnd().split('\n').slice(-lines).join('\n');
  }

  private async append(entry: string): Promise<void> {
    await mkdir(this.dir, { recursive: true });
    const size = await stat(this.path).then((s) => s.size, () => 0);
    if (size > 0 && size + Buffer.byteLength(entry) > this.maxBytes) await rename(this.path, `${this.path}.1`);
    await appendFile(this.path, entry, 'utf8');
  }
}
