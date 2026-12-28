import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { EnvironmentProfile } from '@shared/env-profiles';
import type { SecretPort } from '../ports';
import { SecretStore } from '../ssh/secret-store';
import { ENVIRONMENT_SECRETS_FILE, EnvironmentSecrets } from './environment-secrets';

const port: SecretPort = {
  isAvailable: () => true,
  encrypt: (p) => Buffer.from(`cifrado:${p}`).toString('base64'),
  decrypt: (c) => Buffer.from(c, 'base64').toString().replace(/^cifrado:/, ''),
};
const env = (over: Partial<EnvironmentProfile> = {}): EnvironmentProfile => ({ id: 'prod', name: 'Produção', color: '#ff0000', confirm: true, variables: {}, secrets: [], ...over });

let dir: string;
let list: EnvironmentProfile[];
let service: EnvironmentSecrets;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'gunslinger-envsec-'));
  list = [];
  const config = { environments: () => list, save: async (next: EnvironmentProfile[]) => ((list = next), { ok: true as const }) };
  service = new EnvironmentSecrets(config, new SecretStore(dir, port, ENVIRONMENT_SECRETS_FILE));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe('EnvironmentSecrets', () => {
  it('cifra o valor, tira a variável do texto puro e a entrega só ao shell', async () => {
    const saved = await service.save(env({ variables: { DB: 'antigo', NIVEL: 'warn' }, secrets: ['DB'] }), { DB: { action: 'set', value: 'Password=x' } });
    expect(saved).toEqual({ ok: true });
    expect(list[0]!.variables).toEqual({ NIVEL: 'warn' });
    expect(readFileSync(join(dir, ENVIRONMENT_SECRETS_FILE), 'utf8')).not.toContain('Password=x');
    expect(service.states('prod')).toEqual({ DB: 'saved' });
    expect(service.variables('prod')).toEqual({ NIVEL: 'warn', DB: 'Password=x' });
  });

  it('sem valor novo mantém o salvo; variável secreta nova sem valor é recusada', async () => {
    await service.save(env({ secrets: ['DB'] }), { DB: { action: 'set', value: '1' } });
    expect((await service.save(env({ name: 'Prod', secrets: ['DB'] }), {})).ok).toBe(true);
    expect(service.variables('prod')).toEqual({ DB: '1' });
    expect(await service.save(env({ secrets: ['DB', 'API'] }), {})).toMatchObject({ ok: false, error: expect.stringContaining('API') });
  });

  it('remover da lista ou excluir o ambiente apaga o segredo; faltando, abrir a aba falha', async () => {
    await service.save(env({ secrets: ['A', 'B'] }), { A: { action: 'set', value: '1' }, B: { action: 'set', value: '2' } });
    await service.save(env({ secrets: ['A'] }), {});
    list = [env({ secrets: ['A', 'B'] })];
    expect(() => service.variables('prod')).toThrow(/variável secreta B/);
    await service.delete('prod');
    expect(list).toEqual([]);
    expect(readFileSync(join(dir, ENVIRONMENT_SECRETS_FILE), 'utf8')).not.toContain('prod/A');
  });
});
