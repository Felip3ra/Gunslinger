import { connect, createServer, type Server, type Socket } from 'node:net';
import type { ClientChannel, TcpConnectionDetails } from 'ssh2';
import type { HostsFile, SaveResult, TunnelRule } from '@shared/model';
import { Socks5Handshake, SOCKS_REPLY, socksReply } from '@shared/socks5';
import type { SshTarget } from '@shared/ssh';
import { translateForwardError, translateListenError, tunnelChanged, tunnelProblem, type TunnelErrorInfo, type TunnelState } from '@shared/tunnels';
import { SshConnectError, type SshHandle } from '../ssh/connection-pool';

const NOTIFY_INTERVAL_MS = 1000;
/** Cliente do proxy que conecta e não faz o pedido. */
const SOCKS_TIMEOUT_MS = 15_000;

export interface TunnelDeps {
  acquire(target: SshTarget): Promise<SshHandle>;
  hostsFile(): HostsFile;
  mutateHosts(fn: (file: HostsFile) => HostsFile): Promise<SaveResult>;
  /** Processo que escuta na porta local. */
  portOwner(port: number): Promise<{ name: string | null; pid: number } | null>;
  notify(states: TunnelState[]): void;
}

interface Running {
  rule: TunnelRule;
  state: TunnelState;
  handle: SshHandle | null;
  sockets: Set<Socket | ClientChannel>;
  /** Desfaz a escuta e as assinaturas, na ordem inversa. */
  cleanup: (() => void)[];
  /** A regra foi desligada enquanto conectava. */
  cancelled: boolean;
}

const errorInfo = (err: unknown): TunnelErrorInfo => (err instanceof Error ? { message: err.message, code: (err as NodeJS.ErrnoException).code, reason: (err as { reason?: number }).reason } : { message: String(err) });

/** Túneis SSH: vivem no main, independentes das abas. Cada regra ativa é um uso da conexão do host. */
export class TunnelService {
  private readonly running = new Map<string, Running>();
  /** Abas conectadas: sessão → host. */
  private readonly sessions = new Map<string, string>();
  private timer: NodeJS.Timeout | null = null;
  private disposed = false;

  constructor(private readonly deps: TunnelDeps) {}

  list(): TunnelState[] {
    return [...this.running.values()].map((r) => ({ ...r.state }));
  }

  activeSummary(): { tunnels: number; connections: number } {
    const active = [...this.running.values()].filter((r) => r.state.status === 'active');
    return { tunnels: active.length, connections: active.reduce((n, r) => n + r.state.connections, 0) };
  }

  async save(rule: TunnelRule, confirmedExposure: boolean): Promise<SaveResult> {
    const file = this.deps.hostsFile();
    if (!file.hosts.some((h) => h.id === rule.hostId)) return { ok: false, error: 'Host não encontrado.' };
    const problem = tunnelProblem(rule, file.tunnels, confirmedExposure);
    if (problem) return { ok: false, error: problem };
    const live = this.running.get(rule.id);
    const restart = live && (live.state.status === 'active' || live.state.status === 'connecting') ? live.state.origin : null;
    const saved = await this.deps.mutateHosts((f) => ({
      ...f,
      tunnels: f.tunnels.some((t) => t.id === rule.id) ? f.tunnels.map((t) => (t.id === rule.id ? rule : t)) : [...f.tunnels, rule],
    }));
    // O sync já desligou a regra se a rota mudou: volta com a rota nova.
    this.sync();
    if (saved.ok && restart && !this.running.has(rule.id)) void this.start(rule.id, restart);
    return saved;
  }

  async delete(id: string): Promise<SaveResult> {
    const saved = await this.deps.mutateHosts((f) => ({ ...f, tunnels: f.tunnels.filter((t) => t.id !== id) }));
    this.sync();
    return saved;
  }

  /** hosts.json mudou (edição, exclusão de host, restauração): desliga o que não existe mais ou mudou de rota. */
  sync(): void {
    const rules = new Map(this.deps.hostsFile().tunnels.map((t) => [t.id, t]));
    for (const [id, r] of [...this.running]) {
      const rule = rules.get(id);
      if (!rule || tunnelChanged(rule, r.rule)) this.stop(id);
      else r.rule = rule;
    }
  }

  async start(id: string, origin: 'manual' | 'auto' = 'manual'): Promise<void> {
    const rule = this.deps.hostsFile().tunnels.find((t) => t.id === id);
    if (!rule || this.disposed) return;
    const current = this.running.get(id);
    if (current && current.state.status !== 'error') {
      // Ligar à mão uma regra automática: ela passa a ficar ligada sem a aba.
      if (origin === 'manual') current.state.origin = 'manual';
      return;
    }
    const r: Running = {
      rule,
      state: { id, status: 'connecting', error: null, connections: 0, bytesIn: 0, bytesOut: 0, origin },
      handle: null,
      sockets: new Set(),
      cleanup: [],
      cancelled: false,
    };
    this.running.set(id, r);
    this.emit();
    let handle: SshHandle;
    try {
      handle = await this.deps.acquire({ kind: 'host', hostId: rule.hostId });
    } catch (err) {
      if (r.cancelled) return;
      // Desistiu da senha ou da chave do servidor: não é um erro do túnel.
      if (err instanceof SshConnectError && err.cancelled) this.stop(id);
      else this.fail(r, errorInfo(err).message);
      return;
    }
    if (r.cancelled) return handle.release();
    r.handle = handle;
    // Várias regras e abas assinam eventos da mesma conexão.
    handle.client.setMaxListeners(0);
    r.cleanup.push(handle.onClose((reason) => this.fail(r, reason ? `A conexão com o host caiu: ${reason}` : 'A conexão com o host caiu')));
    try {
      if (rule.kind === 'remote') await this.listenRemote(r, handle);
      else await this.listenLocal(r, handle);
    } catch (err) {
      if (!r.cancelled) this.fail(r, await this.listenErrorText(rule, err));
      return;
    }
    if (r.cancelled || r.state.status !== 'connecting') return;
    r.state.status = 'active';
    this.emit();
  }

  stop(id: string): void {
    const r = this.running.get(id);
    if (!r) return;
    r.cancelled = true;
    this.release(r);
    this.running.delete(id);
    this.emit();
  }

  stopAll(): void {
    this.disposed = true;
    for (const id of [...this.running.keys()]) this.stop(id);
    if (this.timer) clearTimeout(this.timer);
  }

  /** Uma aba do host conectou: liga as regras automáticas. */
  sessionConnected(sessionId: string, hostId: string): void {
    this.sessions.set(sessionId, hostId);
    for (const t of this.deps.hostsFile().tunnels) if (t.hostId === hostId && t.autoStart) void this.start(t.id, 'auto');
  }

  /** A aba terminou; a última do host leva junto as regras que ela ligou. */
  sessionEnded(sessionId: string): void {
    const hostId = this.sessions.get(sessionId);
    if (!this.sessions.delete(sessionId) || !hostId || [...this.sessions.values()].includes(hostId)) return;
    // Depois dos avisos de queda da conexão: nesse caso as regras ficam com o erro, à espera de "Religar".
    setImmediate(() => {
      if ([...this.sessions.values()].includes(hostId)) return;
      for (const [id, r] of [...this.running]) {
        if (r.rule.hostId === hostId && r.state.origin === 'auto' && r.state.status !== 'error') this.stop(id);
      }
    });
  }

  // ---------- escutas ----------

  private listenLocal(r: Running, handle: SshHandle): Promise<void> {
    const server: Server = createServer({ allowHalfOpen: true }, (socket) => {
      if (r.rule.kind === 'dynamic') this.socks(r, handle, socket);
      else this.forward(r, handle, socket, r.rule.targetHost!, r.rule.targetPort!);
    });
    r.cleanup.push(() => server.close());
    return new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen({ host: r.rule.bindAddress, port: r.rule.bindPort, exclusive: true }, () => {
        server.off('error', reject);
        server.on('error', (err) => this.fail(r, errorInfo(err).message));
        resolve();
      });
    });
  }

  private listenRemote(r: Running, handle: SshHandle): Promise<void> {
    const { bindAddress, bindPort } = r.rule;
    const { client } = handle;
    const onConnection = (details: TcpConnectionDetails, accept: () => ClientChannel, reject: () => void): void => {
      if (details.destPort !== bindPort) return;
      const socket = connect({ host: r.rule.targetHost!, port: r.rule.targetPort!, allowHalfOpen: true });
      this.track(r, socket);
      const failed = (err: Error): void => {
        this.warn(r, err);
        reject();
      };
      socket.once('error', failed);
      socket.once('connect', () => {
        socket.off('error', failed);
        this.pipe(r, accept(), socket, 'remote');
      });
    };
    client.on('tcp connection', onConnection);
    r.cleanup.push(() => client.off('tcp connection', onConnection));
    return new Promise((resolve, reject) => {
      client.forwardIn(bindAddress, bindPort, (err) => {
        if (err) return reject(new Error('O servidor recusou o encaminhamento'));
        const undo = (): void => {
          try {
            client.unforwardIn(bindAddress, bindPort, () => undefined);
          } catch {
            // conexão já encerrada
          }
        };
        if (r.cancelled) undo();
        else r.cleanup.push(undo);
        resolve();
      });
    });
  }

  private socks(r: Running, handle: SshHandle, socket: Socket): void {
    const handshake = new Socks5Handshake();
    socket.setTimeout(SOCKS_TIMEOUT_MS, () => socket.destroy());
    socket.on('error', () => socket.destroy());
    const onData = (chunk: Buffer): void => {
      let step = handshake.feed(chunk);
      if (step.kind === 'reply') {
        socket.write(step.send);
        step = handshake.feed(new Uint8Array(0));
      }
      if (step.kind === 'more' || step.kind === 'reply') return;
      socket.off('data', onData);
      if (step.kind === 'refuse') {
        socket.end(step.send, () => socket.destroy());
        return;
      }
      socket.pause();
      socket.setTimeout(0);
      if (step.rest.length > 0) socket.unshift(step.rest);
      this.forward(r, handle, socket, step.host, step.port, true);
    };
    socket.on('data', onData);
  }

  /** Abre o canal até o destino visto pelo servidor e liga as duas pontas. */
  private forward(r: Running, handle: SshHandle, socket: Socket, host: string, port: number, socks = false): void {
    this.track(r, socket);
    const failed = (err: unknown): void => {
      const text = this.warn(r, err);
      if (!socks) return void socket.destroy();
      const code = text.includes('servidor recusou') ? SOCKS_REPLY.notAllowed : text.includes('destino recusou') ? SOCKS_REPLY.refused : SOCKS_REPLY.failure;
      socket.end(socksReply(code), () => socket.destroy());
    };
    try {
      handle.client.forwardOut(socket.remoteAddress ?? '127.0.0.1', socket.remotePort ?? 0, host, port, (err, channel) => {
        if (err) return failed(err);
        if (socket.destroyed) return void channel.close();
        if (socks) socket.write(socksReply(SOCKS_REPLY.success));
        this.pipe(r, channel, socket, 'local');
      });
    } catch (err) {
      failed(err);
    }
  }

  private pipe(r: Running, channel: ClientChannel, socket: Socket, side: 'local' | 'remote'): void {
    // Entrada: o que chega a esta máquina pelo SSH.
    const count = (key: 'bytesIn' | 'bytesOut') => (chunk: Buffer): void => {
      r.state[key] += chunk.length;
      this.emitSoon();
    };
    r.sockets.add(channel);
    channel.on('data', count('bytesIn'));
    socket.on('data', count('bytesOut'));
    channel.on('error', () => socket.destroy());
    socket.on('error', (err) => {
      if (side === 'remote') this.warn(r, err);
      channel.close();
    });
    channel.on('close', () => {
      r.sockets.delete(channel);
      socket.destroySoon();
    });
    socket.on('close', () => channel.close());
    channel.pipe(socket);
    socket.pipe(channel);
  }

  /** Conta a conexão até o socket fechar. */
  private track(r: Running, socket: Socket): void {
    r.sockets.add(socket);
    r.state.connections++;
    this.emitSoon();
    socket.on('error', () => undefined);
    socket.once('close', () => {
      r.sockets.delete(socket);
      r.state.connections--;
      this.emitSoon();
    });
  }

  // ---------- estado ----------

  private async listenErrorText(rule: TunnelRule, err: unknown): Promise<string> {
    if (rule.kind === 'remote') return errorInfo(err).message;
    const info = errorInfo(err);
    const owner = info.code === 'EADDRINUSE' ? await this.deps.portOwner(rule.bindPort).catch(() => null) : null;
    return translateListenError(info, rule, owner);
  }

  /** Uma conexão falhou; o túnel continua ligado. */
  private warn(r: Running, err: unknown): string {
    const text = translateForwardError(errorInfo(err));
    r.state.error = text;
    this.emitSoon();
    return text;
  }

  private fail(r: Running, message: string): void {
    if (r.cancelled || r.state.status === 'error') return;
    r.state.status = 'error';
    r.state.error = message;
    this.release(r);
    this.emit();
  }

  private release(r: Running): void {
    for (const undo of r.cleanup.splice(0).reverse()) undo();
    for (const s of [...r.sockets]) {
      if ('destroySoon' in s) s.destroy();
      else s.close();
    }
    r.sockets.clear();
    r.handle?.release();
    r.handle = null;
  }

  private emit(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    this.deps.notify(this.list());
  }

  private emitSoon(): void {
    if (this.disposed) return;
    this.timer ??= setTimeout(() => this.emit(), NOTIFY_INTERVAL_MS);
  }
}
