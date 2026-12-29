import { ChevronDown, Columns2, FileText, FolderSync, GitBranch, GitMerge, House, Plus, Radio, Server, Settings, Shield, X } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { EMPTY, useStore } from '../store';
import { panesOf } from '../layout/layout';
import { closeGroup, displayPane, openHome, openTab, profileName } from '../tabs';
import { canElevate, openElevated } from '../elevation';
import { menuAt, type MenuAt } from './ContextMenu';
import { TabMenu } from './TabMenu';
import { ProfileIcon } from './ProfileIcon';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from './ui/dropdown-menu';

function NewTabMenu(): JSX.Element {
  const allProfiles = useStore((s) => s.profiles);
  const profiles = useMemo(() => allProfiles.filter((p) => !p.hidden), [allProfiles]);
  return (
    <DropdownMenu modal={false}>
      <DropdownMenuTrigger className="newtab-button" aria-label="Escolher perfil" title="Escolher perfil" data-testid="new-tab-menu-button">
        <ChevronDown size={14} aria-hidden />
      </DropdownMenuTrigger>
      <DropdownMenuContent data-testid="new-tab-menu">
        {profiles.map((p) => (
          <div key={p.id} className="menu-row">
            <DropdownMenuItem disabled={!p.available} title={p.available ? p.executable : 'Executável não encontrado'} onSelect={() => void openTab({ profileId: p.id })}>
              <ProfileIcon icon={p.icon} color={p.color} data={p.iconData} />
              <span>{p.name}</span>
            </DropdownMenuItem>
            {canElevate(p) && (
              <DropdownMenuItem aria-label={`${p.name} como administrador`} title="Abrir como administrador" onSelect={() => void openElevated(p.id)}>
                <Shield size={14} aria-hidden /> Admin
              </DropdownMenuItem>
            )}
          </div>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** Abas que não são um shell local; o ícone leva a cor do host. */
const KINDS = {
  ssh: { title: 'SSH', icon: <Server /> },
  sftp: { title: 'SFTP', icon: <FolderSync /> },
  git: { title: 'Git', icon: <GitBranch /> },
  merge: { title: 'Conflito', icon: <GitMerge /> },
  file: { title: 'Arquivo', icon: <FileText /> },
  home: { title: 'Tela inicial', icon: <House /> },
};

export function TabBar(): JSX.Element {
  const tabs = useStore((s) => s.tabs);
  const groups = useStore((s) => s.groups);
  const activeKey = useStore((s) => s.activeKey);
  const profiles = useStore((s) => s.profiles);
  const statuses = useStore((s) => s.statuses);
  const environments = useStore((s) => s.config?.settings.environments ?? EMPTY);
  const hostList = useStore((s) => s.config?.hosts.hosts ?? EMPTY);
  const hostsById = useMemo(() => new Map(hostList.map((h) => [h.id, h])), [hostList]);
  const activate = useStore((s) => s.activate);
  const [tabMenu, setTabMenu] = useState<{ groupId: string; at: MenuAt } | null>(null);
  const tabsRef = useRef<HTMLDivElement>(null);
  // Com muitas abas a barra rola: a aba ativa (nova ou escolhida pelo teclado) é trazida para a área visível.
  useEffect(() => {
    tabsRef.current?.querySelector('.tab.active')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [activeKey, groups.length]);
  const settingsShortcut = useStore((s) => s.config?.settings.keybindings['settings.open'] ?? null);

  return (
    <div className="tabbar">
      <button className="newtab-button" aria-label="Repositórios recentes" title="Repositórios recentes" data-testid="open-home" onClick={openHome}>
        <House />
      </button>
      <div
        className="tabs"
        role="tablist"
        ref={tabsRef}
        onWheel={(e) => {
          // A roda do mouse (vertical) percorre as abas quando elas não cabem.
          if (e.deltaY !== 0) e.currentTarget.scrollLeft += e.deltaY;
        }}
      >
      {groups.map((group) => {
        const panes = panesOf(group.root);
        const tab = tabs.find((t) => t.key === displayPane(group));
        if (!tab) return null;
        const selected = !!activeKey && panes.includes(activeKey);
        const profile = tab.kind !== 'local' ? undefined : profiles.find((p) => p.id === tab.profileId);
        const host = tab.sshTarget?.kind === 'host' ? hostsById.get(tab.sshTarget.hostId) : undefined;
        const accent = tab.kind !== 'local' ? (host?.color ?? 'var(--accent)') : (profile?.color ?? 'var(--accent)');
        const env = tab.envProfileId ? environments.find((e) => e.id === tab.envProfileId) : undefined;
        const dirty = tab.sessionId ? statuses[tab.sessionId]?.git?.dirty : false;
        return (
          <div
            key={group.id}
            role="tab"
            aria-selected={selected}
            className={`tab ${selected ? 'active' : ''}`}
            style={{ ['--tab-accent' as string]: accent }}
            data-testid="tab"
            onMouseDown={(e) => {
              if (e.button === 1) {
                e.preventDefault();
                void closeGroup(group.id);
              }
            }}
            onClick={() => activate(tab.key)}
            onContextMenu={(e) => {
              e.preventDefault();
              setTabMenu({ groupId: group.id, at: menuAt(e) });
            }}
            title={tab.merge?.path ?? tab.cwd ?? undefined}
          >
            {profile && <ProfileIcon icon={profile.icon} color={profile.color} data={profile.iconData} />}
            {tab.kind !== 'local' && (
              <span className="tab-kind" style={{ color: accent }} title={KINDS[tab.kind].title} data-testid={`tab-${tab.kind}`}>
                {KINDS[tab.kind].icon}
              </span>
            )}
            {tab.elevated && (
              <span className="tab-shield" title="Administrador" data-testid="tab-shield">
                <Shield />
              </span>
            )}
            {env && <span className="env-dot" style={{ background: env.color }} title={`Ambiente: ${env.name}`} data-testid="tab-env" />}
            {/* SSH: o nome do host (o shell remoto costuma trocar o título por usuário@máquina). */}
            <span className="tab-title">{tab.kind !== 'local' ? profileName(tab) : (tab.shellTitle ?? profileName(tab))}</span>
            {group.broadcast.on && (
              <span className="tab-broadcast" title="Transmitindo a digitação para vários painéis" data-testid="tab-broadcast">
                <Radio />
              </span>
            )}
            {panes.length > 1 && (
              <span className="tab-panes" title={`${panes.length} painéis`} data-testid="tab-panes">
                <Columns2 size={12} />
                {panes.length}
              </span>
            )}
            {dirty && <span className="tab-dirty" title="Alterações não commitadas" />}
            <button
              className="tab-close"
              aria-label="Fechar aba" title="Fechar aba"
              onClick={(e) => {
                e.stopPropagation();
                void closeGroup(group.id);
              }}
            >
              <X />
            </button>
          </div>
        );
      })}
      </div>
      <div className="newtab">
        <button className="newtab-button" aria-label="Nova aba" title="Nova aba" onClick={() => void openTab()}>
          <Plus />
        </button>
        <NewTabMenu />
      </div>
      {tabMenu && <TabMenu {...tabMenu} onClose={() => setTabMenu(null)} />}
      <button
        className="tabbar-settings"
        aria-label="Configurações"
        title={`Configurações${settingsShortcut ? ` (${settingsShortcut})` : ''}`}
        data-testid="open-settings"
        onClick={() => useStore.setState({ overlay: 'settings' })}
      >
        <Settings size={16} />
      </button>
    </div>
  );
}
