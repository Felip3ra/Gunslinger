import type { TunnelKind, TunnelRule } from './model';

export type TunnelStatus = 'stopped' | 'connecting' | 'active' | 'error';

/** Estado de uma regra; regras sem estado estão paradas. */
export interface TunnelState {
  id: string;
  status: TunnelStatus;
  /** Motivo do erro; com o túnel ativo, a última falha de uma conexão. */
  error: string | null;
  connections: number;
  bytesIn: number;
  bytesOut: number;
  /** 'auto': ligada pela abertura de uma aba do host; desliga com a última aba. */
  origin: 'manual' | 'auto';
}

export const TUNNEL_KIND_LABELS: Record<TunnelKind, string> = { local: 'Local', remote: 'Remoto', dynamic: 'SOCKS dinâmico' };

const LOOPBACK = new Set(['127.0.0.1', '::1', 'localhost']);
export const isLoopback = (address: string): boolean => LOOPBACK.has(address.trim().toLowerCase());

export function formatEndpoint(address: string, port: number): string {
  return address.includes(':') ? `[${address}]:${port}` : `${address}:${port}`;
}

/** Endereços que ocupam a mesma porta: iguais, os nomes da própria máquina, ou um deles em todas as interfaces. */
function sameListen(a: string, b: string): boolean {
  const norm = (x: string): string => (x.trim().toLowerCase() === 'localhost' ? '127.0.0.1' : x.trim().toLowerCase());
  const wildcard = (x: string): boolean => x === '0.0.0.0' || x === '::';
  return norm(a) === norm(b) || wildcard(norm(a)) || wildcard(norm(b));
}

/** Problema da regra diante das outras; null se pode ser salva. */
export function tunnelProblem(rule: TunnelRule, others: readonly TunnelRule[], confirmedExposure: boolean): string | null {
  if (rule.kind !== 'dynamic' && (!rule.targetHost || !rule.targetPort)) return 'Informe o endereço e a porta de destino.';
  const clash = others.some(
    (o) =>
      o.id !== rule.id &&
      o.bindPort === rule.bindPort &&
      // Escutas remotas só disputam a porta com outras do mesmo servidor.
      (rule.kind === 'remote') === (o.kind === 'remote') &&
      (rule.kind !== 'remote' || o.hostId === rule.hostId) &&
      sameListen(o.bindAddress, rule.bindAddress),
  );
  if (clash) return `Já existe uma regra escutando em ${formatEndpoint(rule.bindAddress, rule.bindPort)}`;
  if (!isLoopback(rule.bindAddress) && !confirmedExposure) return 'Escutar fora de 127.0.0.1 precisa de confirmação.';
  return null;
}

/** "127.0.0.1:5432 → db.interno:5432". */
export function describeTunnel(rule: TunnelRule): string {
  const listen = formatEndpoint(rule.bindAddress, rule.bindPort);
  if (rule.kind === 'dynamic') return `SOCKS5 em ${listen}`;
  const target = formatEndpoint(rule.targetHost ?? '', rule.targetPort ?? 0);
  return rule.kind === 'remote' ? `${listen} no servidor → ${target} aqui` : `${listen} → ${target}`;
}

/** true se a mudança exige religar o túnel (nome e início automático não exigem). */
export function tunnelChanged(a: TunnelRule, b: TunnelRule): boolean {
  return (['hostId', 'kind', 'bindAddress', 'bindPort', 'targetHost', 'targetPort'] as const).some((k) => a[k] !== b[k]);
}

export interface TunnelErrorInfo {
  /** Motivo da recusa do canal no protocolo SSH (1: proibido, 2: destino não aceitou). */
  reason?: number | undefined;
  code?: string | undefined;
  message: string;
}

/** Falha ao abrir a escuta local, em português. */
export function translateListenError(err: TunnelErrorInfo, rule: Pick<TunnelRule, 'bindAddress' | 'bindPort'>, owner: { name: string | null; pid: number } | null): string {
  switch (err.code) {
    case 'EADDRINUSE':
      return `A porta ${rule.bindPort} já está em uso${owner ? ` por ${owner.name ?? 'um processo'} (PID ${owner.pid})` : ''}`;
    case 'EACCES':
      return `Sem permissão para escutar na porta ${rule.bindPort}`;
    case 'EADDRNOTAVAIL':
    case 'ENOTFOUND':
      return `O endereço ${rule.bindAddress} não existe nesta máquina`;
  }
  return `Não foi possível escutar em ${formatEndpoint(rule.bindAddress, rule.bindPort)}: ${err.message}`;
}

/** Falha de uma conexão que passou pelo túnel, em português. */
export function translateForwardError(err: TunnelErrorInfo): string {
  if (err.reason === 1 || /administratively prohibited|open failed.*prohibited/i.test(err.message)) return 'O servidor recusou o encaminhamento';
  if (err.reason === 2 || /connect failed|connection refused/i.test(err.message) || err.code === 'ECONNREFUSED') return 'O destino recusou a conexão';
  if (err.code === 'ENOTFOUND' || err.code === 'EAI_AGAIN') return 'O endereço de destino não foi encontrado';
  if (err.code === 'ETIMEDOUT') return 'O destino não respondeu';
  return `Falha na conexão: ${err.message}`;
}

const plural = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`;

export function formatTunnelCount(n: number): string {
  return plural(n, 'túnel', 'túneis');
}

/** Pergunta ao sair do app; null se nada seria interrompido. */
export function quitQuestion(
  busyTabs: number,
  tunnels: { tunnels: number; connections: number },
  sftp: { transfers: number; edits: string[] } = { transfers: 0, edits: [] },
  gitOperations = 0,
  merges: string[] = [],
  files: string[] = [],
): { message: string; detail: string } | null {
  const lost = [
    files.length > 0 ? `Alterações não salvas serão perdidas: ${files.join(', ')}.` : '',
    gitOperations > 0 ? `${plural(gitOperations, 'operação do Git será interrompida', 'operações do Git serão interrompidas')}.` : '',
    merges.length > 0 ? `Conflitos resolvidos e ainda não concluídos serão perdidos: ${merges.join(', ')}.` : '',
    sftp.transfers > 0 ? `${plural(sftp.transfers, 'transferência SFTP será interrompida', 'transferências SFTP serão interrompidas')}.` : '',
    sftp.edits.length > 0 ? `Alterações não enviadas ao servidor serão perdidas: ${sftp.edits.join(', ')}.` : '',
  ].filter(Boolean);
  if (lost.length > 0) {
    const rest = quitQuestion(busyTabs, tunnels);
    if (!rest) return { message: 'Sair mesmo assim?', detail: lost.join(' ') };
    return { message: rest.message, detail: [rest.detail, ...lost].filter(Boolean).join(' ') };
  }
  if (busyTabs === 0 && tunnels.tunnels === 0) return null;
  const connections = tunnels.connections > 0 ? ` (${plural(tunnels.connections, 'conexão', 'conexões')})` : '';
  const active = `${tunnels.tunnels === 1 ? '1 túnel ativo' : `${tunnels.tunnels} túneis ativos`}${connections}`;
  const off = tunnels.tunnels === 1 ? 'será desligado' : 'serão desligados';
  if (busyTabs === 0) return { message: `${active} ${off}. Sair mesmo assim?`, detail: '' };
  return {
    message: busyTabs === 1 ? '1 aba tem um processo em execução.' : `${busyTabs} abas têm processos em execução.`,
    detail: `Os processos serão encerrados.${tunnels.tunnels > 0 ? ` ${active} ${off}.` : ''}`,
  };
}

export function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  const units = ['KB', 'MB', 'GB', 'TB'];
  let value = n / 1024;
  let i = 0;
  while (value >= 1024 && i < units.length - 1) {
    value /= 1024;
    i++;
  }
  return `${value.toLocaleString('pt-BR', { maximumFractionDigits: 1 })} ${units[i]}`;
}
