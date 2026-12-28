import { connect as netConnect, createServer, type AddressInfo, type Server as NetServer } from 'node:net';
import { serveSftp, type SftpFixture } from './sftp-test-server';
import { Server, utils, type AuthContext, type Connection, type ServerChannel } from 'ssh2';

/** Servidor SSH de teste (só para testes unitários e e2e). */
export interface TestServerOptions {
  username?: string;
  password?: string;
  /** Chave pública autorizada (linha OpenSSH). */
  authorizedKey?: string;
  /** Pede um código depois da senha (keyboard-interactive). */
  otp?: string;
  /** Usa keyboard-interactive para a senha, como o PAM. */
  passwordViaKeyboard?: boolean;
  hostKey?: string;
  /** Aceita encaminhamento TCP (direct-tcpip), para servir de host de salto, e a escuta remota (`-R`). */
  allowForwarding?: boolean;
  /** Oferece o subsistema SFTP sobre uma pasta local. */
  sftp?: SftpFixture;
  /** Algoritmos oferecidos pelo servidor (para testar recusa de algoritmos fracos). */
  algorithms?: ConstructorParameters<typeof Server>[0]['algorithms'];
}

export interface TestServer {
  port: number;
  hostKey: string;
  /** Métodos de autenticação que o cliente tentou (inclui "none"). */
  authAttempts: string[];
  /** Linhas recebidas pelo shell. */
  received: string[];
  /** Encerra todas as conexões abertas (simula queda). */
  dropAll(): void;
  /** Conexões abertas agora. */
  connections(): number;
  close(): Promise<void>;
}

/** Chave do servidor de teste; o ssh2 às vezes gera uma Ed25519 que ele mesmo não lê (ver generateKey). */
function generateHostKey(): string {
  for (;;) {
    const key = utils.generateKeyPairSync('ed25519').private;
    if (!(utils.parseKey(key) instanceof Error)) return key;
  }
}

export async function startTestServer(options: TestServerOptions = {}): Promise<TestServer> {
  const username = options.username ?? 'deploy';
  const hostKey = options.hostKey ?? generateHostKey();
  const authorized = options.authorizedKey ? utils.parseKey(options.authorizedKey) : null;
  const authAttempts: string[] = [];
  const received: string[] = [];
  const clients = new Set<Connection>();

  const server = new Server({ hostKeys: [hostKey], ...(options.algorithms ? { algorithms: options.algorithms } : {}) }, (client) => {
    clients.add(client);
    client.on('close', () => clients.delete(client));
    client.on('error', () => undefined);
    let passwordOk = false;
    client.on('authentication', (ctx: AuthContext) => {
      authAttempts.push(ctx.method);
      if (ctx.username !== username) return ctx.reject();
      const methods: ('password' | 'publickey' | 'keyboard-interactive')[] = [];
      if (options.password && !options.passwordViaKeyboard) methods.push('password');
      if (authorized) methods.push('publickey');
      if (options.otp || options.passwordViaKeyboard) methods.push('keyboard-interactive');
      switch (ctx.method) {
        case 'password':
          if (!options.passwordViaKeyboard && ctx.password === options.password) {
            if (options.otp) {
              passwordOk = true;
              return ctx.reject(['keyboard-interactive'], true);
            }
            return ctx.accept();
          }
          return ctx.reject(methods);
        case 'publickey': {
          const key = Array.isArray(authorized) ? authorized[0] : authorized;
          if (!key || key instanceof Error || ctx.key.algo !== key.type || !ctx.key.data.equals(key.getPublicSSH())) return ctx.reject(methods);
          if (!ctx.signature) return ctx.accept();
          return key.verify(ctx.blob!, ctx.signature, ctx.hashAlgo) ? ctx.accept() : ctx.reject(methods);
        }
        case 'keyboard-interactive': {
          if (options.passwordViaKeyboard && !passwordOk) {
            return ctx.prompt([{ prompt: 'Password: ', echo: false }], (answers) => {
              if (answers[0] !== options.password) return ctx.reject(methods);
              if (!options.otp) return ctx.accept();
              passwordOk = true;
              ctx.prompt([{ prompt: 'Verification code: ', echo: false }], (codes) => (codes[0] === options.otp ? ctx.accept() : ctx.reject(methods)));
            });
          }
          if (options.otp && passwordOk) {
            return ctx.prompt([{ prompt: 'Verification code: ', echo: false }], (codes) => (codes[0] === options.otp ? ctx.accept() : ctx.reject(methods)));
          }
          return ctx.reject(methods);
        }
        default:
          return ctx.reject(methods);
      }
    });
    client.on('ready', () => {
      client.on('session', (accept) => {
        const session = accept();
        if (options.sftp) {
          const fixture = options.sftp;
          session.on('sftp', (acceptSftp) => serveSftp(acceptSftp(), fixture));
        }
        session.on('pty', (acceptPty) => acceptPty?.());
        session.on('window-change', (acceptChange) => acceptChange?.());
        session.on('shell', (acceptShell) => {
          const stream: ServerChannel = acceptShell();
          stream.write('bem-vindo\r\n$ ');
          let line = '';
          stream.on('data', (chunk: Buffer) => {
            for (const ch of chunk.toString('utf8')) {
              if (ch === '\r') {
                received.push(line);
                if (line === 'exit') {
                  stream.exit(0);
                  stream.end();
                  return;
                }
                stream.write(`\r\nvocê disse: ${line}\r\n$ `);
                line = '';
              } else {
                line += ch;
                stream.write(ch);
              }
            }
          });
        });
      });
      if (options.allowForwarding) {
        client.on('tcpip', (accept, reject, info) => {
          const socket = netConnect(info.destPort, info.destIP);
          socket.on('connect', () => {
            const channel = accept();
            channel.pipe(socket).pipe(channel);
          });
          socket.on('error', () => reject?.());
        });
        const listeners = new Map<number, NetServer>();
        client.on('close', () => listeners.forEach((l) => l.close()));
        client.on('request', (accept, reject, name, info) => {
          if (name === 'tcpip-forward') {
            const listener = createServer({ allowHalfOpen: true }, (socket) => {
              client.forwardOut(info.bindAddr, info.bindPort, socket.remoteAddress ?? '', socket.remotePort ?? 0, (err, channel) => {
                if (err) return socket.destroy();
                socket.on('error', () => channel.close());
                return channel.pipe(socket).pipe(channel);
              });
            });
            listener.on('error', () => reject?.());
            listener.listen(info.bindPort, '127.0.0.1', () => {
              listeners.set(info.bindPort, listener);
              accept?.();
            });
          } else if (name === 'cancel-tcpip-forward') {
            listeners.get(info.bindPort)?.close();
            listeners.delete(info.bindPort);
            accept?.();
          } else reject?.();
        });
      }
    });
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const port = (server.address() as AddressInfo).port;
  return {
    port,
    hostKey,
    authAttempts,
    received,
    connections: () => clients.size,
    dropAll: () => {
      for (const c of clients) c.end();
    },
    close: () =>
      new Promise((resolve) => {
        for (const c of clients) c.end();
        server.close(() => resolve());
      }),
  };
}

/** Blob da chave pública do servidor (base64), como o cliente a vê. */
export function hostKeyBlob(privateKey: string): { keyType: string; key: string } {
  const parsed = utils.parseKey(privateKey);
  const key = Array.isArray(parsed) ? parsed[0] : parsed;
  if (!key || key instanceof Error) throw new Error('chave inválida');
  return { keyType: key.type, key: key.getPublicSSH().toString('base64') };
}
