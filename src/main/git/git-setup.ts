import { existsSync } from 'node:fs';
import { mkdir, readdir, rm, rmdir, stat } from 'node:fs/promises';
import { isAbsolute, join } from 'node:path';
import { maskCredentials, remoteUrlProblem } from '@shared/git/actions';
import { clonePlan, folderNameProblem, type CloneRequest, type GitSetupResult } from '@shared/git/repos';
import type { GitRunner } from './git-runner';

const CLONE_TIMEOUT_MS = 2 * 60 * 60_000;
const PROGRESS_EVERY_MS = 200;

const isFolder = async (path: string): Promise<boolean> => (await stat(path).catch(() => null))?.isDirectory() ?? false;

/** null se dá para criar algo em `path`: ele não existe ou é uma pasta vazia. */
export async function occupied(path: string): Promise<string | null> {
  if (!existsSync(path)) return null;
  const names = await readdir(path).catch(() => null);
  return names?.length === 0 ? null : `${path} já existe e não está vazia. Nada foi feito.`;
}

/** O que acontece antes de haver um repositório para o painel mostrar. */
export class GitSetup {
  private cloning: AbortController | null = null;

  constructor(
    private readonly git: GitRunner,
    private readonly onProgress: (line: string) => void,
  ) {}

  busyCount(): number {
    return this.cloning ? 1 : 0;
  }

  cancel(): void {
    this.cloning?.abort();
  }

  async init(cwd: string): Promise<GitSetupResult> {
    if (!isAbsolute(cwd) || !(await isFolder(cwd))) return { ok: false, message: 'Essa pasta não existe mais.' };
    // Um repositório que o Git se recusa a abrir (de outro dono) também conta.
    if (existsSync(join(cwd, '.git')) || (await this.git.run(cwd, ['rev-parse', '--git-dir'])).exitCode === 0) return { ok: false, message: 'Esta pasta já está em um repositório Git.' };
    const r = await this.git.run(cwd, ['init'], { write: true });
    return r.exitCode === 0 ? { ok: true, path: cwd } : { ok: false, message: r.found ? r.stderr.trim() || 'O Git não conseguiu iniciar o repositório.' : 'O Git não foi encontrado.' };
  }

  async clone(request: CloneRequest): Promise<GitSetupResult> {
    const { parent, name } = request;
    const url = request.url.trim();
    const problem = remoteUrlProblem(url) ?? folderNameProblem(name);
    if (problem) return { ok: false, message: problem };
    if (this.cloning) return { ok: false, message: 'Já há um clone em andamento.' };
    const abort = new AbortController();
    this.cloning = abort;
    try {
      if (!isAbsolute(parent) || !(await isFolder(parent))) return { ok: false, message: 'A pasta de destino não existe.' };
      const path = join(parent, name);
      const busy = await occupied(path);
      if (busy) return { ok: false, message: busy };
      // Criada aqui: se algo der errado, só o que o clone pôs nela é apagado.
      const existed = existsSync(path);
      await mkdir(path, { recursive: true });
      let last = 0;
      const r = await this.git.run(parent, clonePlan({ ...request, url }).args, {
        write: true,
        timeoutMs: CLONE_TIMEOUT_MS,
        signal: abort.signal,
        onStderr: (text) => {
          const line = text.split(/[\r\n]+/).filter((l) => l.trim()).pop();
          if (!line || Date.now() - last < PROGRESS_EVERY_MS) return;
          last = Date.now();
          this.onProgress(maskCredentials(line.trim()));
        },
      });
      if (r.exitCode === 0) return { ok: true, path };
      const left = await this.removePartial(path, existed);
      if (r.cancelled) return { ok: false, cancelled: true, message: `Clone cancelado.${left}` };
      const output = maskCredentials(r.stderr.split('\n').map((l) => l.split('\r').pop()!.trim()).filter(Boolean).slice(-20).join('\n'));
      return { ok: false, message: (r.found ? (r.timedOut ? 'O clone demorou demais e foi interrompido.' : output || 'O Git não conseguiu clonar.') : 'O Git não foi encontrado.') + left };
    } catch (err) {
      return { ok: false, message: err instanceof Error ? err.message : String(err) };
    } finally {
      this.cloning = null;
    }
  }

  private async removePartial(path: string, existed: boolean): Promise<string> {
    try {
      // O processo encerrado pode segurar arquivos por um instante.
      const options = { recursive: true, force: true, maxRetries: 10, retryDelay: 200 };
      for (const name of await readdir(path).catch(() => [])) await rm(join(path, name), options);
      if (!existed) await rmdir(path).catch(() => undefined);
      return '';
    } catch {
      return `\nParte dos arquivos ficou em ${path}.`;
    }
  }
}
