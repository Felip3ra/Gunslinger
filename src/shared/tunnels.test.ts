import { describe, expect, it } from 'vitest';
import { tunnelRuleSchema, type TunnelRule } from './model';
import { describeTunnel, formatBytes, quitQuestion, translateForwardError, translateListenError, tunnelChanged, tunnelProblem } from './tunnels';

const rule = (over: Partial<TunnelRule> = {}): TunnelRule => ({
  id: 'a',
  hostId: 'h',
  name: 'Postgres homolog',
  kind: 'local',
  bindAddress: '127.0.0.1',
  bindPort: 5432,
  targetHost: 'db.interno',
  targetPort: 5432,
  autoStart: false,
  ...over,
});

describe('regras de túnel', () => {
  it('schema: portas de 1 a 65535 e endereços válidos', () => {
    expect(tunnelRuleSchema.safeParse(rule()).success).toBe(true);
    for (const bad of [{ bindPort: 0 }, { bindPort: 65536 }, { targetPort: 70000 }, { bindAddress: 'a b' }, { name: ' ' }]) expect(tunnelRuleSchema.safeParse(rule(bad)).success).toBe(false);
  });

  it('recusa a mesma escuta local, inclusive de outro host e em todas as interfaces', () => {
    const other = rule({ id: 'b', hostId: 'outro' });
    expect(tunnelProblem(rule(), [other], false)).toBe('Já existe uma regra escutando em 127.0.0.1:5432');
    expect(tunnelProblem(rule({ kind: 'dynamic', bindAddress: 'localhost' }), [other], false)).toContain('Já existe');
    expect(tunnelProblem(rule(), [{ ...other, bindAddress: '0.0.0.0' }], false)).toContain('Já existe');
    expect(tunnelProblem(rule(), [rule()], false)).toBeNull();
    expect(tunnelProblem(rule({ bindPort: 5433 }), [other], false)).toBeNull();
  });

  it('escuta remota só disputa com outra do mesmo servidor', () => {
    const remote = rule({ kind: 'remote' });
    expect(tunnelProblem(remote, [rule({ id: 'b' })], false)).toBeNull();
    expect(tunnelProblem(remote, [rule({ id: 'b', kind: 'remote', hostId: 'outro' })], false)).toBeNull();
    expect(tunnelProblem(remote, [rule({ id: 'b', kind: 'remote' })], false)).toContain('Já existe');
  });

  it('exige destino (menos no dinâmico) e confirmação para expor na rede', () => {
    expect(tunnelProblem(rule({ targetHost: undefined }), [], false)).toContain('destino');
    expect(tunnelProblem(rule({ kind: 'dynamic', targetHost: undefined, targetPort: undefined }), [], false)).toBeNull();
    expect(tunnelProblem(rule({ bindAddress: '0.0.0.0' }), [], false)).toContain('confirmação');
    expect(tunnelProblem(rule({ bindAddress: '0.0.0.0' }), [], true)).toBeNull();
  });

  it('só a troca de rota exige religar', () => {
    expect(tunnelChanged(rule(), rule({ name: 'x', autoStart: true }))).toBe(false);
    expect(tunnelChanged(rule(), rule({ targetPort: 1 }))).toBe(true);
  });

  it('descreve a regra', () => {
    expect(describeTunnel(rule())).toBe('127.0.0.1:5432 → db.interno:5432');
    expect(describeTunnel(rule({ kind: 'dynamic', bindAddress: '::1', bindPort: 1080 }))).toBe('SOCKS5 em [::1]:1080');
  });
});

describe('mensagens', () => {
  it('porta em uso com e sem o dono', () => {
    const err = { code: 'EADDRINUSE', message: '' };
    expect(translateListenError(err, rule(), { name: 'postgres.exe', pid: 4120 })).toBe('A porta 5432 já está em uso por postgres.exe (PID 4120)');
    expect(translateListenError(err, rule(), null)).toBe('A porta 5432 já está em uso');
  });
  it('falhas do encaminhamento', () => {
    expect(translateForwardError({ message: '(SSH) Channel open failure: open failed: administratively prohibited' })).toBe('O servidor recusou o encaminhamento');
    expect(translateForwardError({ message: '(SSH) Channel open failure: Connection refused' })).toBe('O destino recusou a conexão');
    expect(translateForwardError({ code: 'ECONNREFUSED', message: 'x' })).toBe('O destino recusou a conexão');
  });
  it('pergunta ao sair', () => {
    expect(quitQuestion(0, { tunnels: 0, connections: 0 })).toBeNull();
    expect(quitQuestion(0, { tunnels: 1, connections: 2 })?.message).toBe('1 túnel ativo (2 conexões) será desligado. Sair mesmo assim?');
    expect(quitQuestion(0, { tunnels: 2, connections: 0 })?.message).toBe('2 túneis ativos serão desligados. Sair mesmo assim?');
    expect(quitQuestion(1, { tunnels: 1, connections: 1 })).toEqual({ message: '1 aba tem um processo em execução.', detail: 'Os processos serão encerrados. 1 túnel ativo (1 conexão) será desligado.' });
  });
  it('pergunta ao sair com SFTP', () => {
    const none = { tunnels: 0, connections: 0 };
    expect(quitQuestion(0, none, { transfers: 2, edits: [] })).toEqual({ message: 'Sair mesmo assim?', detail: '2 transferências SFTP serão interrompidas.' });
    expect(quitQuestion(1, none, { transfers: 0, edits: ['a.json'] })?.detail).toBe('Os processos serão encerrados. Alterações não enviadas ao servidor serão perdidas: a.json.');
  });
  it('pergunta ao sair com conflitos resolvidos e não concluídos', () => {
    expect(quitQuestion(0, { tunnels: 0, connections: 0 }, undefined, 0, ['a.cs', 'b.cs'])?.detail).toBe('Conflitos resolvidos e ainda não concluídos serão perdidos: a.cs, b.cs.');
    expect(quitQuestion(0, { tunnels: 0, connections: 0 }, undefined, 0, [], ['a.json'])?.detail).toBe('Alterações não salvas serão perdidas: a.json.');
  });
  it('bytes', () => expect([formatBytes(12), formatBytes(1536), formatBytes(5 * 1024 ** 2)]).toEqual(['12 B', '1,5 KB', '5 MB']));
});
