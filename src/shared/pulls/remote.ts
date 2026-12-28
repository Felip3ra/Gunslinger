import type { HostRepo } from './types';

const decode = (part: string): string => {
  try {
    return decodeURIComponent(part);
  } catch {
    return part;
  }
};
const isGithub = (server: string): boolean => server === 'github.com' || server.endsWith('.ghe.com');

/** GitHub ou Azure DevOps pelo endereço do remoto (HTTPS ou SSH); null para os demais. */
export function parseRemote(url: string): HostRepo | null {
  // `git@servidor:caminho` é a forma curta de `ssh://git@servidor/caminho`.
  const short = /^(?:[^@/\s]+@)?([^:/\s]+):(?!\/\/)(.+)$/.exec(url);
  const long = /^(?:https?|ssh|git):\/\/(?:[^@/]*@)?([^:/]+)(?::\d+)?\/(.+)$/i.exec(url);
  const [, rawServer, path] = long ?? short ?? [];
  if (!rawServer || !path) return null;
  const server = rawServer.toLowerCase();
  const parts = path.replace(/\/+$/, '').split('/').filter(Boolean).map(decode);
  if (isGithub(server === 'ssh.github.com' ? 'github.com' : server)) {
    const [owner, name] = [parts[0], parts[1]?.replace(/\.git$/, '')];
    return parts.length === 2 && owner && name ? { host: 'github', server: server === 'ssh.github.com' ? 'github.com' : server, owner, name } : null;
  }
  const azure = (org: string | undefined, rest: string[]): HostRepo | null => {
    if (!org) return null;
    const at = rest.indexOf('_git');
    // `org/_git/loja` é o repositório de mesmo nome do projeto.
    const name = rest[at + 1];
    const project = at > 0 ? rest[at - 1] : name;
    return at >= 0 && name && project ? { host: 'azure', org: `https://dev.azure.com/${encodeURIComponent(org)}`, project, name } : null;
  };
  if (server === 'dev.azure.com') return azure(parts[0], parts.slice(1));
  if (server === 'ssh.dev.azure.com' || server === 'vs-ssh.visualstudio.com') {
    const [version, org, project, name] = parts;
    return version === 'v3' && org && project && name ? { host: 'azure', org: `https://dev.azure.com/${encodeURIComponent(org)}`, project, name } : null;
  }
  if (server.endsWith('.visualstudio.com')) return azure(server.slice(0, -'.visualstudio.com'.length), parts);
  return null;
}

export const repoLabel = (repo: HostRepo): string => (repo.host === 'github' ? `${repo.owner}/${repo.name}` : repo.project === repo.name ? repo.name : `${repo.project}/${repo.name}`);
