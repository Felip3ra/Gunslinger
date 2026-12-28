import { posix, resolve } from 'node:path';
import type { Env } from '../env/env-utils';
import type { PlatformAdapter } from '../platform/types';
import { runToolBytes, type ToolBytesResult } from '../tools/run-tool';

export const WSL_UNC = /^\\\\wsl(?:\.localhost|\$)\\([^\\]+)(\\.*)?$/i;
/** `--pathspec-from-file`. */
export { MIN_GIT_VERSION } from '@shared/git/types';

export interface RepoLocation {
  /** Identifica o repositório (uma worktree tem a sua). */
  key: string;
  /** Raiz da árvore de trabalho, como caminho do sistema do app (UNC no WSL). */
  toplevel: string;
  gitDir: string;
  /** Onde ficam as refs; difere de `gitDir` numa worktree. */
  commonDir: string;
  /** true quando fica dentro do WSL (não dá para observar com fs.watch). */
  remote: boolean;
}

export interface GitRunOptions {
  timeoutMs?: number;
  input?: string | Uint8Array;
  signal?: AbortSignal;
  /** Operação que altera o repositório ou acessa a rede (senão, não disputa o bloqueio do índice). */
  write?: boolean;
  extraEnv?: Record<string, string>;
  onStderr?: (text: string) => void;
}

export type LocateResult = { location: RepoLocation } | { problem: 'noGit' | 'notRepo' | 'timeout'; message: string };

const uncOf = (distro: string, path: string): string => `\\\\wsl.localhost\\${distro}${path.replace(/\//g, '\\')}`;

/** Caminho escrito pelo Git deste repositório, como caminho do sistema do app. */
export function fromGitPath({ toplevel }: RepoLocation, path: string): string {
  const wsl = WSL_UNC.exec(toplevel);
  if (wsl) return uncOf(wsl[1]!, path);
  return toplevel.includes('\\') ? path.replace(/\//g, '\\') : path;
}

/** O contrário; null se a pasta não é visível para o Git do WSL. */
export function toGitPath({ toplevel }: RepoLocation, path: string): string | null {
  const wsl = WSL_UNC.exec(toplevel);
  if (!wsl) return path;
  const target = WSL_UNC.exec(path);
  return target && target[1]!.toLowerCase() === wsl[1]!.toLowerCase() ? (target[2] ?? '/').replace(/\\/g, '/') : null;
}

const READ_TIMEOUT_MS = 15_000;

/** Executa o Git do sistema ou, para pastas do WSL, o da distribuição. */
export class GitRunner {
  constructor(
    private readonly platform: PlatformAdapter,
    private readonly env: () => Env,
  ) {}

  private spec(cwd: string, args: string[], extraEnv: Record<string, string> = {}): { tool: string; args: string[]; cwd: string } {
    const wsl = WSL_UNC.exec(cwd);
    if (wsl) {
      // Git do Windows sobre \\wsl.localhost é lento e esbarra em safe.directory: usa o git da distribuição.
      // `--exec` não passa pelo shell do Linux, que interpretaria `$(...)` num nome de arquivo ou branch.
      return {
        tool: 'wsl.exe',
        args: ['-d', wsl[1]!, '--exec', 'env', 'GIT_TERMINAL_PROMPT=0', 'GIT_EDITOR=:', ...Object.entries(extraEnv).map(([k, v]) => `${k}=${v}`), 'git', '-C', (wsl[2] ?? '/').replace(/\\/g, '/'), ...args],
        cwd: 'C:\\',
      };
    }
    return { tool: 'git', args: ['-C', cwd, ...args], cwd };
  }

  run(cwd: string, args: string[], options: GitRunOptions = {}): Promise<ToolBytesResult> {
    const s = this.spec(cwd, options.write ? args : ['--no-optional-locks', ...args], options.extraEnv);
    return runToolBytes(this.platform, s.tool, s.args, {
      cwd: s.cwd,
      env: this.env(),
      // `:` é o editor que o Git entende como "não abrir": aqui ninguém o veria.
      extraEnv: { GIT_TERMINAL_PROMPT: '0', GIT_EDITOR: ':', ...options.extraEnv },
      timeoutMs: options.timeoutMs ?? READ_TIMEOUT_MS,
      ...(options.input !== undefined ? { input: options.input } : {}),
      ...(options.signal ? { signal: options.signal } : {}),
      ...(options.onStderr ? { onStderr: options.onStderr } : {}),
    });
  }

  /** `run` com a saída em texto UTF-8. */
  async text(cwd: string, args: string[], options: GitRunOptions = {}): Promise<Omit<ToolBytesResult, 'stdout'> & { stdout: string }> {
    const r = await this.run(cwd, args, options);
    return { ...r, stdout: r.stdout.toString('utf8') };
  }

  /** "2.47.0", ou null se o Git não foi encontrado. */
  async version(cwd: string): Promise<string | null> {
    const r = await this.text(cwd, ['--version']);
    return /(\d+\.\d+(?:\.\d+)?)/.exec(r.stdout)?.[1] ?? null;
  }

  async locate(cwd: string, timeoutMs?: number): Promise<LocateResult> {
    const r = await this.text(cwd, ['rev-parse', '--absolute-git-dir', '--git-common-dir', '--show-toplevel'], timeoutMs ? { timeoutMs } : {});
    if (!r.found) return { problem: 'noGit', message: '' };
    if (r.timedOut) return { problem: 'timeout', message: '' };
    const [gitDir, common, top] = r.stdout.trim().split(/\r?\n/);
    if (r.exitCode !== 0 || !gitDir || !common || !top) return { problem: 'notRepo', message: r.stderr.trim() };
    const wsl = WSL_UNC.exec(cwd);
    if (wsl) {
      const unc = (p: string): string => uncOf(wsl[1]!, p);
      const base = (wsl[2] ?? '/').replace(/\\/g, '/');
      return { location: { key: `wsl:${wsl[1]!.toLowerCase()}:${gitDir}`, toplevel: unc(top), gitDir: unc(gitDir), commonDir: unc(posix.resolve(base, common)), remote: true } };
    }
    const native = this.platform.name === 'win32' ? (p: string): string => p.replace(/\//g, '\\') : (p: string): string => p;
    const dir = native(gitDir);
    return { location: { key: this.platform.name === 'win32' ? dir.toLowerCase() : dir, toplevel: native(top), gitDir: dir, commonDir: resolve(cwd, native(common)), remote: false } };
  }
}

/** true se `version` ("2.25.1") é igual ou mais nova que `minimum` ("2.25"). */
export function versionAtLeast(version: string, minimum: string): boolean {
  const a = version.split('.').map(Number);
  const b = minimum.split('.').map(Number);
  for (let i = 0; i < b.length; i++) if ((a[i] ?? 0) !== b[i]) return (a[i] ?? 0) > b[i]!;
  return true;
}
