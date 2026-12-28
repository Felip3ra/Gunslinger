import type { Dirent } from 'node:fs';
import { lstat, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import type { CleanItem, CleanList } from '@shared/git/repos';
import type { GitRunner, RepoLocation } from './git-runner';

const MAX_ITEMS = 5000;
/** Pastas como `node_modules` têm dezenas de milhares de arquivos: a lista não espera por todos. */
const MEASURE_MS = 4000;

/** Arquivos novos (um a um) e ignorados (a pasta inteira, quando é ela que está no `.gitignore`). */
export async function listCleanable(git: GitRunner, location: RepoLocation): Promise<{ path: string; ignored: boolean }[]> {
  const r = await git.text(location.toplevel, ['status', '--porcelain=v2', '-z', '--untracked-files=all', '--ignored=matching'], { timeoutMs: 60_000 });
  if (r.exitCode !== 0) throw new Error(r.stderr.trim() || 'Não foi possível listar os arquivos.');
  return r.stdout.split('\0').flatMap((line): { path: string; ignored: boolean }[] => {
    // Uma pasta entre os novos é outro repositório: nem o `git clean` a remove.
    if (line.startsWith('? ')) return line.endsWith('/') ? [] : [{ path: line.slice(2), ignored: false }];
    return line.startsWith('! ') ? [{ path: line.slice(2), ignored: true }] : [];
  });
}

async function measure(path: string, deadline: number): Promise<Pick<CleanItem, 'bytes' | 'partial' | 'repo'>> {
  const total = { bytes: 0, partial: false, repo: false };
  const folders: string[] = [];
  const add = async (file: string): Promise<void> => {
    const s = await lstat(file).catch(() => null);
    // Um link não é seguido: o que sai é só ele.
    if (s?.isDirectory()) folders.push(file);
    else total.bytes += s?.size ?? 0;
  };
  await add(path);
  while (folders.length > 0) {
    if (Date.now() > deadline) return { ...total, partial: true };
    const folder = folders.pop()!;
    const entries: Dirent[] = await readdir(folder, { withFileTypes: true }).catch(() => []);
    if (entries.some((e) => e.name === '.git')) total.repo = true;
    await Promise.all(entries.map((e) => add(join(folder, e.name))));
  }
  return total;
}

/** O que a limpeza pode remover, com o tamanho de cada item. */
export async function cleanList(git: GitRunner, location: RepoLocation, ignored: boolean): Promise<CleanList> {
  const all = (await listCleanable(git, location)).filter((f) => ignored || !f.ignored);
  const deadline = Date.now() + MEASURE_MS;
  const items: CleanItem[] = [];
  for (let i = 0; i < Math.min(all.length, MAX_ITEMS); i += 32)
    items.push(...(await Promise.all(all.slice(i, Math.min(i + 32, MAX_ITEMS)).map(async (f) => ({ ...f, ...(await measure(join(location.toplevel, f.path), deadline)) })))));
  return { items, truncated: all.length > MAX_ITEMS, permanent: location.remote };
}
