import { existsSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import { createServer, type AddressInfo } from 'node:net';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { GitAction } from '@shared/git/actions';
import { TestRepo } from './test-repo';

vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

let r: TestRepo;
beforeEach(async () => {
  r = await TestRepo.create();
});
afterEach(() => r.dispose());
const clone = (url: string, name: string, submodules = false) => r.setup.clone({ url, parent: r.base, name, submodules });

describe('GitSetup', () => {
  it('inicia só onde ainda não há repositório', async () => {
    const dir = join(r.base, 'nova');
    mkdirSync(dir);
    expect(await r.setup.init(dir)).toEqual({ ok: true, path: dir });
    expect(existsSync(join(dir, '.git'))).toBe(true);
    expect(await r.setup.init(dir)).toMatchObject({ ok: false });
    mkdirSync(join(r.dir, 'sub'));
    expect(await r.setup.init(join(r.dir, 'sub'))).toMatchObject({ ok: false });
    expect(await r.setup.init(join(r.base, 'nada'))).toMatchObject({ ok: false });
  });

  it('clona com andamento; aceita pasta vazia', async () => {
    r.commit('um', 'a.txt', '1\n');
    mkdirSync(join(r.base, 'copia dois'));
    // `file://`: um caminho simples seria só copiado, sem andamento.
    expect(await clone(`file:///${r.dir.replace(/\\/g, '/').replace(/^\//, '')}`, 'copia dois')).toEqual({ ok: true, path: join(r.base, 'copia dois') });
    expect(readdirSync(join(r.base, 'copia dois')).sort()).toEqual(['.git', 'a.txt']);
    expect(r.progress.length).toBeGreaterThan(0);
  });

  it('destino ocupado não é tocado; falha e cancelamento não deixam restos', async () => {
    const busy = join(r.base, 'ocupada');
    mkdirSync(busy);
    writeFileSync(join(busy, 'meu.txt'), 'x');
    expect(await clone(r.dir, 'ocupada')).toMatchObject({ ok: false, message: expect.stringContaining('não está vazia') });
    expect(readdirSync(busy)).toEqual(['meu.txt']);
    expect(await clone(join(r.base, 'inexistente'), 'falha')).toMatchObject({ ok: false });
    expect(existsSync(join(r.base, 'falha'))).toBe(false);
    expect(await clone('--upload-pack=x', 'y')).toMatchObject({ ok: false });
    expect(await clone(r.dir, '..')).toMatchObject({ ok: false });

    mkdirSync(join(r.base, 'vazia'));
    // Um servidor que aceita a conexão e nunca responde.
    const server = createServer((socket) => socket.on('error', () => undefined));
    const asked = new Promise((done) => server.once('connection', done));
    await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
    const slow = clone(`http://127.0.0.1:${(server.address() as AddressInfo).port}/x.git`, 'vazia');
    await asked;
    expect(r.setup.busyCount()).toBe(1);
    expect(await clone(r.dir, 'segundo')).toMatchObject({ ok: false, message: expect.stringContaining('em andamento') });
    r.setup.cancel();
    expect(await slow).toMatchObject({ ok: false, cancelled: true });
    expect(readdirSync(join(r.base, 'vazia'))).toEqual([]);
    expect(r.setup.busyCount()).toBe(0);
    server.close();
  });
});

describe('worktrees e submódulos', () => {
  it('cria com branch nova ou existente, lista, avisa o que se perde e remove', async () => {
    r.commit('um', '.gitignore', 'build/\n');
    r.git('branch', 'feat/x');
    const [one, two] = [join(r.base, 'loja um'), join(r.base, 'loja-feat')];
    expect(await r.run({ type: 'addWorktree', path: one, branch: 'nova', start: r.hash() })).toMatchObject({ ok: true });
    expect(await r.run({ type: 'addWorktree', path: two, branch: 'feat/x', start: null })).toMatchObject({ ok: true });
    expect((await r.snap()).worktrees).toMatchObject([
      { path: r.dir, main: true, current: true, branch: 'main' },
      { path: one, main: false, current: false, branch: 'nova', missing: false },
      { path: two, branch: 'feat/x' },
    ]);
    expect(await r.run({ type: 'addWorktree', path: r.dir, branch: 'z', start: r.hash() })).toMatchObject({ failure: 'invalid' });
    expect(await r.run({ type: 'addWorktree', path: 'relativo', branch: 'z', start: r.hash() })).toMatchObject({ failure: 'invalid' });
    expect(await r.run({ type: 'removeWorktree', path: r.dir, state: null })).toMatchObject({ failure: 'invalid' });

    writeFileSync(join(one, 'novo.txt'), 'x');
    mkdirSync(join(one, 'build'));
    writeFileSync(join(one, 'build', 'a.o'), 'x');
    const { worktree, command } = await r.service.preview(r.panelId, { type: 'removeWorktree', path: one, state: null });
    expect(worktree).toMatchObject({ files: ['novo.txt'], ignored: 1, lost: 0 });
    expect(command).toContain('--force');
    expect(await r.run({ type: 'removeWorktree', path: one, state: null })).toMatchObject({ failure: 'stale' });
    writeFileSync(join(one, 'outro.txt'), 'x');
    expect(await r.run({ type: 'removeWorktree', path: one, state: worktree!.state })).toMatchObject({ failure: 'stale' });
    expect(existsSync(join(one, 'novo.txt'))).toBe(true);
    const again = await r.service.preview(r.panelId, { type: 'removeWorktree', path: one, state: null });
    expect(await r.run({ type: 'removeWorktree', path: one, state: again.worktree!.state })).toMatchObject({ ok: true });
    expect(existsSync(one)).toBe(false);

    // Commits sem branch e travamento.
    r.gitIn(two, 'switch', '-q', '--detach');
    r.gitIn(two, 'commit', '-q', '--allow-empty', '-m', 'solto');
    expect((await r.service.preview(r.panelId, { type: 'removeWorktree', path: two, state: null })).worktree).toMatchObject({ state: null, lost: 1 });
    r.git('worktree', 'lock', two);
    expect(await r.run({ type: 'removeWorktree', path: two, state: null })).toMatchObject({ failure: 'invalid' });
  });

  it('submódulos: lista, inicia e volta ao commit registrado', async () => {
    const lib = join(r.base, 'lib');
    r.gitIn(r.base, 'init', '-q', 'lib');
    r.gitIn(lib, 'commit', '-q', '--allow-empty', '-m', 'lib 1');
    r.git('submodule', '--quiet', 'add', lib.replace(/\\/g, '/'), 'libs/minha lib');
    r.git('commit', '-q', '-m', 'com lib');
    expect((await clone(r.dir, 'copia')).ok).toBe(true);
    const copy = await r.service.open(join(r.base, 'copia'));
    if (!copy.ok) throw new Error(copy.problem);
    const list = async () => (await r.service.snapshot(copy.panelId, 'all', 10)).submodules;
    expect(await list()).toMatchObject([{ path: 'libs/minha lib', state: 'new' }]);
    const update: GitAction = { type: 'updateSubmodules', paths: ['libs/minha lib'] };
    expect(await r.service.run(copy.panelId, { type: 'updateSubmodules', paths: ['outra'] })).toMatchObject({ failure: 'stale' });
    expect(await r.service.run(copy.panelId, update)).toMatchObject({ ok: true });
    expect(await list()).toMatchObject([{ state: 'ready' }]);
    r.gitIn(join(r.base, 'copia', 'libs', 'minha lib'), 'commit', '-q', '--allow-empty', '-m', 'local');
    expect(await list()).toMatchObject([{ state: 'moved' }]);
    expect(await r.service.run(copy.panelId, update)).toMatchObject({ ok: true });
    expect(await list()).toMatchObject([{ state: 'ready' }]);
  });
});
