import type { GitSource } from '../git/actions';
import type { GitRef } from '../git/types';

const MAIN = /^(main|master|trunk|prod|production|producao)$/i;
/** Da mais comum para a menos comum. */
const INTEGRATION = ['develop', 'development', 'dev', 'desenvolvimento', 'homolog', 'homologacao', 'staging', 'next'];

/** Nome sem o remoto; `known` são os remotos do repositório, que podem ter `/` no nome. */
const shortName = ({ kind, name }: GitSource, known: readonly string[]): string => {
  const remote = kind === 'remote' && known.find((r) => name.startsWith(`${r}/`));
  return remote ? name.slice(remote.length + 1) : name;
};

/** Branches de onde dá para trazer commits: as locais antes das remotas. */
export function sourcesOf(refs: readonly GitRef[], branch: string | null): GitSource[] {
  const of = (kind: GitSource['kind']): GitSource[] => refs.filter((r) => r.kind === kind && !(kind === 'branch' && r.name === branch)).map((r) => ({ kind, name: r.name }));
  return [...of('branch'), ...of('remote')];
}

/** Candidatas à sugestão, só quando a atual é a principal: a local e as remotas do primeiro nome conhecido que existir. */
export function integrationSources(sources: readonly GitSource[], branch: string | null, remotes: readonly string[]): GitSource[] {
  if (!branch || !MAIN.test(branch)) return [];
  for (const name of INTEGRATION) {
    const found = sources.filter((s) => shortName(s, remotes).toLowerCase() === name);
    if (found.length > 0) return found;
  }
  return [];
}

export const sameSource = (a: GitSource | null, b: GitSource | null): boolean => a?.kind === b?.kind && a?.name === b?.name;
