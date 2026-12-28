import { randomUUID } from 'node:crypto';
import { translateFsError, type TransferItem } from '@shared/sftp';
import { abortable, CancelledError, copyChunks, resumeOffset } from './copy-file';
import { alreadyExists, type SideFs } from './side-fs';

export const MAX_ACTIVE = 3;
const NOTIFY_MS = 250;
/** Sufixo do arquivo enquanto a cópia não termina: o destino só aparece (ou é trocado) completo. */
export const PARTIAL_SUFFIX = '.gspart';

export interface TransferJob {
  panelId: string;
  direction: 'upload' | 'download';
  name: string;
  from: string;
  to: string;
  size: number;
  /** O usuário aceitou substituir o arquivo que está lá. */
  replace: boolean;
}

interface Entry {
  item: TransferItem;
  job: TransferJob;
  progress: { contiguous: number };
  /** Tamanho e data da origem quando a cópia começou: se mudarem, não dá para retomar. */
  version: string | null;
  abort: AbortController | null;
  samples: { at: number; done: number };
}

export interface QueueDeps {
  /** Os dois lados do painel; null se ele está desconectado. */
  sides(panelId: string, direction: 'upload' | 'download'): { source: SideFs; target: SideFs } | null;
  notify(items: TransferItem[]): void;
  now?: () => number;
}

/** Fila de cópias de arquivos: no máximo 3 por vez, com cancelar, falhar e retomar. */
export class TransferQueue {
  private readonly entries = new Map<string, Entry>();
  private active = 0;
  private readonly dirty = new Set<string>();
  private timer: NodeJS.Timeout | null = null;

  constructor(private readonly deps: QueueDeps) {}

  add(jobs: readonly TransferJob[]): void {
    for (const job of jobs) {
      const id = randomUUID();
      this.entries.set(id, {
        job,
        item: { id, panelId: job.panelId, direction: job.direction, name: job.name, size: job.size, done: 0, status: 'waiting', error: null, bytesPerSec: 0 },
        progress: { contiguous: 0 },
        version: null,
        abort: null,
        samples: { at: 0, done: 0 },
      });
      this.touch(id);
    }
    this.pump();
  }

  list(panelId: string): TransferItem[] {
    return [...this.entries.values()].filter((e) => e.item.panelId === panelId).map((e) => ({ ...e.item }));
  }

  /** Quantas ainda não terminaram. */
  pending(panelId?: string): number {
    return [...this.entries.values()].filter((e) => (!panelId || e.item.panelId === panelId) && (e.item.status === 'waiting' || e.item.status === 'running')).length;
  }

  cancel(panelId: string, id: string | null): void {
    for (const e of this.entries.values()) {
      if (e.item.panelId !== panelId || (id && e.item.id !== id)) continue;
      if (e.item.status === 'running') e.abort?.abort(new CancelledError());
      else if (e.item.status === 'waiting') this.finish(e, 'cancelled', null);
      else if (e.item.status === 'failed' && id) {
        // Desistiu de retomar: o parcial não serve mais.
        void this.removePartial(e);
        this.finish(e, 'cancelled', null);
      }
    }
  }

  retry(panelId: string, id: string | null): void {
    for (const e of this.entries.values()) {
      if (e.item.panelId !== panelId || (id && e.item.id !== id) || e.item.status !== 'failed') continue;
      Object.assign(e.item, { status: 'waiting', error: null });
      this.touch(e.item.id);
    }
    this.pump();
  }

  /** A conexão caiu: o que faltava fica como "Falhou", para tentar de novo depois. */
  failPanel(panelId: string, message: string): void {
    for (const e of this.entries.values()) {
      if (e.item.panelId !== panelId) continue;
      if (e.item.status === 'running') e.abort?.abort(new Error(message));
      else if (e.item.status === 'waiting') this.finish(e, 'failed', message);
    }
  }

  /** Tira da lista o que já terminou. */
  clearFinished(panelId: string): void {
    for (const [id, e] of this.entries) if (e.item.panelId === panelId && (e.item.status === 'done' || e.item.status === 'cancelled')) this.entries.delete(id);
  }

  /** Painel fechado: cancela tudo e espera as cópias pararem. */
  async closePanel(panelId: string): Promise<void> {
    this.cancel(panelId, null);
    for (let i = 0; i < 40 && this.pending(panelId) > 0; i++) await new Promise((r) => setTimeout(r, 25));
    for (const [id, e] of this.entries) if (e.item.panelId === panelId) this.entries.delete(id);
  }

  private pump(): void {
    for (const e of this.entries.values()) {
      if (this.active >= MAX_ACTIVE) return;
      if (e.item.status !== 'waiting') continue;
      this.active++;
      e.item.status = 'running';
      this.touch(e.item.id);
      void this.run(e).finally(() => {
        this.active--;
        this.pump();
      });
    }
  }

  private async run(e: Entry): Promise<void> {
    e.abort = new AbortController();
    const { signal } = e.abort;
    try {
      const sides = this.deps.sides(e.job.panelId, e.job.direction);
      if (!sides) throw new Error('Desconectado do servidor');
      await this.copy(e, sides.source, sides.target, signal);
      this.finish(e, 'done', null);
    } catch (err) {
      const reason: unknown = signal.aborted ? signal.reason : err;
      if (reason instanceof CancelledError) {
        await this.removePartial(e);
        this.finish(e, 'cancelled', null);
      } else this.finish(e, 'failed', translateFsError(reason));
    } finally {
      e.abort = null;
    }
  }

  private async copy(e: Entry, source: SideFs, target: SideFs, signal: AbortSignal): Promise<void> {
    const { job, item } = e;
    const wait = <T>(p: Promise<T>): Promise<T> => abortable(p, signal);
    const info = await wait(source.stat(job.from));
    if (!info || info.type !== 'file') throw Object.assign(new Error(), { code: 'ENOENT' });
    const version = `${info.size}:${info.mtime}`;
    if (e.version !== version) e.progress.contiguous = 0;
    e.version = version;
    item.size = info.size;

    // Substituir um link troca o arquivo apontado, não o link.
    const existing = await wait(target.stat(job.to));
    if (existing && !job.replace) throw alreadyExists();
    const finalPath = existing && target.style === 'posix' ? await wait(target.resolve(job.to)) : job.to;
    const partial = finalPath + PARTIAL_SUFFIX;

    const from = await wait(source.open(job.from, 'r'));
    try {
      e.progress.contiguous = e.progress.contiguous > 0 ? await wait(resumeOffset(from, target, partial, e.progress.contiguous, info.size)) : 0;
      let path = partial;
      let inPlace = false;
      let to;
      try {
        to = await wait(target.open(partial, e.progress.contiguous > 0 ? 'r+' : 'w'));
      } catch (err) {
        // Pasta sem permissão de criar arquivos, mas o arquivo pode ser gravável.
        if (!existing || signal.aborted) throw err;
        inPlace = true;
      }
      if (to && existing?.uid !== undefined && (await wait(target.stat(partial)))?.uid !== existing.uid) {
        // Trocar o arquivo mudaria o dono dele: grava por cima.
        await to.close();
        await target.removeFile(partial).catch(() => undefined);
        inPlace = true;
      }
      if (inPlace) {
        path = finalPath;
        e.progress.contiguous = 0;
        to = await wait(target.open(path, 'w'));
      }
      item.done = e.progress.contiguous;
      e.samples = { at: this.now(), done: item.done };
      try {
        await copyChunks(from, to!, info.size, e.progress, signal, (n) => {
          item.done += n;
          this.touch(item.id);
        });
      } finally {
        // Com a conexão caída, o fechamento pode nunca responder.
        const closing = to!.close();
        if (signal.aborted) closing.catch(() => undefined);
        else await closing;
      }
      const written = await wait(target.stat(path));
      if (written?.size !== info.size) throw new Error('O tamanho do arquivo no destino não confere com o da origem');
      if (inPlace) return;
      if (existing) {
        if (existing.mode !== undefined) await wait(target.chmod(partial, existing.mode));
        await wait(target.replace(partial, finalPath));
      } else await wait(target.rename(partial, finalPath));
    } finally {
      from.close().catch(() => undefined);
    }
  }

  private async removePartial(e: Entry): Promise<void> {
    const sides = this.deps.sides(e.job.panelId, e.job.direction);
    if (!sides) return;
    const real = e.job.replace && sides.target.style === 'posix' ? await sides.target.resolve(e.job.to).catch(() => e.job.to) : e.job.to;
    await sides.target.removeFile(real + PARTIAL_SUFFIX).catch(() => undefined);
  }

  private finish(e: Entry, status: 'done' | 'failed' | 'cancelled', error: string | null): void {
    Object.assign(e.item, { status, error, bytesPerSec: 0, ...(status === 'done' ? { done: e.item.size } : {}) });
    this.touch(e.item.id);
  }

  private now(): number {
    return (this.deps.now ?? Date.now)();
  }

  private touch(id: string): void {
    this.dirty.add(id);
    this.timer ??= setTimeout(() => this.flush(), NOTIFY_MS);
  }

  private flush(): void {
    this.timer = null;
    const changed: TransferItem[] = [];
    for (const id of this.dirty) {
      const e = this.entries.get(id);
      if (!e) continue;
      if (e.item.status === 'running') {
        const at = this.now();
        const seconds = (at - e.samples.at) / 1000;
        if (seconds > 0) {
          const rate = (e.item.done - e.samples.done) / seconds;
          e.item.bytesPerSec = Math.max(0, e.item.bytesPerSec ? e.item.bytesPerSec * 0.7 + rate * 0.3 : rate);
          e.samples = { at, done: e.item.done };
        }
      }
      changed.push({ ...e.item });
    }
    this.dirty.clear();
    if (changed.length > 0) this.deps.notify(changed);
  }
}
