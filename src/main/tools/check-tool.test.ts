import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { fromProcessEnv } from '../env/env-utils';
import { getPlatformAdapter } from '../platform';
import { checkTool } from './check-tool';

describe.runIf(getPlatformAdapter().name === 'win32')('checkTool (máquina real)', () => {
  const env = fromProcessEnv(process.env);
  const platform = getPlatformAdapter();

  it('encontra o node e informa a versão', async () => {
    const status = await checkTool(platform, env, 'node', process.cwd());
    expect(status.found).toBe(true);
    expect(status.version).toMatch(/^v\d+\./);
  });

  it('ferramenta fora do PATH não é encontrada', async () => {
    const status = await checkTool(platform, { ...env, Path: 'C:\nada', PATH: 'C:\nada' }, 'pnpm', process.cwd());
    expect(status.found).toBe(false);
  });

  it('ferramenta lenta não é dada como ausente', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'gs-lenta-'));
    try {
      for (const name of ['dotnet', 'pnpm']) writeFileSync(join(dir, `${name}.cmd`), '@ping -n 20 127.0.0.1 >nul\r\n');
      const slow = { ...env, Path: `${dir};${process.env['SystemRoot']}\\System32`, PATH: `${dir};${process.env['SystemRoot']}\\System32` };
      for (const tool of ['dotnet', 'dotnet-ef', 'pnpm'] as const) expect(await checkTool(platform, slow, tool, dir, 300)).toMatchObject({ found: true });
    } finally {
      rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
    }
  }, 30_000);

  it('relata o .NET SDK desta máquina (informativo)', async () => {
    const [sdk, ef] = await Promise.all([checkTool(platform, env, 'dotnet', process.cwd()), checkTool(platform, env, 'dotnet-ef', process.cwd())]);
    console.log('dotnet:', JSON.stringify(sdk), 'dotnet-ef:', JSON.stringify(ef));
    expect(typeof sdk.found).toBe('boolean');
  }, 30_000);
});
