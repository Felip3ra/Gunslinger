import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getPlatformAdapter, type PlatformAdapter } from '../platform';
import { GitRunner, type RepoLocation } from './git-runner';
import { RepoWatcher } from './repo-watcher';

describe('GitRunner', () => {
  const spy = () => {
    const calls: { file: string; args: string[] }[] = [];
    const platform = {
      name: 'win32',
      resolveExecutable: async (name: string) => name,
      // Interrompe antes de criar o processo: interessam só os argumentos.
      buildSpawn: (file: string, args: string[]) => {
        calls.push({ file, args });
        throw new Error('parado');
      },
    } as unknown as PlatformAdapter;
    return { git: new GitRunner(platform, () => ({})), calls };
  };

  it('Git do sistema; só as leituras evitam o bloqueio do índice', async () => {
    const { git, calls } = spy();
    await git.run('C:\\src', ['status']);
    await git.run('C:\\src', ['add', '.'], { write: true });
    expect(calls).toEqual([
      { file: 'git', args: ['-C', 'C:\\src', '--no-optional-locks', 'status'] },
      { file: 'git', args: ['-C', 'C:\\src', 'add', '.'] },
    ]);
  });

  it('pasta do WSL usa o Git da distribuição, sem passar por um shell', async () => {
    const { git, calls } = spy();
    await git.run('\\\\wsl.localhost\\Ubuntu\\home\\ana\\loja', ['add', '$(x)'], { write: true });
    expect(calls).toEqual([{ file: 'wsl.exe', args: ['-d', 'Ubuntu', '--exec', 'env', 'GIT_TERMINAL_PROMPT=0', 'GIT_EDITOR=:', 'git', '-C', '/home/ana/loja', 'add', '$(x)'] }]);
  });
});

describe('RepoWatcher', () => {
  let dir: string;
  let location: RepoLocation;
  let watcher: RepoWatcher;
  const git = (...args: string[]): void => void execFileSync('git', args, { cwd: dir, stdio: 'ignore' });
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'gs-watch-'));
    git('init', '-q');
    const gitDir = join(dir, '.git');
    location = { key: gitDir, toplevel: dir, gitDir, commonDir: gitDir, remote: false };
    watcher = new RepoWatcher(getPlatformAdapter().watchesTrees);
  });
  afterEach(() => {
    watcher.dispose();
    rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  });

  it('avisa todos os interessados, e só quem continua inscrito', async () => {
    const a = vi.fn();
    const b = vi.fn();
    const stopA = watcher.subscribe(location, a);
    watcher.subscribe(location, b);
    git('symbolic-ref', 'HEAD', 'refs/heads/outra');
    await vi.waitFor(() => expect(a).toHaveBeenCalled(), 5000);
    expect(b).toHaveBeenCalled();
    stopA();
    // Avisos da primeira mudança que ainda estivessem a caminho.
    await new Promise((r) => setTimeout(r, 600));
    a.mockClear();
    b.mockClear();
    git('symbolic-ref', 'HEAD', 'refs/heads/mais-uma');
    await vi.waitFor(() => expect(b).toHaveBeenCalled(), 5000);
    expect(a).not.toHaveBeenCalled();
  });

  it.runIf(getPlatformAdapter().watchesTrees)('arquivo salvo avisa; pasta de dependências, não', async () => {
    mkdirSync(join(dir, 'node_modules'));
    const seen = vi.fn();
    watcher.subscribe(location, seen);
    // Avisos atrasados do `git init`.
    await new Promise((r) => setTimeout(r, 800));
    seen.mockClear();
    writeFileSync(join(dir, 'node_modules', 'x.js'), '1');
    await new Promise((r) => setTimeout(r, 800));
    expect(seen).not.toHaveBeenCalled();
    writeFileSync(join(dir, 'a.txt'), '1');
    await vi.waitFor(() => expect(seen).toHaveBeenCalled(), 5000);
  });
});
