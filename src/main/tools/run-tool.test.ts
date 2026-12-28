import { tmpdir } from 'node:os';
import { describe, expect, it } from 'vitest';
import { fromProcessEnv } from '../env/env-utils';
import { getPlatformAdapter } from '../platform';
import { runToolBytes } from './run-tool';

const platform = getPlatformAdapter();
const run = (script: string, options: { input?: string; signal?: AbortSignal; timeoutMs?: number } = {}) =>
  runToolBytes(platform, 'node', ['-e', script], { cwd: tmpdir(), env: fromProcessEnv(process.env), ...options });

describe('runToolBytes', () => {
  it('entrega a entrada e devolve os bytes como vieram', async () => {
    const r = await run('process.stdin.pipe(process.stdout)', { input: 'olá\0fim' });
    expect(r).toMatchObject({ found: true, exitCode: 0, cancelled: false });
    expect(r.stdout.toString('utf8')).toBe('olá\0fim');
    expect([...(await run('process.stdout.write(Buffer.from([255, 0, 233]))')).stdout]).toEqual([255, 0, 233]);
  });

  it('programa que não lê a entrada não derruba nada', async () => {
    expect(await run('process.exit(3)', { input: 'x'.repeat(1_000_000) })).toMatchObject({ exitCode: 3 });
  });

  it('cancelar encerra o programa e os filhos dele', async () => {
    const abort = new AbortController();
    const pending = run("const c = require('child_process').spawn(process.execPath, ['-e', 'setTimeout(() => {}, 60000)'], { stdio: 'ignore' }); console.log(c.pid); setTimeout(() => {}, 60000)", { signal: abort.signal, timeoutMs: 30_000 });
    setTimeout(() => abort.abort(), 1500);
    const r = await pending;
    expect(r).toMatchObject({ cancelled: true, timedOut: false, exitCode: null });
    const child = Number(r.stdout.toString());
    expect(child).toBeGreaterThan(0);
    await expect.poll(() => { try { return process.kill(child, 0); } catch { return false; } }, { timeout: 5000 }).toBe(false);
  }, 20_000);

  it('cancelado antes de começar não executa', async () => {
    expect(await run('', { signal: AbortSignal.abort() })).toMatchObject({ found: true, cancelled: true });
  });
});
