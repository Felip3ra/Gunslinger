import { describe, expect, it } from 'vitest';
import { SOCKS_REPLY, Socks5Handshake, socksReply } from './socks5';

const bytes = (...b: number[]): Uint8Array => Uint8Array.from(b);
const ascii = (s: string): number[] => [...s].map((c) => c.charCodeAt(0));
function greeted(): Socks5Handshake {
  const h = new Socks5Handshake();
  expect(h.feed(bytes(5, 1, 0))).toEqual({ kind: 'reply', send: bytes(5, 0) });
  return h;
}

describe('Socks5Handshake', () => {
  it('saudação byte a byte e entre vários métodos', () => {
    const h = new Socks5Handshake();
    expect(h.feed(bytes(5)).kind).toBe('more');
    expect(h.feed(bytes(2)).kind).toBe('more');
    expect(h.feed(bytes(2)).kind).toBe('more');
    expect(h.feed(bytes(0))).toEqual({ kind: 'reply', send: bytes(5, 0) });
  });

  it('recusa SOCKS4 e clientes que exigem autenticação', () => {
    expect(new Socks5Handshake().feed(bytes(4, 1, 0, 80))).toEqual({ kind: 'refuse', send: bytes() });
    expect(new Socks5Handshake().feed(bytes(5, 1, 2))).toEqual({ kind: 'refuse', send: bytes(5, 0xff) });
  });

  it('CONNECT com IPv4, IPv6 e domínio, em pedaços e com dados depois do pedido', () => {
    expect(greeted().feed(bytes(5, 1, 0, 1, 10, 0, 0, 5, 0x15, 0x38))).toEqual({ kind: 'connect', host: '10.0.0.5', port: 5432, rest: bytes() });
    const v6 = [0x20, 1, 0x0d, 0xb8, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1];
    expect(greeted().feed(bytes(5, 1, 0, 4, ...v6, 0, 80))).toMatchObject({ kind: 'connect', host: '2001:db8:0:0:0:0:0:1', port: 80 });
    const h = greeted();
    const name = ascii('intranet.local');
    expect(h.feed(bytes(5, 1, 0, 3, name.length)).kind).toBe('more');
    expect(h.feed(bytes(...name, 0)).kind).toBe('more');
    expect(h.feed(bytes(80, 71, 69))).toEqual({ kind: 'connect', host: 'intranet.local', port: 80, rest: bytes(71, 69) });
  });

  it('pedido junto da saudação é lido no passo seguinte', () => {
    const h = new Socks5Handshake();
    expect(h.feed(bytes(5, 1, 0, 5, 1, 0, 1, 1, 2, 3, 4, 0, 22)).kind).toBe('reply');
    expect(h.feed(bytes())).toMatchObject({ kind: 'connect', host: '1.2.3.4', port: 22 });
  });

  it('BIND, UDP, tipo de endereço desconhecido e domínio vazio recebem a recusa certa', () => {
    expect(greeted().feed(bytes(5, 2, 0, 1, 0, 0, 0, 0, 0, 0))).toEqual({ kind: 'refuse', send: socksReply(SOCKS_REPLY.commandNotSupported) });
    expect(greeted().feed(bytes(5, 3, 0, 1, 0, 0, 0, 0, 0, 0))).toEqual({ kind: 'refuse', send: socksReply(SOCKS_REPLY.commandNotSupported) });
    expect(greeted().feed(bytes(5, 1, 0, 9, 0))).toEqual({ kind: 'refuse', send: socksReply(SOCKS_REPLY.addressNotSupported) });
    expect(greeted().feed(bytes(5, 1, 0, 3, 0, 0, 80))).toEqual({ kind: 'refuse', send: socksReply(SOCKS_REPLY.failure) });
  });
});
