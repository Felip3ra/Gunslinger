import { useStore } from './store';
import { CommandForm } from './components/CommandForm';
import { CommandHistoryPalette } from './components/CommandHistoryPalette';
import { Palette } from './components/Palette';
import { ProjectSection } from './components/ProjectSection';
import { ProjectsDialog } from './components/ProjectsDialog';
import { DialogHost } from './components/DialogHost';
import { ReleaseDialog } from './components/release/ReleaseDialog';
import { CleanDialog } from './components/git/CleanDialog';
import { CloneDialog } from './components/git/CloneDialog';
import { GitChoiceDialog } from './components/git/GitChoiceDialog';
import { RewriteDialog } from './components/git/RewriteDialog';
import { ConfigBanner, Notices } from './components/Notices';
import { SearchBar } from './components/SearchBar';
import { SettingsDialog } from './components/SettingsDialog';
import { Sidebar } from './components/Sidebar';
import { StatusBar } from './components/StatusBar';
import { ErrorBoundary } from './components/ErrorBoundary';
import { TabBar } from './components/TabBar';
import { TerminalArea } from './components/TerminalArea';
import { TestsPanel } from './components/TestsPanel';
import { DockerPortsPanel } from './components/DockerPortsPanel';
import { TransferDialogs } from './components/TransferDialogs';
import { RunInDialog } from './components/RunInDialog';
import { VariablesDialog } from './components/VariablesDialog';
import { WorkspacesDialog } from './components/WorkspacesDialog';
import { HostDialog, HostGroupDialog } from './components/HostDialog';
import { SftpConflictDialog } from './components/SftpConflictDialog';
import { SftpPermissionsDialog } from './components/SftpPermissionsDialog';
import { TunnelDialog } from './components/TunnelDialog';
import { TunnelsPanel } from './components/TunnelsPanel';
import { KeychainDialog } from './components/KeychainDialog';
import { SshPromptDialog } from './components/SshPromptDialog';

export function App(): JSX.Element {
  const sidebarVisible = useStore((s) => s.ui?.sidebar.visible);
  return (
    <div className="app" data-testid="app-root">
      <ErrorBoundary area="Abas">
        <TabBar />
      </ErrorBoundary>
      <ConfigBanner />
      <div className="main">
        {sidebarVisible && (
          <ErrorBoundary area="Painel lateral">
            <Sidebar projectSection={<ProjectSection />} />
          </ErrorBoundary>
        )}
        <div className="terminal-column">
          <ErrorBoundary area="Terminais">
            <SearchBar />
            <TerminalArea />
          </ErrorBoundary>
        </div>
      </div>
      <ErrorBoundary area="Barra de status">
        <StatusBar />
      </ErrorBoundary>
      <Notices />
      <ErrorBoundary area="Janelas" overlay>
        <CommandForm />
        <ProjectsDialog />
        <Palette />
        <CommandHistoryPalette />
        <SettingsDialog />
        <TransferDialogs />
        <WorkspacesDialog />
        <TestsPanel />
        <DockerPortsPanel />
        <VariablesDialog />
        <RunInDialog />
        <HostDialog />
        <HostGroupDialog />
        <TunnelsPanel />
        <TunnelDialog />
        <KeychainDialog />
        <SftpConflictDialog />
        <SftpPermissionsDialog />
        <GitChoiceDialog />
        <RewriteDialog />
        <CleanDialog />
        <CloneDialog />
        <ReleaseDialog />
        <DialogHost />
        <SshPromptDialog />
      </ErrorBoundary>
    </div>
  );
}
