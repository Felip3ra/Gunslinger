import { createHash, randomUUID } from 'node:crypto';
import { watch, type FSWatcher } from 'node:fs';
import { mkdir, readFile, rm, stat } from 'node:fs/promises';
import { join } from 'node:path';
import type { SftpEditChange } from '@shared/sftp';
import type { FileStat } from './side-fs';

const DEBOUNCE_MS = 500;
/** No macOS, a observação leva um instante para começar: o que foi gravado antes disso não avisa. */
const FIRST_CHECK_MS = 2000;

interface Edit {
  id: string;
  panelId: string;
  hostName: string;
  remotePath: string;
  name: string;
  dir: string;
  file: string;
  /** Versão do servidor em que a cópia local se baseia. */
  base: { size: number; mtime: number };
  /** Conteúdo já enviado (ou baixado). */
  sentHash: string;
  /** Conteúdo sobre o qual já se perguntou. */
  askedHash: string;
  watcher: FSWatcher | null;
  timer: NodeJS.Timeout | null;
}

export interface RemoteEditDeps {
  /** Pasta só para os temporários; é apagada ao abrir o app. */
  root: string;
  remoteStat(panelId: string, path: string): Promise<FileStat | null>;
  download(panelId: string, remotePath: string, file: string): Promise<void>;
  upload(panelId: string, file: string, remotePath: string): Promise<void>;
  openEditor(file: string): Promise<{ ok: true } | { ok: false; error: string }>;
  notify(change: SftpEditChange): void;
}

const hashOf = async (file: string): Promise<string> => createHash('sha256').update(await readFile(file)).digest('hex');
const sameVersion = (a: { size: number; mtime: number }, b: FileStat | null): boolean => !!b && a.size === b.size && a.mtime === b.mtime;

/** Arquivos do servidor abertos no editor local: cada gravação vira uma pergunta, nunca um envio direto. */
export class RemoteEditService {
  private readonly edits = new Map<string, Edit>();

  constructor(private readonly deps: RemoteEditDeps) {}

  /** Sobras de uma saída forçada. */
  async cleanup(): Promise<void> {
    await rm(this.deps.root, { recursive: true, force: true }).catch(() => undefined);
  }

  async open(panelId: string, hostName: string, remotePath: string, name: string): Promise<{ ok: true } | { ok: false; error: string }> {
    const already = [...this.edits.values()].find((e) => e.panelId === panelId && e.remotePath === remotePath);
    if (already) return this.deps.openEditor(already.file);
    const remote = await this.deps.remoteStat(panelId, remotePath);
    if (!remote || remote.type !== 'file') return { ok: false, error: 'Arquivo não encontrado' };
    const id = randomUUID();
    const dir = join(this.deps.root, id);
    const file = join(dir, name);
    await mkdir(dir, { recursive: true });
    try {
      await this.deps.download(panelId, remotePath, file);
    } catch (err) {
      await rm(dir, { recursive: true, force: true });
      throw err;
    }
    const hash = await hashOf(file);
    const edit: Edit = { id, panelId, hostName, remotePath, name, dir, file, base: remote, sentHash: hash, askedHash: hash, watcher: null, timer: null };
    this.edits.set(id, edit);
    // A pasta, e não o arquivo: muitos editores gravam num temporário e renomeiam.
    const check = (delay: number): void => {
      if (edit.timer) clearTimeout(edit.timer);
      edit.timer = setTimeout(() => void this.changed(edit).catch(() => undefined), delay);
    };
    edit.watcher = watch(dir, () => check(DEBOUNCE_MS));
    check(FIRST_CHECK_MS);
    edit.watcher.on('error', () => undefined);
    return this.deps.openEditor(file);
  }

  private async changed(edit: Edit): Promise<void> {
    if (!this.edits.has(edit.id)) return;
    const hash = await hashOf(edit.file);
    if (hash === edit.askedHash) return;
    edit.askedHash = hash;
    if (hash === edit.sentHash) return;
    // Desconectado: a pergunta aparece mesmo assim; o envio diz o motivo se falhar.
    const remote = await this.deps.remoteStat(edit.panelId, edit.remotePath).catch(() => undefined);
    this.deps.notify({ editId: edit.id, panelId: edit.panelId, name: edit.name, hostName: edit.hostName, conflict: remote !== undefined && !sameVersion(edit.base, remote) });
  }

  /** 'push' confere de novo se o servidor mudou; 'overwrite' envia mesmo assim; 'beside' baixa a versão do servidor ao lado. */
  async resolve(editId: string, action: 'push' | 'overwrite' | 'beside'): Promise<{ status: 'sent' | 'conflict' | 'downloaded' }> {
    const edit = this.edits.get(editId);
    if (!edit) throw new Error('O arquivo não está mais aberto para edição');
    if (action === 'beside') {
      const dot = edit.name.lastIndexOf('.');
      const name = dot > 0 ? `${edit.name.slice(0, dot)}.servidor${edit.name.slice(dot)}` : `${edit.name}.servidor`;
      const file = join(edit.dir, name);
      await rm(file, { force: true });
      await this.deps.download(edit.panelId, edit.remotePath, file);
      await this.deps.openEditor(file);
      return { status: 'downloaded' };
    }
    if (action === 'push' && !sameVersion(edit.base, await this.deps.remoteStat(edit.panelId, edit.remotePath))) return { status: 'conflict' };
    const hash = await hashOf(edit.file);
    await this.deps.upload(edit.panelId, edit.file, edit.remotePath);
    edit.sentHash = hash;
    const now = await this.deps.remoteStat(edit.panelId, edit.remotePath);
    if (now) edit.base = now;
    return { status: 'sent' };
  }

  /** Nomes com alterações locais que ainda não foram enviadas. */
  async unsent(panelId?: string): Promise<string[]> {
    const names: string[] = [];
    for (const e of this.edits.values()) {
      if (panelId && e.panelId !== panelId) continue;
      if ((await stat(e.file).catch(() => null)) && (await hashOf(e.file).catch(() => e.sentHash)) !== e.sentHash) names.push(e.name);
    }
    return names;
  }

  async closePanel(panelId: string): Promise<void> {
    for (const e of [...this.edits.values()]) {
      if (e.panelId !== panelId) continue;
      this.edits.delete(e.id);
      if (e.timer) clearTimeout(e.timer);
      e.watcher?.close();
      // O editor pode estar com o arquivo aberto: a limpeza ao abrir o app cuida do resto.
      await rm(e.dir, { recursive: true, force: true }).catch(() => undefined);
    }
  }
}
