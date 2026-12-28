import type { LastVersion, ReleaseCommit, VersionFile } from './types';

const VERSION = /^(\d{1,9})\.(\d{1,9})\.(\d{1,9})(?:-([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?$/;
type Parts = { numbers: [number, number, number]; pre: string[] };

function parts(version: string): Parts | null {
  const m = VERSION.exec(version);
  return m && { numbers: [Number(m[1]), Number(m[2]), Number(m[3])], pre: m[4]?.split('.') ?? [] };
}

/** "v1.4.0" → "1.4.0"; null se a tag não é de versão. */
export function versionOfTag(tag: string): string | null {
  const version = tag.replace(/^v/, '');
  return parts(version) ? version : null;
}

export const isPrerelease = (version: string): boolean => (parts(version)?.pre.length ?? 0) > 0;

export function compareVersions(a: string, b: string): number {
  const [x, y] = [parts(a)!, parts(b)!];
  for (let i = 0; i < 3; i++) if (x.numbers[i] !== y.numbers[i]) return x.numbers[i]! - y.numbers[i]!;
  // Um pré-lançamento vem antes da versão final.
  if (x.pre.length === 0 || y.pre.length === 0) return y.pre.length - x.pre.length;
  for (let i = 0; i < Math.max(x.pre.length, y.pre.length); i++) {
    const [p, q] = [x.pre[i], y.pre[i]];
    if (p === q) continue;
    if (p === undefined || q === undefined) return p === undefined ? -1 : 1;
    const [n, m] = [/^\d+$/.test(p), /^\d+$/.test(q)];
    if (n && m) return Number(p) - Number(q);
    if (n !== m) return n ? -1 : 1;
    return p < q ? -1 : 1;
  }
  return 0;
}

/** A versão de maior número, sem contar pré-lançamentos. */
export function lastVersion(tags: readonly { name: string; hash: string }[]): LastVersion | null {
  let last: LastVersion | null = null;
  for (const { name, hash } of tags) {
    const version = versionOfTag(name);
    if (version && !isPrerelease(version) && (!last || compareVersions(version, last.version) > 0)) last = { tag: name, version, hash };
  }
  return last;
}

/** Segue o costume do repositório: com ou sem o `v`. */
export const tagFor = (version: string, last: Pick<LastVersion, 'tag'> | null): string => (last && !last.tag.startsWith('v') ? version : `v${version}`);

export interface NextVersions {
  patch: string;
  minor: string;
  major: string;
}
export function nextVersions(version: string): NextVersions {
  const [major, minor, patch] = parts(version)!.numbers;
  return { patch: `${major}.${minor}.${patch + 1}`, minor: `${major}.${minor + 1}.0`, major: `${major + 1}.0.0` };
}

const isFeature = (subject: string): boolean => /^feat(?:ure)?\b[^:]*:/i.test(subject);

export function suggestVersion(last: LastVersion | null, commits: readonly ReleaseCommit[], files: readonly VersionFile[]): string {
  if (!last) return files.find((f) => parts(f.version))?.version ?? '0.1.0';
  const next = nextVersions(last.version);
  const all = commits.flatMap((c) => [c, ...(c.children ?? [])]);
  // Antes da 1.0.0, uma mudança incompatível costuma subir só o número do meio.
  if (all.some((c) => c.breaking)) return last.version.startsWith('0.') ? next.minor : next.major;
  return all.some((c) => isFeature(c.subject)) ? next.minor : next.patch;
}

/** null se a versão pode ser usada. */
export function versionProblem(version: string, tags: readonly string[]): string | null {
  if (!version.trim()) return 'Informe a versão.';
  if (!parts(version)) return 'Use três números, como 1.4.0. Um pré-lançamento leva um traço: 1.4.0-beta.1.';
  const used = tags.find((t) => versionOfTag(t) === version);
  return used ? `A versão ${version} já existe: é a tag ${used}.` : null;
}

/** Os arquivos que andam juntos: os da versão mais repetida (na dúvida, a maior). */
export function defaultFiles(files: readonly VersionFile[]): string[] {
  const count = (v: string): number => files.filter((f) => f.version === v).length;
  const order = (v: string, w: string): number => (parts(v) && parts(w) ? compareVersions(w, v) : 0);
  const main = [...files].sort((a, b) => count(b.version) - count(a.version) || order(a.version, b.version))[0];
  return files.filter((f) => f.version === main?.version).map((f) => f.path);
}
