import { execFile } from 'node:child_process';
import type { Env } from '../env/env-utils';
import type { PlatformAdapter } from '../platform';

export interface ToolRunResult {
  found: boolean;
  exitCode: number | null;
  stdout: string;
  stderr: string;
  timedOut: boolean;
  /** A saída passou do limite e o programa foi encerrado; `stdout` tem o começo. */
  truncated?: boolean;
}

export interface RunToolOptions {
  cwd: string;
  env: Env;
  timeoutMs?: number;
  extraEnv?: Env;
  /** Texto ou bytes para a entrada padrão. */
  input?: string | Uint8Array;
  /** Cancela a execução (encerra a árvore de processos). */
  signal?: AbortSignal;
  /** Mensagens conforme chegam (andamento). */
  onStderr?: (text: string) => void;
}

export type ToolBytesResult = Omit<ToolRunResult, 'stdout'> & { stdout: Buffer; cancelled: boolean };

const MAX_OUTPUT = 16 * 1024 * 1024;

/**
 * Executa uma ferramenta externa (git, node, dotnet...) sem shell, com o ambiente informado e timeout.
 * Nunca lança: ferramenta ausente vira { found: false }.
 */
export async function runTool(platform: PlatformAdapter, name: string, args: string[], options: RunToolOptions): Promise<ToolRunResult> {
  const { found, exitCode, stdout, stderr, timedOut, truncated } = await runToolBytes(platform, name, args, options);
  return { found, exitCode, stdout: stdout.toString('utf8'), stderr, timedOut, ...(truncated ? { truncated } : {}) };
}

/** Como `runTool`, com a saída em bytes: conteúdo de arquivos pode não ser UTF-8. */
export async function runToolBytes(platform: PlatformAdapter, name: string, args: string[], options: RunToolOptions): Promise<ToolBytesResult> {
  const env = { ...options.env, ...options.extraEnv };
  const failed = (found: boolean, stderr = '', cancelled = false): ToolBytesResult => ({ found, exitCode: null, stdout: Buffer.alloc(0), stderr, timedOut: false, cancelled });
  const file = await platform.resolveExecutable(name, env);
  if (!file) return failed(false);
  if (options.signal?.aborted) return failed(true, '', true);

  let spec;
  try {
    spec = platform.buildSpawn(file, args);
  } catch (err) {
    return failed(true, String(err));
  }

  const timeoutMs = options.timeoutMs ?? 10_000;
  return new Promise((resolve) => {
    let timedOut = false;
    let cancelled = false;
    let truncated = false;
    let received = 0;
    const child = execFile(
      spec.file,
      spec.args,
      {
        cwd: options.cwd,
        env,
        windowsHide: true,
        windowsVerbatimArguments: spec.windowsVerbatimArguments ?? false,
        // Folga: quem encerra ao passar do limite é o `data` abaixo, com a árvore toda.
        maxBuffer: MAX_OUTPUT * 2,
        encoding: 'buffer',
      },
      (err, stdout, stderr) => {
        clearTimeout(timer);
        options.signal?.removeEventListener('abort', cancel);
        const code = err ? (typeof err.code === 'number' ? err.code : null) : 0;
        resolve({ found: true, exitCode: timedOut || cancelled || truncated ? null : code, stdout, stderr: stderr.toString('utf8'), timedOut, cancelled, ...(truncated ? { truncated } : {}) });
      },
    );
    // Scripts .cmd rodam dentro de um cmd.exe, e o git chama hooks e o ssh: é preciso encerrar a árvore.
    const stop = async (): Promise<void> => {
      if (child.pid === undefined) child.kill();
      else await platform.killTree(child.pid, options.signal ? await platform.listDescendants(child.pid).catch(() => []) : []);
      // Um neto que escapou da árvore (hooks no Git Bash) seguraria a saída aberta até terminar.
      child.stdout?.destroy();
      child.stderr?.destroy();
    };
    child.stdout?.on('data', (chunk: Buffer) => {
      received += chunk.length;
      if (truncated || received <= MAX_OUTPUT) return;
      truncated = true;
      child.stdout?.pause();
      void stop();
    });
    const cancel = (): void => {
      cancelled = true;
      void stop();
    };
    if (options.onStderr) child.stderr?.on('data', (chunk: Buffer) => options.onStderr!(chunk.toString('utf8')));
    const timer = setTimeout(() => {
      timedOut = true;
      void stop();
    }, timeoutMs);
    options.signal?.addEventListener('abort', cancel, { once: true });
    if (options.input !== undefined) {
      // O processo pode sair sem ler tudo (EPIPE): o código de saída já conta o que houve.
      child.stdin?.on('error', () => undefined);
      child.stdin?.end(options.input);
    }
  });
}
