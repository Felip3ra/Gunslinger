import { ArrowLeftRight, CircleArrowUp, Download, FolderKanban, GitBranch, Shield } from 'lucide-react';
import { formatTarget, resolveHost } from '@shared/ssh-hosts';
import { formatTunnelCount } from '@shared/tunnels';
import { activeTab, hostOf, useStore, type Tab } from '../store';
import { openGitForActive, openSftpForActive, restartTab, profileName } from '../tabs';
import { reloadEnvironment } from '../actions';
import { api } from '../api';

/** Quantos túneis estão ativos; o clique abre o painel. */
function TunnelsIndicator(): JSX.Element | null {
  const active = useStore((s) => Object.values(s.tunnelStates).filter((t) => t.status === 'active').length);
  if (active === 0) return null;
  return (
    <button className="status-item link" data-testid="status-tunnels" title="Abrir o painel de túneis" onClick={() => useStore.setState({ overlay: 'tunnels' })}>
      <ArrowLeftRight /> {formatTunnelCount(active)}
    </button>
  );
}

/** Aba SSH: `usuário@endereço` no lugar de projeto, pasta, Git e versões locais. */
function SshStatusBar({ tab }: { tab: Tab }): JSX.Element {
  const host = useStore((s) => hostOf(s, tab));
  const groups = useStore((s) => s.config?.hosts.groups);
  const identities = useStore((s) => s.keychain?.identities);
  const keepalive = useStore((s) => s.config?.settings.ssh.keepaliveSec ?? 30);
  let target = tab.sshLabel ?? 'SSH';
  if (host && groups) {
    const r = resolveHost(host, groups, { keepaliveSec: keepalive });
    const username = r.username ?? identities?.find((i) => i.id === r.identityId)?.username ?? null;
    target = formatTarget(username, r.address, r.port);
  } else if (tab.sshTarget?.kind === 'quick') {
    target = formatTarget(tab.sshTarget.username, tab.sshTarget.address, tab.sshTarget.port);
  }
  const connected = tab.status === 'running' && (tab.kind === 'sftp' || !!tab.sessionId);
  return (
    <div className="statusbar" data-testid="statusbar">
      <span className="status-item" data-testid="status-ssh" title={host?.name}>
        <span className="host-dot" style={{ background: host?.color ?? 'var(--text-muted)' }} aria-hidden /> {target}
      </span>
      <span className="status-item">{connected ? `${tab.kind === 'sftp' ? 'SFTP' : 'SSH'} conectado` : tab.status === 'starting' ? 'Conectando…' : 'Desconectado'}</span>
      <span className="spacer" />
      {tab.kind === 'ssh' && (
        <button className="status-item link" data-testid="open-sftp" title="Arquivos deste servidor, ao lado do terminal" onClick={openSftpForActive}>
          Abrir SFTP
        </button>
      )}
      <TunnelsIndicator />
    </div>
  );
}

/** Painel Git, conflito e arquivo: a pasta e, no Git, a branch, que não dependem de nenhum terminal. */
function GitStatusBar({ tab }: { tab: Tab }): JSX.Element {
  const status = useStore((s) => s.gitPanels[tab.merge?.panel ?? tab.key]?.snapshot?.status);
  return (
    <div className="statusbar" data-testid="statusbar">
      <span className="status-item">{profileName(tab)}</span>
      <span className="status-item status-cwd" title={tab.cwd ?? undefined}>
        {tab.cwd}
      </span>
      {status && (
        <span className="status-item">
          <GitBranch /> {status.branch ?? status.head?.slice(0, 7) ?? 'sem commits'}
        </span>
      )}
      <span className="spacer" />
      <TunnelsIndicator />
    </div>
  );
}

export function StatusBar(): JSX.Element {
  const tab = useStore(activeTab);
  const envGeneration = useStore((s) => s.envGeneration);
  const gitInTab = useStore((s) => s.config?.settings.git.openIn === 'tab');
  const status = useStore((s) => (tab?.sessionId ? s.statuses[tab.sessionId] : undefined));
  const projects = useStore((s) => s.config?.projects.projects);
  const project = tab?.projectId ? projects?.find((p) => p.id === tab.projectId) : undefined;
  const environment = useStore((s) => (tab?.envProfileId ? s.config?.settings.environments.find((e) => e.id === tab.envProfileId) : undefined));
  const outdated = tab && tab.status === 'running' && tab.envGeneration < envGeneration;
  const update = useStore((s) => s.update);
  // fnm por sessão: a versão informada pelo shell vale mais que a do ambiente do app.
  const nodeVersion = tab?.nodeVersion ?? status?.node?.version ?? null;

  if (tab?.kind === 'git' || tab?.kind === 'merge' || tab?.kind === 'file' || tab?.kind === 'home') return <GitStatusBar tab={tab} />;
  if (tab && tab.kind !== 'local') return <SshStatusBar tab={tab} />;

  return (
    <div className="statusbar" data-testid="statusbar">
      {tab && <span className="status-item">{profileName(tab)}</span>}
      {tab?.elevated && (
        <span className="status-item admin" data-testid="status-admin">
          <Shield /> Administrador
        </span>
      )}
      {environment && (
        <span className="status-item" data-testid="status-env" style={{ color: environment.color }}>
          <span className="env-dot" style={{ background: environment.color }} aria-hidden /> {environment.name}
        </span>
      )}
      {project && (
        <span className="status-item" data-testid="status-project">
          <FolderKanban /> {project.name}
        </span>
      )}
      {tab?.cwd && (
        <span className="status-item status-cwd" title={tab.cwd} data-testid="status-cwd">
          {tab.cwd}
        </span>
      )}
      {status?.git && (
        <button className="status-item link" data-testid="status-git" title={gitInTab ? 'Abrir o painel Git em uma aba (Ctrl+clique: ao lado do terminal)' : 'Abrir o painel Git ao lado (Ctrl+clique: em uma aba)'} onClick={(e) => void openGitForActive(e.ctrlKey || e.metaKey ? 'other' : undefined)}>
          <GitBranch /> {status.git.branch ?? status.git.detachedSha}
          {status.git.dirty && <span className="dirty-dot" title="Alterações locais" />}
        </button>
      )}
      <span className="spacer" />
      <TunnelsIndicator />
      {(status?.node || tab?.nodeVersion) && (
        <button
          className="status-item link"
          data-testid="status-node"
          title={tab?.nodeVersion ? 'Versão do Node desta aba (fnm)' : undefined}
          onClick={() => nodeVersion === null && void reloadEnvironment()}
        >
          {nodeVersion ? `Node ${nodeVersion}` : 'Node não encontrado'}
        </button>
      )}
      {status?.dotnet && (
        <button className="status-item link" data-testid="status-dotnet" onClick={() => status.dotnet?.version === null && void reloadEnvironment()}>
          {status.dotnet.version ? `.NET ${status.dotnet.version}` : '.NET não encontrado'}
        </button>
      )}
      {update?.state === 'ready' && (
        <button className="status-item update" data-testid="status-update" title="Fecha o app, instala e abre de novo" onClick={() => void api.invoke('update:install')}>
          <CircleArrowUp /> Versão {update.version} pronta · Reiniciar
        </button>
      )}
      {update?.state === 'downloading' && (
        <span className="status-item" data-testid="status-update-progress">
          <Download /> Baixando {update.version}… {update.percent}%
        </span>
      )}
      {outdated && (
        <button className="status-item warning" data-testid="env-outdated" onClick={() => void restartTab(tab.key)} title="Reiniciar aba com o ambiente atual">
          ambiente desatualizado · Reiniciar aba
        </button>
      )}
    </div>
  );
}
