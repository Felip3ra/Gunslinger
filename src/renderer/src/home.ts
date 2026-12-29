import type { RecentRepo } from '@shared/repos';
import { api } from './api';
import { useStore } from './store';
import { closeTab, openGitTab, openTab } from './tabs';

/** Quantos repositórios consultar ao mesmo tempo: cada um é um processo do Git. */
const AT_ONCE = 3;
let round = 0;

/** Lê a lista e, aos poucos, a branch e as alterações de cada um. */
export async function loadRecentRepos(): Promise<RecentRepo[]> {
  const mine = ++round;
  const repos = await api.invoke('repos:recent').catch(() => []);
  if (mine !== round) return repos;
  useStore.setState({ recentRepos: repos });
  const queue = [...repos];
  const work = async (): Promise<void> => {
    for (let repo = queue.shift(); repo && mine === round; repo = queue.shift()) {
      const { path } = repo;
      const status = await api.invoke('repos:status', { path }).catch(() => ({ state: 'unknown' as const }));
      useStore.setState((s) => ({ repoStatuses: { ...s.repoStatuses, [path]: status } }));
    }
  };
  void Promise.all(Array.from({ length: AT_ONCE }, work));
  return repos;
}

export async function forgetRepo(path: string): Promise<void> {
  round++;
  const recentRepos = await api.invoke('repos:forget', { path });
  useStore.setState({ recentRepos });
}

/** Abre a pasta com terminal e painel Git, onde a configuração manda, no lugar da tela inicial. */
export async function openRepo(path: string, home: string | null = null): Promise<void> {
  const { config } = useStore.getState();
  if (!config) return;
  const same = (p: string): string => p.replace(/[\\/]+$/, '').replace(/\\/g, '/').toLowerCase();
  const project = config.projects.projects.find((p) => same(p.rootPath) === same(path));
  const terminal = await openTab({ cwd: path, projectId: project?.id ?? null });
  if (!terminal) return;
  await openGitTab(path, config.settings.git.openIn === 'tab' ? {} : { splitFrom: { target: terminal, direction: 'row' } });
  if (home) await closeTab(home);
  useStore.getState().activate(terminal);
}
