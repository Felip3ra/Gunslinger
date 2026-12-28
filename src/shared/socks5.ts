/** Lado servidor do SOCKS5 (RFC 1928): sem autenticação e só CONNECT. Puro: recebe e devolve bytes. */

export const SOCKS_REPLY = {
  success: 0x00,
  failure: 0x01,
  notAllowed: 0x02,
  hostUnreachable: 0x04,
  refused: 0x05,
  commandNotSupported: 0x07,
  addressNotSupported: 0x08,
} as const;

export type SocksStep =
  | { kind: 'more' }
  /** Envia os bytes e continua esperando o cliente. */
  | { kind: 'reply'; send: Uint8Array }
  /** Pedido completo: conectar e responder com `socksReply`. `rest`: dados que já vieram depois do pedido. */
  | { kind: 'connect'; host: string; port: number; rest: Uint8Array }
  /** Envia os bytes (se houver) e fecha. */
  | { kind: 'refuse'; send: Uint8Array };

/** Resposta ao pedido (endereço de saída não informado: 0.0.0.0:0). */
export function socksReply(code: number): Uint8Array {
  return Uint8Array.of(5, code, 0, 1, 0, 0, 0, 0, 0, 0);
}

function ipv6(bytes: Uint8Array): string {
  const groups: string[] = [];
  for (let i = 0; i < 16; i += 2) groups.push(((bytes[i]! << 8) | bytes[i + 1]!).toString(16));
  return groups.join(':');
}

export class Socks5Handshake {
  private buffer: Uint8Array = new Uint8Array(0);
  private greeted = false;

  /** Acrescenta os bytes recebidos e devolve o próximo passo; depois de 'reply', chame de novo com bytes vazios. */
  feed(chunk: Uint8Array): SocksStep {
    const joined = new Uint8Array(this.buffer.length + chunk.length);
    joined.set(this.buffer);
    joined.set(chunk, this.buffer.length);
    this.buffer = joined;
    return this.greeted ? this.request() : this.greeting();
  }

  private greeting(): SocksStep {
    const b = this.buffer;
    if (b.length > 0 && b[0] !== 5) return { kind: 'refuse', send: new Uint8Array(0) };
    if (b.length < 2 || b.length < 2 + b[1]!) return { kind: 'more' };
    const end = 2 + b[1]!;
    if (!b.subarray(2, end).includes(0)) return { kind: 'refuse', send: Uint8Array.of(5, 0xff) };
    this.greeted = true;
    this.buffer = b.slice(end);
    return { kind: 'reply', send: Uint8Array.of(5, 0) };
  }

  private request(): SocksStep {
    const b = this.buffer;
    if (b.length > 0 && b[0] !== 5) return { kind: 'refuse', send: socksReply(SOCKS_REPLY.failure) };
    if (b.length < 5) return { kind: 'more' };
    if (b[1] !== 1) return { kind: 'refuse', send: socksReply(SOCKS_REPLY.commandNotSupported) };
    const type = b[3];
    const start = type === 3 ? 5 : 4;
    const length = type === 1 ? 4 : type === 4 ? 16 : type === 3 ? b[4]! : 0;
    if (length === 0) return { kind: 'refuse', send: socksReply(type === 3 ? SOCKS_REPLY.failure : SOCKS_REPLY.addressNotSupported) };
    const end = start + length;
    if (b.length < end + 2) return { kind: 'more' };
    const address = b.subarray(start, end);
    const host = type === 1 ? address.join('.') : type === 4 ? ipv6(address) : String.fromCharCode(...address);
    return { kind: 'connect', host, port: (b[end]! << 8) | b[end + 1]!, rest: b.slice(end + 2) };
  }
}
