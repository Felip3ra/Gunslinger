import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { buildDiagnostics, hideHome } from './diagnostics';
import { LogService } from './log-service';

let dir: string;
beforeEach(() => void (dir = mkdtempSync(join(tmpdir(), 'gunslinger-log-'))));
afterEach(() => {
  vi.restoreAllMocks();
  rmSync(dir, { recursive: true, force: true });
});

const at = new Date('2026-01-02T03:04:05.000Z');

describe('LogService', () => {
  it('grava em ordem, com a pilha recuada, e devolve o fim', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const log = new LogService(join(dir, 'logs'), () => at);
    const err = new Error('falhou');
    err.stack = 'Error: falhou\n    at x.ts:1';
    log.error('main', err);
    log.write('info', 'app', 'segundo');
    expect(await log.tail(1)).toBe('2026-01-02T03:04:05.000Z INFO [app] segundo');
    expect(readFileSync(log.path, 'utf8')).toBe(
      '2026-01-02T03:04:05.000Z ERROR [main] Error: falhou\n        at x.ts:1\n2026-01-02T03:04:05.000Z INFO [app] segundo\n',
    );
  });

  it('passa o arquivo cheio para .1', async () => {
    const log = new LogService(dir, () => at, 100);
    log.write('info', 'a', 'x'.repeat(60));
    log.write('info', 'b', 'y'.repeat(60));
    await log.flush();
    expect(readFileSync(`${log.path}.1`, 'utf8')).toContain('[a]');
    expect(readFileSync(log.path, 'utf8')).toMatch(/^\S+ INFO \[b\]/);
  });

  it('pasta que não pode ser criada não lança', async () => {
    const log = new LogService(join(dir, 'x\0y'));
    log.write('error', 'a', 'b');
    await expect(log.tail(5)).resolves.toBe('');
  });
});

describe('diagnóstico', () => {
  it('esconde a pasta do usuário em qualquer grafia', () => {
    expect(hideHome('C:\\Users\\ana\\x C:/Users/ana/y c:\\users\\ANA', 'C:\\Users\\ana')).toBe('~\\x ~/y ~');
  });

  it('junta versões, shells e problemas', () => {
    const text = buildDiagnostics(
      {
        appVersion: '1.2.0',
        packaged: true,
        platform: 'win32',
        osVersion: '10.0',
        versions: { electron: '1', chrome: '2', node: '3' },
        shells: [{ name: 'CMD', available: true }, { name: 'X', available: false }],
        issues: [{ file: 'settings', path: ['appearance'], line: 4, message: 'inválido', severity: 'error' }],
        log: '',
      },
      '',
    );
    expect(text).toContain('Shells: CMD, X (indisponível)');
    expect(text).toContain('- settings:4 appearance: inválido');
  });
});
