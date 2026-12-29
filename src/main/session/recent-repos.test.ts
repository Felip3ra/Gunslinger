import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { RecentRepos } from './recent-repos';

let dir: string;
let saved: string[];
let writes: number;
const repos = (status: unknown = null): RecentRepos =>
  new RecentRepos({ read: () => saved, write: async (paths) => void ((saved = paths), writes++), git: { status: async () => status as never } });
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'gs-recent-'));
  saved = [];
  writes = 0;
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe('RecentRepos', () => {
  it('o último usado vem primeiro, sem repetir nem gravar à toa', () => {
    const r = repos();
    for (const name of ['a', 'b', 'a', 'a']) r.add(join(dir, name));
    expect(r.list().map((x) => x.name)).toEqual(['a', 'b']);
    expect(writes).toBe(3);
    for (let i = 0; i < 30; i++) r.add(join(dir, `r${i}`));
    expect(saved).toHaveLength(20);
  });
  it('remove da lista', async () => {
    saved = [join(dir, 'a'), join(dir, 'b')];
    expect((await repos().remove(join(dir, 'a'))).map((x) => x.name)).toEqual(['b']);
  });
  it('diz a branch, e quando a pasta sumiu; fora da lista não consulta', async () => {
    const [here, gone] = [join(dir, 'a'), join(dir, 'b')];
    mkdirSync(here);
    saved = [here, gone];
    const r = repos({ branch: 'main', detachedSha: null, dirty: true, partial: false });
    expect(await r.status(here)).toEqual({ state: 'ok', branch: 'main', sha: null, dirty: true, partial: false });
    expect(await r.status(gone)).toEqual({ state: 'missing' });
    expect(await r.status(dir)).toEqual({ state: 'missing' });
    expect(await repos().status(here)).toEqual({ state: 'unknown' });
  });
});
