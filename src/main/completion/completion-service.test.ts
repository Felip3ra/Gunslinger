import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getPlatformAdapter } from '../platform';
import { CompletionService } from './completion-service';

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'gunslinger-complete-'));
  for (const d of ['src/main', 'scripts', '.git']) mkdirSync(join(dir, d), { recursive: true });
  writeFileSync(join(dir, 'setup.txt'), '');
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const service = (listBranches = vi.fn(async (): Promise<string[] | null> => ['main']), timeoutMs?: number) =>
  new CompletionService({ platform: getPlatformAdapter(), listBranches, ...(timeoutMs ? { timeoutMs } : {}) });

describe('complete:paths', () => {
  it('filtra pelo nome, entra em subpastas e esconde ocultos sem ponto', async () => {
    expect(await service().paths(dir, 's')).toEqual([{ name: 'scripts', dir: true }, { name: 'setup.txt', dir: false }, { name: 'src', dir: true }]);
    expect(await service().paths(dir, 'src/')).toEqual([{ name: 'main', dir: true }]);
    expect((await service().paths(dir, '')).map((e) => e.name)).not.toContain('.git');
    expect(await service().paths(dir, '.')).toEqual([{ name: '.git', dir: true }]);
  });
  it('pasta inexistente, arquivo como pasta e caminho de rede devolvem vazio', async () => {
    expect(await service().paths(join(dir, 'nada'), '')).toEqual([]);
    expect(await service().paths(join(dir, 'setup.txt'), '')).toEqual([]);
    expect(await service().paths(dir, '\\\\servidor\\x')).toEqual([]);
  });
  it('limita a 200 entradas', async () => {
    for (let i = 0; i < 230; i++) writeFileSync(join(dir, 'scripts', `f${i}`), '');
    expect(await service().paths(dir, 'scripts/')).toHaveLength(200);
  });
});

describe('complete:gitBranches', () => {
  it('guarda até o repositório mudar; falha não fica guardada', async () => {
    const list = vi.fn(async (): Promise<string[] | null> => ['main']);
    const s = service(list);
    await Promise.all([s.gitBranches(dir), s.gitBranches(dir)]);
    expect(list).toHaveBeenCalledTimes(1);
    s.invalidate();
    list.mockResolvedValueOnce(null);
    expect(await s.gitBranches(dir)).toEqual([]);
    expect(await s.gitBranches(dir)).toEqual(['main']);
    expect(list).toHaveBeenCalledTimes(3);
  });
});
