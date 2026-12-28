import { GitBranch, History as HistoryIcon, Info, Keyboard, Layers, Palette, Puzzle, Server, SquareTerminal, Variable, type LucideIcon } from 'lucide-react';
import { useEffect, useState } from 'react';
import { api } from '../api';
import { useStore } from '../store';
import { About } from './settings/About';
import { Appearance } from './settings/Appearance';
import { Environments } from './settings/Environments';
import { GitSettings } from './settings/GitSettings';
import { History } from './settings/History';
import { Plugins } from './settings/Plugins';
import { Profiles } from './settings/Profiles';
import { Shortcuts } from './settings/Shortcuts';
import { SshSettings } from './settings/SshSettings';
import { TerminalSettings } from './settings/TerminalSettings';
import { Modal } from './ui/modal';
import { Tabs, TabsContent, TabsList, TabsTrigger } from './ui/tabs';

export type SettingsSection =
  | 'aparencia'
  | 'terminal'
  | 'git'
  | 'atalhos'
  | 'perfis'
  | 'ambientes'
  | 'ssh'
  | 'plugins'
  | 'historico'
  | 'sobre';

export function SettingsDialog(): JSX.Element | null {
  const open = useStore((s) => s.overlay === 'settings');
  const [section, setSection] = useState<SettingsSection>('aparencia');
  const requested = useStore((s) => s.settingsSection);
  useEffect(() => {
    if (!open || !requested) return;
    setSection(requested);
    useStore.setState({ settingsSection: null });
  }, [open, requested]);
  if (!open) return null;
  const tabs: [SettingsSection, string, LucideIcon][] = [
    ['aparencia', 'Aparência', Palette],
    ['terminal', 'Terminal e editor', SquareTerminal],
    ['git', 'Git', GitBranch],
    ['atalhos', 'Atalhos', Keyboard],
    ['perfis', 'Perfis de shell', Layers],
    ['ambientes', 'Ambientes', Variable],
    ['ssh', 'SSH e hosts conhecidos', Server],
    ['plugins', 'Plugins', Puzzle],
    ['historico', 'Histórico', HistoryIcon],
    ['sobre', 'Sobre e atualizações', Info],
  ];
  return (
    <Modal
      testId="settings"
      size="settings"
      title="Configurações"
      onClose={() => useStore.setState({ overlay: null })}
      closeLabel="Fechar configurações"
      actions={<button onClick={() => void api.invoke('settings:openFile')}>Abrir settings.json</button>}
    >
      <Tabs value={section} onValueChange={(v) => setSection(v as SettingsSection)}>
        <TabsList aria-label="Seções das configurações">
          {tabs.map(([id, label, Icon]) => (
            <TabsTrigger key={id} value={id}>
              <Icon size={15} aria-hidden />
              {label}
            </TabsTrigger>
          ))}
        </TabsList>
        {/* key: cada seção começa no topo. */}
        <TabsContent key={section} value={section}>
          {section === 'aparencia' && <Appearance />}
          {section === 'terminal' && <TerminalSettings />}
          {section === 'git' && <GitSettings />}
          {section === 'atalhos' && <Shortcuts />}
          {section === 'perfis' && <Profiles />}
          {section === 'ambientes' && <Environments />}
          {section === 'ssh' && <SshSettings />}
          {section === 'plugins' && <Plugins />}
          {section === 'historico' && <History />}
          {section === 'sobre' && <About />}
        </TabsContent>
      </Tabs>
    </Modal>
  );
}
