import { randomUUID } from 'node:crypto';
import type { SFTPWrapper } from 'ssh2';
import { isAbsolutePath, baseName, chmodApplies, isSafeName, joinPath, parentPath, translateFsError, type ChmodScope, type ConflictChoice, type FileEntry, type FileSide, type ListResult, type SftpConflict, type SftpEditChange, type SftpState, type TransferItem } from '@shared/sftp';
import { planTransfer, relKey, resolveConflicts, type ExistingItem, type SourceItem } from '@shared/sftp-plan';
import type { SshTarget } from '@shared/ssh';
import type { SaveResult } from '@shared/model';
import type { DesktopPort } from '../ports';
import type { SshHandle } from '../ssh/connection-pool';
import { LocalFs } from './local-fs';
import { RemoteEditService } from './remote-edit';
import { RemoteFs } from './remote-fs';
import type { FileStat, SideFs } from './side-fs';
import { TransferQueue, type TransferJob } from './transfer-queue';

/** Profundidade máxima ao percorrer pastas (proteção contra árvores anormais). */
const MAX_DEPTH = 64;
const MAX_ITEMS = 200_000;

export interface SftpDeps {
  acquire(target: SshTarget): Promise<SshHandle>;
  hostName(target: SshTarget): string;
  local: LocalFs;
  desktop: Pick<DesktopPort, 'trashItem'>;
  openEditor(file: string): Promise<{ ok: true } | { ok: false; error: string }>;
  editRoot: string;
  onState(state: SftpState): void;
  onTransfers(items: TransferItem[]): void;
  onConflict(conflict: SftpConflict): void;
  onEditChanged(change: SftpEditChange): void;
}

interface Panel {
  id: string;
  target: SshTarget;
  handle: SshHandle | null;
  sftp: SFTPWrapper | null;
  remote: RemoteFs | null;
  offClose: (() => void) | null;
}

type ConflictAnswer = { choice: ConflictChoice; applyToAll: boolean } | null;

/** Painéis SFTP: um canal por painel sobre a conexão do pool. */
export class SftpService {
  private readonly panels = new Map<string, Panel>();
  private readonly conflicts = new Map<string, { panelId: string; resolve(answer: ConflictAnswer): void }>();
  private readonly queue: TransferQueue;
  private readonly edits: RemoteEditService;

  constructor(private readonly deps: SftpDeps) {
    this.queue = new TransferQueue({
      sides: (panelId, direction) => this.sides(panelId, direction),
      notify: (items) => deps.onTransfers(items),
    });
    const copy = (panelId: string, direction: 'upload' | 'download', from: string, to: string): Promise<void> =>
      this.copyNow({ panelId, direction, name: from, from, to, size: 0, replace: true });
    this.edits = new RemoteEditService({
      root: deps.editRoot,
      remoteStat: (panelId, path) => this.remoteOf(panelId).stat(path),
      download: (panelId, from, to) => copy(panelId, 'download', from, to),
      upload: (panelId, from, to) => copy(panelId, 'upload', from, to),
      openEditor: deps.openEditor,
      notify: deps.onEditChanged,
    });
  }

  start(): Promise<void> {
    return this.edits.cleanup();
  }

  /** Abre (ou reconecta, com `panelId`) um painel. A fila de um painel reconectado continua lá. */
  async open(target: SshTarget, panelId: string | null): Promise<{ panelId: string; home: string }> {
    const panel: Panel = (panelId ? this.panels.get(panelId) : undefined) ?? { id: panelId ?? randomUUID(), target, handle: null, sftp: null, remote: null, offClose: null };
    this.disconnect(panel);
    this.panels.set(panel.id, panel);
    const handle = await this.deps.acquire(panel.target);
    if (this.panels.get(panel.id) !== panel) {
      handle.release();
      throw new Error('Painel fechado');
    }
    try {
      const sftp = await new Promise<SFTPWrapper>((resolve, reject) => {
        // A queda durante a abertura nem sempre chama o retorno.
        const off = handle.onClose((reason) => reject(new Error(reason ?? 'A conexão com o servidor caiu')));
        handle.client.sftp((err, s) => {
          off();
          if (err) reject(new Error('O servidor não oferece SFTP'));
          else resolve(s);
        });
      });
      const remote = new RemoteFs(sftp);
      const home = await remote.resolve('');
      const lost = (reason: string | null): void => this.lost(panel, handle, reason);
      Object.assign(panel, { handle, sftp, remote, offClose: handle.onClose(lost) });
      sftp.on('error', () => undefined);
      sftp.on('close', () => lost(null));
      this.deps.onState({ panelId: panel.id, connected: true, message: null });
      return { panelId: panel.id, home };
    } catch (err) {
      handle.release();
      throw err;
    }
  }

  private lost(panel: Panel, handle: SshHandle, reason: string | null): void {
    if (panel.handle !== handle) return;
    this.disconnect(panel);
    const message = reason ? `A conexão com o servidor caiu: ${reason}` : 'A conexão com o servidor caiu';
    this.queue.failPanel(panel.id, message);
    this.dropConflicts(panel.id);
    this.deps.onState({ panelId: panel.id, connected: false, message });
  }

  private disconnect(panel: Panel): void {
    const { handle, sftp } = panel;
    panel.offClose?.();
    Object.assign(panel, { handle: null, sftp: null, remote: null, offClose: null });
    try {
      sftp?.end();
    } catch {
      // canal já encerrado
    }
    handle?.release();
  }

  async close(panelId: string): Promise<void> {
    const panel = this.panels.get(panelId);
    if (!panel) return;
    this.dropConflicts(panelId);
    await this.queue.closePanel(panelId);
    await this.edits.closePanel(panelId);
    this.panels.delete(panelId);
    this.disconnect(panel);
  }

  /** O que se perde ao fechar o painel (ou o app, sem `panelId`). */
  async busy(panelId?: string): Promise<{ transfers: number; edits: string[] }> {
    return { transfers: this.queue.pending(panelId), edits: await this.edits.unsent(panelId) };
  }

  // ---------- arquivos ----------

  private remoteOf(panelId: string): RemoteFs {
    const remote = this.panels.get(panelId)?.remote;
    if (!remote) throw new Error('Desconectado do servidor');
    return remote;
  }

  private sides(panelId: string, direction: 'upload' | 'download'): { source: SideFs; target: SideFs } | null {
    const remote = this.panels.get(panelId)?.remote;
    if (!remote) return null;
    return direction === 'upload' ? { source: this.deps.local, target: remote } : { source: remote, target: this.deps.local };
  }

  private side(panelId: string, side: FileSide): SideFs {
    return side === 'local' ? this.deps.local : this.remoteOf(panelId);
  }

  async list(panelId: string, side: FileSide, path: string | null): Promise<ListResult> {
    try {
      // null: pasta inicial; '' no Windows: unidades.
      if (side === 'local' && path === '' && this.deps.local.style === 'win32') return { ok: true, path: '', entries: await this.deps.local.drives() };
      const fs = this.side(panelId, side);
      const resolved = await fs.resolve(path ?? '');
      return { ok: true, path: resolved, entries: await fs.list(resolved) };
    } catch (err) {
      const text = translateFsError(err);
      return { ok: false, error: text === 'Arquivo ou pasta não encontrado' ? 'Pasta não encontrada' : text };
    }
  }

  private async guard(work: () => Promise<void>): Promise<SaveResult> {
    try {
      await work();
      return { ok: true };
    } catch (err) {
      return { ok: false, error: translateFsError(err) };
    }
  }

  private checked(fs: SideFs, name: string): string {
    if (!isSafeName(fs.style, name)) throw new Error('Nome inválido');
    return name;
  }

  mkdir(panelId: string, side: FileSide, dir: string, name: string): Promise<SaveResult> {
    return this.guard(async () => {
      const fs = this.side(panelId, side);
      const path = joinPath(fs.style, dir, this.checked(fs, name));
      if (await fs.stat(path)) throw Object.assign(new Error(), { code: 'EEXIST' });
      await fs.mkdir(path);
    });
  }

  rename(panelId: string, side: FileSide, path: string, name: string): Promise<SaveResult> {
    return this.guard(async () => {
      const fs = this.side(panelId, side);
      const dir = parentPath(fs.style, path);
      if (!dir) throw new Error('Este item não pode ser renomeado');
      await fs.rename(path, joinPath(fs.style, dir, this.checked(fs, name)));
    });
  }

  /** Quantos itens os caminhos têm, contando o que há dentro das pastas. */
  async count(panelId: string, side: FileSide, paths: readonly string[]): Promise<number> {
    const fs = this.side(panelId, side);
    let total = 0;
    for await (const _ of this.walkAll(fs, paths)) total++;
    return total;
  }

  delete(panelId: string, side: FileSide, paths: readonly string[]): Promise<SaveResult> {
    return this.guard(async () => {
      const { style } = this.side(panelId, side);
      for (const path of paths) {
        if (!isAbsolutePath(style, path)) throw new Error('Caminho inválido');
        if (!parentPath(style, path)) throw new Error('A pasta raiz não pode ser excluída');
      }
      if (side === 'local') {
        for (const path of paths) await this.deps.desktop.trashItem(path);
        return;
      }
      const fs = this.remoteOf(panelId);
      const dirs: string[] = [];
      for await (const { path, entry } of this.walkAll(fs, paths)) {
        // Link: apaga o link, nunca o que ele aponta.
        if (entry.type === 'dir') dirs.push(path);
        else await fs.removeFile(path);
      }
      for (const dir of dirs.reverse()) await fs.removeDir(dir);
    });
  }

  chmod(panelId: string, paths: readonly string[], mode: number, recursive: ChmodScope | null): Promise<SaveResult> {
    return this.guard(async () => {
      const fs = this.remoteOf(panelId);
      if (!recursive) {
        for (const path of paths) await fs.chmod(path, mode);
        return;
      }
      // De dentro para fora: tirar o acesso de uma pasta não pode impedir de entrar nela.
      const targets: string[] = [];
      for await (const { path, entry } of this.walkAll(fs, paths)) if (chmodApplies(recursive, entry.type)) targets.push(path);
      for (const path of targets.reverse()) await fs.chmod(path, mode);
    });
  }

  /** Percorre os caminhos e o conteúdo das pastas, pais antes dos filhos, sem seguir links. */
  private async *walkAll(fs: SideFs, paths: readonly string[]): AsyncGenerator<{ path: string; rel: string[]; entry: FileEntry }> {
    let seen = 0;
    const walk = async function* (path: string, rel: string[], entry: FileEntry): AsyncGenerator<{ path: string; rel: string[]; entry: FileEntry }> {
      if (++seen > MAX_ITEMS) throw new Error('Itens demais de uma vez');
      if (rel.length > MAX_DEPTH) throw new Error('Pastas aninhadas demais');
      yield { path, rel, entry };
      if (entry.type !== 'dir') return;
      for (const child of await fs.list(path)) yield* walk(joinPath(fs.style, path, child.name), [...rel, child.name], child);
    };
    for (const path of paths) {
      const dir = parentPath(fs.style, path);
      const name = baseName(fs.style, path);
      // Pela lista da pasta de cima, que diz se o item é um link.
      const entry = dir ? (await fs.list(dir)).find((e) => e.name === name) : undefined;
      if (!entry) throw Object.assign(new Error(), { code: 'ENOENT' });
      yield* walk(path, [name], entry);
    }
  }

  // ---------- transferências ----------

  /** Lista a origem, pergunta sobre os conflitos e põe os arquivos na fila. */
  async transfer(panelId: string, direction: 'upload' | 'download', sources: readonly string[], targetDir: string): Promise<{ queued: number; skipped: { name: string; reason: string }[] }> {
    const remote = this.remoteOf(panelId);
    const [source, target]: [SideFs, SideFs] = direction === 'upload' ? [this.deps.local, remote] : [remote, this.deps.local];
    if (!isAbsolutePath(target.style, targetDir)) throw new Error('Escolha a pasta de destino');
    const items: SourceItem[] = [];
    const skipped: { name: string; reason: string }[] = [];
    try {
      for await (const { path, rel, entry } of this.walkAll(source, sources)) {
        let stat: Pick<FileStat, 'type' | 'size' | 'mtime'> = entry;
        if (entry.type === 'link') {
          const real = await source.stat(path).catch(() => null);
          if (real?.type !== 'file') {
            skipped.push({ name: rel.join('/'), reason: 'Link para pasta ou quebrado' });
            continue;
          }
          stat = real;
        }
        if (stat.type === 'other' || stat.type === 'link') skipped.push({ name: rel.join('/'), reason: 'Não é um arquivo comum' });
        else items.push({ path, rel, type: stat.type, size: stat.size, mtime: stat.mtime });
      }
      const existing = await this.existingItems(target, targetDir, items);
      const plan = planTransfer(items, existing, target.style);
      skipped.push(...plan.skipped);
      const ops = await resolveConflicts(plan, existing, target.style, (item, there, remaining) => this.ask(panelId, item, there, remaining));
      if (!ops) return { queued: 0, skipped };
      const pathOf = (rel: string[]): string => rel.reduce((dir, name) => joinPath(target.style, dir, name), targetDir);
      const jobs: TransferJob[] = [];
      for (const op of ops) {
        if (op.kind === 'mkdir') await target.mkdir(pathOf(op.rel));
        else jobs.push({ panelId, direction, name: op.rel.join('/'), from: op.item.path, to: pathOf(op.rel), size: op.item.size, replace: op.replace });
      }
      this.queue.add(jobs);
      return { queued: jobs.length, skipped };
    } catch (err) {
      throw new Error(translateFsError(err));
    }
  }

  /** O que já existe no destino, só nas pastas que a transferência toca. */
  private async existingItems(target: SideFs, targetDir: string, items: readonly SourceItem[]): Promise<Map<string, ExistingItem>> {
    const existing = new Map<string, ExistingItem>();
    const read = async (dir: string, rel: string[]): Promise<void> => {
      for (const e of await target.list(dir)) {
        const type = e.type === 'dir' || e.linkToDir ? 'dir' : 'file';
        existing.set(relKey(target.style, [...rel, e.name]), { type, size: e.size, mtime: e.mtime });
      }
    };
    await read(targetDir, []);
    for (const item of items) {
      if (item.type !== 'dir' || existing.get(relKey(target.style, item.rel))?.type !== 'dir') continue;
      await read(item.rel.reduce((dir, name) => joinPath(target.style, dir, name), targetDir), item.rel);
    }
    return existing;
  }

  private ask(panelId: string, item: SourceItem, target: ExistingItem, remaining: number): Promise<ConflictAnswer> {
    const conflictId = randomUUID();
    return new Promise((resolve) => {
      this.conflicts.set(conflictId, { panelId, resolve });
      this.deps.onConflict({ conflictId, panelId, name: item.rel.join('/'), source: { size: item.size, mtime: item.mtime }, target: { size: target.size, mtime: target.mtime }, remaining });
    });
  }

  answerConflict(conflictId: string, answer: ConflictAnswer): void {
    const pending = this.conflicts.get(conflictId);
    this.conflicts.delete(conflictId);
    pending?.resolve(answer);
  }

  private dropConflicts(panelId: string): void {
    for (const [id, c] of [...this.conflicts]) if (c.panelId === panelId) this.answerConflict(id, null);
  }

  transfers(panelId: string): TransferItem[] {
    return this.queue.list(panelId);
  }

  cancel(panelId: string, id: string | null): void {
    this.queue.cancel(panelId, id);
  }

  retry(panelId: string, id: string | null): void {
    this.queue.retry(panelId, id);
  }

  clearFinished(panelId: string): void {
    this.queue.clearFinished(panelId);
  }

  /** Cópia fora da lista do painel (edição remota), com as mesmas garantias da fila. */
  private copyNow(job: TransferJob): Promise<void> {
    return new Promise((resolve, reject) => {
      const queue: TransferQueue = new TransferQueue({
        sides: (panelId, direction) => this.sides(panelId, direction),
        notify: ([item]) => {
          if (item?.status === 'done') resolve();
          else if (item?.status === 'failed' || item?.status === 'cancelled') reject(new Error(item.error ?? 'Cancelado'));
        },
      });
      this.panels.get(job.panelId)?.handle?.onClose(() => queue.failPanel(job.panelId, 'A conexão com o servidor caiu'));
      queue.add([job]);
    });
  }

  // ---------- edição remota ----------

  async edit(panelId: string, path: string): Promise<SaveResult> {
    const panel = this.panels.get(panelId);
    if (!panel) return { ok: false, error: 'Painel fechado' };
    const name = baseName('posix', path);
    if (!isSafeName(this.deps.local.style, name)) return { ok: false, error: 'O nome do arquivo não é permitido nesta máquina' };
    try {
      return await this.edits.open(panelId, this.deps.hostName(panel.target), path, name);
    } catch (err) {
      return { ok: false, error: translateFsError(err) };
    }
  }

  async resolveEdit(editId: string, action: 'push' | 'overwrite' | 'beside'): Promise<{ status: 'sent' | 'conflict' | 'downloaded' } | { status: 'error'; error: string }> {
    try {
      return await this.edits.resolve(editId, action);
    } catch (err) {
      return { status: 'error', error: translateFsError(err) };
    }
  }

  async dispose(): Promise<void> {
    for (const id of [...this.panels.keys()]) await this.close(id);
  }
}
