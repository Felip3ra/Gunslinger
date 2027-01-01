import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import { homedir, release } from 'node:os';
import { join } from 'node:path';
import { app, ipcMain, type BrowserWindow } from 'electron';
import { spawn as ptySpawn } from 'node-pty';
import type { EventMap } from '@shared/ipc-contract';
import { electronClipboard, electronDesktop, electronDialogs, electronNotifier, electronSecrets, electronWindow, onSystemSettingChange } from './adapters/electron';
import { registerKeychainHandlers } from './ipc/handlers/keychain';
import { KeychainService } from './ssh/keychain-service';
import { readOpenSshKeyInfo } from './ssh/key-codec';
import { Client as SshClient } from 'ssh2';
import { registerSshHandlers } from './ipc/handlers/ssh';
import { SshConnectionPool, targetKey } from './ssh/connection-pool';
import { HostService } from './ssh/host-service';
import { PromptBroker } from './ssh/prompt-broker';
import { SshSessionService } from './ssh/ssh-session-service';
import { KnownHostsService } from './ssh/known-hosts-service';
import { SecretStore } from './ssh/secret-store';
import { electronUpdaterPort } from './adapters/electron-updater';
import { ConfigStore } from './config/config-store';
import { ElevationService, SUDO_REGISTRY_KEY } from './elevation/elevation-service';
import { fromProcessEnv, getVar } from './env/env-utils';
import { EnvironmentService } from './env/environment-service';
import { buildLaunch, type IntegrationScripts } from './integration/launch';
import { registerConfigHandlers } from './ipc/handlers/config';
import { registerDesktopHandlers } from './ipc/handlers/desktop';
import { SftpService } from './sftp/sftp-service';
import { LocalFs } from './sftp/local-fs';
import { registerSftpHandlers } from './ipc/handlers/sftp';
import { TunnelService } from './tunnels/tunnel-service';
import { registerTunnelHandlers } from './ipc/handlers/tunnels';
import { CompletionService } from './completion/completion-service';
import { registerCompletionHandlers } from './ipc/handlers/completion';
import { GitRunner } from './git/git-runner';
import { GitInquiry } from './git/git-inquiry';
import { GitMerge } from './git/git-merge';
import { MergeDrafts } from './git/merge-drafts';
import { MergeMemory } from './git/merge-memory';
import { GitService } from './git/git-service';
import { GitSetup } from './git/git-setup';
import { PullService } from './pulls/pull-service';
import { registerRepoHandlers } from './ipc/handlers/repos';
import { RecentRepos } from './session/recent-repos';
import { registerFileHandlers } from './ipc/handlers/files';
import { FileService } from './files/file-service';
import { registerPullHandlers } from './ipc/handlers/pulls';
import { registerGitHandlers } from './ipc/handlers/git';
import { registerReleaseHandlers } from './ipc/handlers/release';
import { ReleaseService } from './release/release-service';
import { ReleaseStore } from './release/release-store';
import { RepoWatcher } from './git/repo-watcher';
import { GitStatusProvider } from './status/git-status-provider';
import { registerDiagnosticsHandlers } from './ipc/handlers/diagnostics';
import { registerEnvironmentHandlers } from './ipc/handlers/environments';
import { ENVIRONMENT_SECRETS_FILE, EnvironmentSecrets } from './env/environment-secrets';
import { buildDiagnostics } from './log/diagnostics';
import type { LogService } from './log/log-service';
import { registerProjectHandlers } from './ipc/handlers/projects';
import { registerTerminalHandlers } from './ipc/handlers/terminal';
import { registerTestHandlers } from './ipc/handlers/tests';
import { registerDockerPortsHandlers } from './ipc/handlers/docker-ports';
import { registerHistoryHandlers } from './ipc/handlers/history';
import { registerPluginHandlers } from './ipc/handlers/plugins';
import { registerUpdateHandlers } from './ipc/handlers/update';
import { PluginService } from './plugins/plugin-service';
import type { QuitFn } from './quit-flow';
import { LastSession } from './session/last-session';
import { UpdateService } from './update/update-service';
import { HistoryService } from './history/history-service';
import { DockerService } from './services/docker-service';
import { PortService } from './services/port-service';
import { analyzePackage } from './projects/node';
import { TestRunnerService } from './tests/test-runner';
import { IpcRegistry } from './ipc/registry';
import { getPlatformAdapter } from './platform';
import type { DialogPort } from './ports';
import { ProjectService } from './projects/project-service';
import { PtyManager } from './pty/pty-manager';
import { EditorService } from './services/editor-service';
import { LongCommandNotifier } from './services/long-command-notifier';
import { ProjectCatalog } from './services/project-catalog';
import { ShellService } from './shells/shell-service';
import { StatusService } from './status/status-service';
import { launchDetached } from './tools/launch-detached';
import { TransferService } from './transfer/transfer-service';

export type Send = <K extends keyof EventMap>(channel: K, payload: EventMap[K]) => void;

function resourcesDir(): string {
  // Em desenvolvimento, o bundle fica em out/main; os recursos ficam na raiz do projeto.
  return app.isPackaged ? join(process.resourcesPath, 'shell-integration') : join(__dirname, '..', '..', 'resources', 'shell-integration');
}

/** Copia os scripts de integração para a pasta de dados (caminho estável, fora do asar, acessível pelo WSL). */
async function prepareIntegrationScripts(dataDir: string): Promise<IntegrationScripts | null> {
  try {
    const target = join(dataDir, 'integration');
    await mkdir(target, { recursive: true });
    await copyFile(join(resourcesDir(), 'gunslinger.bash'), join(target, 'gunslinger.bash'));
    // zsh: os arquivos ganham o nome com ponto numa pasta própria, usada como ZDOTDIR da sessão.
    const zshDir = join(target, 'zsh');
    await mkdir(zshDir, { recursive: true });
    for (const name of ['zshenv', 'zprofile', 'zshrc']) await copyFile(join(resourcesDir(), `gunslinger.${name}`), join(zshDir, `.${name}`));
    const powershell = await readFile(join(resourcesDir(), 'gunslinger.ps1'), 'utf8');
    return { powershell, bashPath: join(target, 'gunslinger.bash'), zshDir };
  } catch (err) {
    console.error('Integração com o shell indisponível:', err);
    return null;
  }
}

/** Serviços que o ciclo de vida do app (index.ts) precisa conhecer. */
export interface AppServices {
  config: ConfigStore;
  pty: PtyManager;
  dialogs: DialogPort;
  tunnels: Pick<TunnelService, 'activeSummary'>;
  sftp: Pick<SftpService, 'busy' | 'dispose'>;
  git: Pick<GitService, 'busyCount'> & Pick<GitMerge, 'unsavedMerges'>;
  files: Pick<FileService, 'unsaved'>;
  /** Libera observadores e recursos antes de sair. */
  dispose(): void;
  /** Encerra os testes em execução (senão `dotnet test`/`npm test` ficariam órfãos). */
  cancelTests(): Promise<void>;
  /** Liga a janela principal: avisos do SO e o fechamento usado pela atualização. */
  attachWindow(win: BrowserWindow, quit: QuitFn): void;
}

/** Espera o Windows terminar de espalhar o aviso (vários chegam juntos) antes de reler o registro. */
/** De quanto em quanto tempo conferir se já é hora da busca automática. */
const AUTO_FETCH_CHECK_MS = 30_000;
const ENV_CHANGE_DEBOUNCE_MS = 1000;

/** Raiz de composição: instancia os serviços, liga os eventos e registra os handlers de IPC. */
export async function compose(getWindow: () => BrowserWindow | null, log: LogService): Promise<AppServices> {
  const platform = getPlatformAdapter();
  const dialogs = electronDialogs(getWindow);
  const config = new ConfigStore(app.getPath('userData'));
  await config.load();
  config.startWatching();

  const launchEnv = fromProcessEnv(process.env);
  // O Electron herda ELECTRON_RUN_AS_NODE do VS Code; os shells não devem herdar.
  delete launchEnv['ELECTRON_RUN_AS_NODE'];
  const env = new EnvironmentService(platform, await platform.launchEnvironment(launchEnv));

  const shells = new ShellService(platform, env, config);
  shells.init();
  const scripts = await prepareIntegrationScripts(config.dir);

  const send: Send = (channel, payload) => {
    const win = getWindow();
    if (win && !win.isDestroyed()) win.webContents.send(channel, payload);
  };

  const environments = new EnvironmentSecrets(
    { environments: () => config.snapshot().settings.environments, save: (list) => config.updateSettings(['environments'], list) },
    new SecretStore(config.dir, electronSecrets, ENVIRONMENT_SECRETS_FILE),
  );
  await environments.start();

  const pty = new PtyManager({
    platform,
    spawn: (file, args, opts) =>
      // ConPTY do sistema: a DLL embutida no node-pty (1.23) descarta as OSC 9;9/133 da integração.
      ptySpawn(file, args, { name: 'xterm-256color', ...opts, useConpty: true, useConptyDll: false }),
    send,
    resolveProfile: (id) => shells.get(id),
    buildLaunch: (profile, cwd, options) => buildLaunch(profile, cwd, env.current().env, scripts, options),
    envGeneration: () => env.current().generation,
    defaultCwd: () => getVar(env.current().env, 'USERPROFILE') ?? homedir(),
    environmentVariables: (id) => environments.variables(id),
    tracker: platform.createProcessTracker(env.current().env),
    detachedMode: () => config.snapshot().settings.terminal.detachedProcesses,
  });

  config.onChange((snapshot) => send('config:changed', snapshot));
  shells.onChange((profiles) => send('profiles:changed', profiles));

  const plugins = new PluginService(join(config.dir, 'plugins'), {
    disabled: () => config.snapshot().settings.plugins.disabled,
    setDisabled: (ids) => config.updateSettings(['plugins', 'disabled'], ids),
    onChange: (listener) => config.onChange(listener),
  });
  plugins.onChange((snapshot) => {
    send('plugins:changed', snapshot);
    void shells.setPluginProfiles(snapshot.contributions.profiles);
  });
  await plugins.start();
  await shells.setPluginProfiles(plugins.snapshot().contributions.profiles);
  env.onChange((s) => send('env:changed', { envGeneration: s.generation }));

  const elevation = new ElevationService({
    readSudoRegistry: () => platform.exportRegistryKey(SUDO_REGISTRY_KEY),
    resolveExecutable: (name) => platform.resolveExecutable(name, env.current().env),
    launchDetached,
    powershellPath: join(getVar(env.current().env, 'SystemRoot') ?? 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe'),
  });
  env.onChange(() => elevation.refresh());
  const defaultCwd = (): string => getVar(env.current().env, 'USERPROFILE') ?? homedir();
  const plainLaunch = (profileId: string, cwd?: string) => {
    const profile = shells.get(profileId);
    return profile ? buildLaunch({ ...profile, shellIntegration: false }, cwd ?? profile.cwd ?? defaultCwd(), env.current().env, null) : null;
  };

  const analysis = new ProjectService(send);
  const catalog = new ProjectCatalog(config, undefined, (id) => analysis.unwatch(id));
  const gitRunner = new GitRunner(platform, () => env.current().env);
  const repoWatcher = new RepoWatcher(platform.watchesTrees);
  const git = new GitStatusProvider(gitRunner);
  const completion = new CompletionService({ platform, listBranches: (cwd, timeoutMs) => git.branches(cwd, timeoutMs) });
  const sendStatus: Send = (channel, payload) => {
    if (channel === 'status:changed') completion.invalidate();
    send(channel, payload);
  };
  const recentRepos = new RecentRepos({ read: () => config.getState().recentRepos, write: (paths) => config.patchState({ recentRepos: paths }), git });
  const status = new StatusService({ platform, env, send: sendStatus, projects: () => config.snapshot().projects, git, watcher: repoWatcher, onRepo: (root) => recentRepos.add(root) });
  pty.onSessionEvent((info, event) => status.onSessionEvent(info, event));
  const editor = new EditorService(platform, electronDesktop, () => env.current().env, () => config.snapshot().settings.editor);
  const notifier = new LongCommandNotifier(
    electronNotifier,
    electronWindow(getWindow),
    () => config.snapshot().settings.notifications.longCommand,
    (sessionId) => send('notification:clicked', { sessionId }),
  );
  const transfer = new TransferService({
    dialogs,
    snapshot: () => ({ ...config.snapshot(), keychain: config.keychainFile() }),
    writeHosts: (hosts) => config.mutateHosts(() => hosts),
    writeKeychain: (keychain) => config.mutateKeychain(() => keychain),
    openSsh: {
      dir: () => join(defaultCwd(), '.ssh'),
      localUser: () => getVar(env.current().env, 'USERNAME') ?? 'user',
      readKeyInfo: (path) => readOpenSshKeyInfo(path, (p) => readFile(p, 'utf8')),
    },
    knownProfileIds: () => shells.list().map((p) => p.id),
    executableExists: async (p) => (await platform.resolveExecutable(p.executable, env.current().env)) !== null,
    writeProjects: (projects) => config.mutateProjects(() => projects),
    writeCommands: (commands) => config.mutateCommands(() => commands),
    writeCustomProfiles: (profiles) => config.updateSettings(['profiles', 'custom'], profiles),
  });

  const runner = new TestRunnerService({
    platform,
    env: () => env.current().env,
    packageManager: async (root, dir) => {
      const project = config.snapshot().projects.projects.find((p) => p.rootPath === root);
      return (await analyzePackage(root, dir, project?.node.packageManagerOverrides[dir])).packageManager;
    },
    onOutput: (runId, data) => send('tests:output', { runId, data }),
    onFinished: (event) => send('tests:finished', event),
  });

  const ipc = new IpcRegistry(ipcMain);
  registerTerminalHandlers(ipc, { shells, pty, status, elevation, dialogs, plainLaunch });
  const lastSession = new LastSession((tabs) => config.patchState({ lastSession: tabs }));
  registerConfigHandlers(ipc, { config, env, lastSession });
  registerCompletionHandlers(ipc, { completion });
  registerEnvironmentHandlers(ipc, { environments });
  registerDiagnosticsHandlers(ipc, {
    log,
    clipboard: electronClipboard,
    desktop: electronDesktop,
    build: async () =>
      buildDiagnostics(
        {
          appVersion: app.getVersion(),
          packaged: app.isPackaged,
          platform: platform.name,
          osVersion: release(),
          versions: process.versions,
          shells: shells.list().map((p) => ({ name: p.name, available: p.available })),
          issues: config.snapshot().issues,
          log: await log.tail(200),
        },
        homedir(),
      ),
  });
  registerProjectHandlers(ipc, { catalog, analysis, config, dialogs, platform, env });
  registerTestHandlers(ipc, { runner, config });
  const history = new HistoryService(join(config.dir, 'history'), config);
  void history.start();
  registerHistoryHandlers(ipc, { history });
  registerPluginHandlers(ipc, { plugins, desktop: electronDesktop });
  const ports = new PortService(platform, () => pty.list());
  registerDockerPortsHandlers(ipc, {
    ports,
    docker: new DockerService(platform, () => env.current().env),
  });
  registerDesktopHandlers(ipc, { editor, desktop: electronDesktop, clipboard: electronClipboard, notifier, transfer, config });

  const keychain = new KeychainService({
    config,
    secrets: new SecretStore(config.dir, electronSecrets),
    readFile: (p) => readFile(p, 'utf8'),
    writeFile: (p, text) => writeFile(p, text, { mode: 0o600 }),
  });
  await keychain.start();
  config.onChange(() => send('keychain:changed', keychain.snapshot()));
  const knownHosts = new KnownHostsService(config);
  const sshDir = (): string => join(defaultCwd(), '.ssh');
  registerKeychainHandlers(ipc, { keychain, knownHosts, dialogs, clipboard: electronClipboard, sshDir, readFile: (p) => readFile(p, 'utf8') });

  const prompts = new PromptBroker(
    (event) => send('ssh:prompt', event),
    (promptId) => send('ssh:promptClosed', { promptId }),
  );
  const sshPool = new SshConnectionPool({
    createClient: () => new SshClient(),
    hostsFile: () => config.snapshot().hosts,
    settings: () => config.snapshot().settings.ssh,
    keychain,
    knownHosts,
    prompts,
    linkIdentity: (hostId, identityId) => config.mutateHosts((f) => ({ ...f, hosts: f.hosts.map((h) => (h.id === hostId ? { ...h, identityId } : h)) })),
    systemAgent: () => platform.sshAgentSocket(env.current().env),
  });
  const tunnels = new TunnelService({
    acquire: (target) => sshPool.acquire(target),
    hostsFile: () => config.snapshot().hosts,
    mutateHosts: (fn) => config.mutateHosts(fn),
    portOwner: async (port) => {
      const found = (await ports.list()).find((p) => p.port === port);
      return found ? { name: found.processName, pid: found.pid } : null;
    },
    notify: (states) => send('tunnels:changed', states),
  });
  config.onChange(() => tunnels.sync());
  pty.onSessionEvent((info, event) => {
    if (event === 'exit') tunnels.sessionEnded(info.id);
  });
  registerTunnelHandlers(ipc, { tunnels });
  const sftp = new SftpService({
    acquire: (target) => sshPool.acquire(target),
    hostName: (target) => sshSessions.labelOf(target),
    local: new LocalFs(platform.name, defaultCwd),
    desktop: electronDesktop,
    // Só o editor configurado: o programa padrão executaria um .bat ou .exe vindo do servidor.
    openEditor: (file) => editor.open(file),
    editRoot: join(config.dir, 'sftp-edit'),
    onState: (state) => send('sftp:state', state),
    onTransfers: (items) => send('sftp:transfer', items),
    onConflict: (conflict) => send('sftp:conflict', conflict),
    onEditChanged: (change) => send('sftp:editChanged', change),
  });
  await sftp.start();
  registerSftpHandlers(ipc, { sftp });
  const gitPanels = new GitService({ git: gitRunner, watcher: repoWatcher, desktop: electronDesktop, onOpen: (root) => recentRepos.add(root), onChanged: (panelId) => send('git:changed', { panelId }), autoFetchMinutes: () => config.snapshot().settings.git.autoFetchMinutes, onFetched: (panelId, result) => send('git:fetched', { panelId, result }) });
  const autoFetch = setInterval(() => void gitPanels.autoFetch(), AUTO_FETCH_CHECK_MS);
  const gitSetup = new GitSetup(gitRunner, (line) => send('git:cloneProgress', { line }));
  const mergeDrafts = new MergeDrafts(join(config.dir, 'merge-drafts'));
  const mergeMemory = new MergeMemory(join(config.dir, 'merge-memory'));
  void mergeMemory.prune();
  void mergeDrafts.prune();
  const gitMerge = new GitMerge(gitRunner, (panelId) => gitPanels.location(panelId), (key, work) => gitPanels.exclusive(key, work), mergeDrafts, mergeMemory);
  registerGitHandlers(ipc, { git: gitPanels, merge: gitMerge, setup: gitSetup, inquiry: new GitInquiry(gitRunner, (panelId) => gitPanels.location(panelId)) });
  const pulls = new PullService(gitRunner, platform, () => env.current().env);
  const files = new FileService();
  registerRepoHandlers(ipc, { repos: recentRepos });
  registerFileHandlers(ipc, { files, dialogs });
  registerPullHandlers(ipc, { pulls, rootOf: (panelId) => gitPanels.location(panelId).toplevel });
  const releases = new ReleaseService({
    git: gitRunner,
    pulls,
    store: new ReleaseStore(config.dir),
    dialogs,
    exclusive: (repoKey, job) => gitPanels.exclusive(repoKey, job),
    onProgress: (root, run) => send('release:progress', { root, run }),
  });
  registerReleaseHandlers(ipc, { release: releases });
  const sshSessions = new SshSessionService({
    pool: sshPool,
    pty,
    send: (state) => {
      send('ssh:state', state);
      const hostId = state.stage === 'connected' ? pty.list().find((s) => s.id === state.sessionId)?.hostId : null;
      if (hostId) tunnels.sessionConnected(state.sessionId, hostId);
    },
    hostsFile: () => config.snapshot().hosts,
    cancelPrompts: (target) => prompts.cancelGroup(targetKey(target)),
  });
  registerSshHandlers(ipc, { hosts: new HostService(config), sessions: sshSessions, prompts, transfer });

  const update = new UpdateService({
    updater: electronUpdaterPort(platform.supportsAutoUpdate(env.current().env)),
    currentVersion: app.getVersion(),
    auto: () => config.snapshot().settings.updates.auto,
    onChange: (s) => send('update:changed', s),
  });
  update.start();
  let quit: QuitFn | null = null;
  registerUpdateHandlers(ipc, { update, install: () => void quit?.(() => update.install()) });

  return {
    config,
    pty,
    dialogs,
    tunnels,
    sftp,
    git: { busyCount: () => gitPanels.busyCount() + gitSetup.busyCount() + releases.busyCount(), unsavedMerges: () => gitMerge.unsavedMerges() },
    files,
    cancelTests: () => runner.cancelAll(),
    attachWindow: (win, quitFn) => {
      quit = quitFn;
      let timer: NodeJS.Timeout | null = null;
      onSystemSettingChange(win, () => {
        if (timer) clearTimeout(timer);
        timer = setTimeout(() => void env.reloadIfChanged(), ENV_CHANGE_DEBOUNCE_MS);
      });
    },
    dispose: () => {
      lastSession.freeze();
      update.stop();
      config.stopWatching();
      history.stop();
      plugins.stop();
      analysis.closeAll();
      status.dispose();
      clearInterval(autoFetch);
      gitPanels.dispose();
      gitSetup.cancel();
      releases.stopAll();
      repoWatcher.dispose();
      prompts.cancelAll();
      tunnels.stopAll();
      sshPool.closeAll();
    },
  };
}
