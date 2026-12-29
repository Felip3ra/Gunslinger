import { pickDefaultProfile } from '@shared/profiles';
import { rememberCommand } from './command-history';
import { nextPane, panesOf, type SplitDirection } from './layout/layout';
import { api } from './api';
import type { DetachedProcess } from '@shared/ipc-contract';
import type { SshTarget } from '@shared/ssh';
import { askDialog, confirmDialog, groupOf, profileOf, useStore, type Tab, type TabGroup } from './store';
import { confirmCloseSftp, connectSftp, disposeSftp } from './sftp';
import { confirmCloseGit, connectGit, disposeGit } from './git';
import { confirmCloseFile, disposeFile, loadFile } from './files';
import { newGitPanel } from './store/git-slice';
import { newSftpPanel } from './store/sftp-slice';
import { terminals, type CommandEvent } from './terminal/terminal-registry';

let tabCounter = 0;
const ELEVATION_CANCEL_WINDOW_MS = 3000;
/** Saída que chegou antes de o renderer saber de qual aba é a sessão. */
const earlyData = new Map<string, string[]>();
/** Fim de sessão que chegou antes de o renderer saber de qual aba ela é (conexão SSH recusada na hora). */
const earlyExit = new Map<string, number>();
/** Sessões que a aba largou (fechada, reiniciada): a saída e o fim que ainda chegarem são descartados. */
const discarded = new Set<string>();
const nextFrame = (): Promise<void> => new Promise((r) => requestAnimationFrame(() => r()));

function tabBySession(sessionId: string): Tab | undefined {
  return useStore.getState().tabs.find((t) => t.sessionId === sessionId);
}

function sendState(tab: Tab | undefined, state: { cwd?: string; commandRunning?: boolean; lastExitCode?: number | null; commandFinished?: boolean }): void {
  if (tab?.sessionId) api.send('session:state', { sessionId: tab.sessionId, ...state });
}

/** Tempo para o terminal terminar de desenhar a linha do comando antes de ela ir para o histórico. */
const LINE_SETTLE_MS = 150;

function onCommandEnd(key: string, event: CommandEvent, reread: () => string): void {
  const store = useStore.getState();
  store.updateTab(key, { commandRunning: false });
  const tab = store.tabs.find((t) => t.key === key);
  sendState(tab, { commandRunning: false, lastExitCode: event.exitCode, commandFinished: true });
  const cwd = tab?.cwd ?? null;
  setTimeout(() => rememberCommand(terminals.get(key) ? reread() : event.command, cwd, event.exitCode), LINE_SETTLE_MS);
  const settings = store.config?.settings.notifications.longCommand;
  if (tab?.sessionId && settings?.enabled && event.durationMs >= settings.thresholdSeconds * 1000) {
    // O main só mostra a notificação se a janela estiver fora de foco.
    api
      .invoke('notify:longCommand', {
        sessionId: tab.sessionId,
        command: event.command,
        durationMs: event.durationMs,
        exitCode: event.exitCode,
      })
      .catch(() => undefined);
  }
}

/** A aba não quer mais a sessão: nada do que ela ainda enviar é guardado. */
function discardSession(sessionId: string): void {
  earlyData.delete(sessionId);
  // Já terminou: não vem mais nada. Senão, o `pty:exit` dela tira a marca.
  if (!earlyExit.delete(sessionId)) discarded.add(sessionId);
}

/**
 * Liga a sessão à aba e entrega o que chegou antes (saída e, em SSH, o fim da sessão).
 * Se a aba foi fechada enquanto a sessão era criada, encerra a sessão (ficaria sem dono) e devolve false.
 */
function adoptSession(key: string, sessionId: string): boolean {
  if (!useStore.getState().tabs.some((t) => t.key === key)) {
    discardSession(sessionId);
    api.invoke('pty:kill', { sessionId }).catch(() => undefined);
    return false;
  }
  terminals.setSession(key, sessionId);
  for (const chunk of earlyData.get(sessionId) ?? []) terminals.write(key, chunk);
  earlyData.delete(sessionId);
  const exit = earlyExit.get(sessionId);
  if (exit !== undefined) {
    earlyExit.delete(sessionId);
    handleExit(sessionId, exit);
  }
  return true;
}

async function startSession(key: string, profileId: string, cwd?: string, projectId?: string | null, elevated = false, envProfileId?: string | null): Promise<void> {
  const store = useStore.getState();
  await nextFrame();
  const dims = terminals.fit(key) ?? terminals.dimensions(key);
  try {
    const res = await api.invoke('pty:create', {
      profileId,
      cols: dims.cols,
      rows: dims.rows,
      ...(cwd ? { cwd } : {}),
      ...(projectId ? { projectId } : {}),
      ...(elevated ? { elevated } : {}),
      ...(envProfileId ? { envProfileId } : {}),
    });
    store.updateTab(key, { sessionId: res.sessionId, status: 'running', cwd: res.cwd, envGeneration: res.envGeneration, error: null, startedAt: Date.now() });
    adoptSession(key, res.sessionId);
  } catch (err) {
    store.updateTab(key, { status: 'error', error: err instanceof Error ? err.message : String(err) });
  }
}

export interface OpenTabOptions {
  profileId?: string;
  cwd?: string;
  projectId?: string | null;
  elevated?: boolean;
  /** Perfil de ambiente cujas variáveis entram no processo do shell. */
  envProfileId?: string;
  /** Abre como painel ao lado de `target` (na mesma aba), em vez de uma aba nova. */
  splitFrom?: { target: string; direction: SplitDirection };
  /** Cria o painel sem aba: quem chama monta o grupo depois (workspaces). */
  detached?: boolean;
}

export async function openTab(options: OpenTabOptions = {}): Promise<string | null> {
  const store = useStore.getState();
  const { config, profiles } = store;
  if (!config) return null;

  let profileId = options.profileId;
  if (!profileId) {
    const picked = pickDefaultProfile(profiles, config.settings.defaultProfile);
    if (picked.warning) store.pushNotice('warning', picked.warning);
    if (!picked.profile) {
      store.pushNotice('error', 'Nenhum shell disponível.');
      return null;
    }
    profileId = picked.profile.id;
  }

  const key = `tab-${++tabCounter}`;
  terminals.create(key, config.settings, {
    onInput: (data) => {
      const sessionId = useStore.getState().tabs.find((t) => t.key === key)?.sessionId;
      if (sessionId) api.send('pty:write', { sessionId, data });
    },
    onResize: (cols, rows) => {
      const sessionId = useStore.getState().tabs.find((t) => t.key === key)?.sessionId;
      if (sessionId) api.send('pty:resize', { sessionId, cols, rows });
    },
    onTitle: (title) => useStore.getState().updateTab(key, { shellTitle: title || null }),
    onCwd: (cwd) => {
      useStore.getState().updateTab(key, { cwd });
      sendState(useStore.getState().tabs.find((t) => t.key === key), { cwd });
    },
    onCommandStart: () => {
      useStore.getState().updateTab(key, { commandRunning: true });
      sendState(useStore.getState().tabs.find((t) => t.key === key), { commandRunning: true });
    },
    onCommandEnd: (event, reread) => onCommandEnd(key, event, reread),
    onNodeVersion: (nodeVersion) => useStore.getState().updateTab(key, { nodeVersion }),
  });

  store.addTab({
    key,
    sessionId: null,
    kind: 'local',
    profileId,
    sshTarget: null,
    sshLabel: null,
    projectId: options.projectId ?? null,
    shellTitle: null,
    cwd: options.cwd ?? null,
    envGeneration: store.envGeneration,
    status: 'starting',
    exitCode: null,
    error: null,
    commandRunning: false,
    elevated: !!options.elevated,
    envProfileId: options.envProfileId ?? null,
    startedAt: Date.now(),
    nodeVersion: null,
  });
  if (options.detached) {
    // o grupo é montado por quem chamou
  } else if (options.splitFrom && groupOf(useStore.getState().groups, options.splitFrom.target)) {
    store.addPaneToGroup(options.splitFrom.target, key, options.splitFrom.direction);
  } else {
    store.addGroup(key);
  }
  await startSession(key, profileId, options.cwd, options.projectId, options.elevated, options.envProfileId);
  terminals.focus(key);
  return key;
}

function disposeTab(key: string): void {
  // Os conflitos abertos por um painel Git dependem dele; o que foi feito neles já está guardado.
  for (const tab of useStore.getState().tabs) if (tab.merge?.panel === key) disposeTab(tab.key);
  const store = useStore.getState();
  const before = store.groups;
  const group = groupOf(before, key);
  const groupIndex = group ? before.indexOf(group) : -1;
  terminals.dispose(key);
  disposeSftp(key);
  disposeGit(key);
  disposeFile(key);
  store.removeTab(key);
  store.removePaneFromGroups(key);
  const after = useStore.getState();
  if (after.tabs.length === 0) {
    window.close();
    return;
  }
  if (after.activeKey !== key && store.activeKey !== key) return;
  // Foco: outro painel da mesma aba; se a aba sumiu, a aba vizinha.
  const sameGroup = group ? after.groups.find((g) => g.id === group.id) : undefined;
  const target = sameGroup ?? after.groups[Math.min(groupIndex, after.groups.length - 1)];
  if (target) after.activate(displayPane(target));
}

/** Painel mostrado/ativado quando a aba é selecionada. */
export function displayPane(group: TabGroup): string {
  const { activeKey } = useStore.getState();
  const panes = panesOf(group.root);
  if (activeKey && panes.includes(activeKey)) return activeKey;
  return panes.includes(group.lastActive) ? group.lastActive : panes[0]!;
}

export async function closeTab(key: string): Promise<void> {
  const tab = useStore.getState().tabs.find((t) => t.key === key);
  if (!tab) return;
  if (tab.kind === 'sftp' && !(await confirmCloseSftp(key))) return;
  if (tab.kind === 'git' && !(await confirmCloseGit(key))) return;
  if (tab.kind === 'file' && !(await confirmCloseFile(key))) return;
  if (tab.sessionId && tab.status === 'running') {
    const busy = await api.invoke('pty:isBusy', { sessionId: tab.sessionId }).catch(() => false);
    if (busy) {
      const ok = await confirmDialog('Fechar aba', 'Esta aba tem um processo em execução. Ele será encerrado.', 'Fechar aba');
      if (!ok) return;
    }
    // Remove a sessão da aba antes do kill, para ignorar o pty:exit que o kill dispara.
    const sessionId = tab.sessionId;
    useStore.getState().updateTab(key, { sessionId: null });
    discardSession(sessionId);
    const killed = await api.invoke('pty:kill', { sessionId });
    // Pergunta antes de descartar a aba: se era a última, o app fecha em seguida.
    if (killed.token) await askDetached(killed.token, killed.detached);
  }
  const wasActive = useStore.getState().activeKey === key;
  disposeTab(key);
  // De um conflito, volta-se à lista de conflitos.
  if (tab.merge && wasActive) useStore.getState().activate(tab.merge.panel);
}

/** Processos que a aba iniciou e saíram da árvore dela (`start`, daemons): encerrar ou manter. */
async function askDetached(token: string, detached: DetachedProcess[]): Promise<void> {
  const names = detached.slice(0, 8).map((p) => `${p.name || '?'} (${p.pid})`);
  if (detached.length > names.length) names.push(`… e mais ${detached.length - names.length}`);
  const choice = await askDialog({
    title: 'Processos iniciados pela aba',
    message: 'Estes processos foram iniciados pela aba e continuam rodando fora dela:',
    detail: names.join('\n'),
    buttons: [
      { label: 'Manter rodando', value: 'keep' },
      { label: 'Encerrar', value: 'kill', primary: true },
    ],
  });
  if (choice === 'kill') await api.invoke('pty:killDetached', { token }).catch(() => undefined);
}

/** Reinicia o shell de uma aba encerrada ou com erro, com o mesmo perfil e a última pasta. */
export async function restartTab(key: string): Promise<void> {
  const tab = useStore.getState().tabs.find((t) => t.key === key);
  if (!tab) return;
  if (tab.kind === 'sftp') return connectSftp(key);
  if (tab.kind === 'git') return connectGit(key);
  if (tab.kind === 'merge' || tab.kind === 'file' || tab.kind === 'home') return;
  if (tab.kind === 'ssh') {
    // "Reconectar"/"Tentar de novo": sessão nova para o mesmo destino.
    if (tab.sessionId) {
      const old = tab.sessionId;
      useStore.getState().updateTab(key, { sessionId: null });
      discardSession(old);
      await api.invoke('pty:kill', { sessionId: old }).catch(() => undefined);
    }
    await connectSsh(key);
    terminals.focus(key);
    return;
  }
  if (tab.sessionId && tab.status === 'running') {
    // Aba viva (ambiente desatualizado): o main encerra e recria a sessão.
    const old = tab.sessionId;
    useStore.getState().updateTab(key, { sessionId: null, status: 'starting' });
    discardSession(old);
    terminals.reset(key);
    const dims = terminals.dimensions(key);
    try {
      const res = await api.invoke('pty:restart', { sessionId: old, cols: dims.cols, rows: dims.rows });
      useStore.getState().updateTab(key, { sessionId: res.sessionId, status: 'running', envGeneration: res.envGeneration });
      adoptSession(key, res.sessionId);
    } catch (err) {
      useStore.getState().updateTab(key, { status: 'error', error: String(err) });
    }
    return;
  }
  terminals.reset(key);
  useStore.getState().updateTab(key, { status: 'starting', exitCode: null, error: null, commandRunning: false });
  await startSession(key, tab.profileId, tab.cwd ?? undefined, tab.projectId, tab.elevated, tab.envProfileId);
  terminals.focus(key);
}

/** Próxima/anterior aba (grupo), dando a volta. */
export function cycleTab(delta: 1 | -1): void {
  const { groups, activeKey, activate } = useStore.getState();
  if (groups.length === 0) return;
  const current = groupOf(groups, activeKey);
  const index = current ? groups.indexOf(current) : 0;
  activate(displayPane(groups[(index + delta + groups.length) % groups.length]!));
}

/** Próximo/anterior painel da aba ativa. */
export function cyclePane(delta: 1 | -1): void {
  const { groups, activeKey, activate } = useStore.getState();
  const group = groupOf(groups, activeKey);
  if (group && activeKey) activate(nextPane(group.root, activeKey, delta));
}

/** Mostra só o painel (o ativo, sem `key`) na aba inteira, ou volta a mostrar todos. */
export function toggleZoom(key = useStore.getState().activeKey): void {
  const s = useStore.getState();
  const group = groupOf(s.groups, key);
  if (!group || !key || group.root.type !== 'split') return;
  s.activate(key);
  s.setZoomed(group.id, !group.zoomed);
}

/** Divide o painel ativo; o novo herda perfil, pasta e projeto. */
export async function splitActive(direction: SplitDirection): Promise<void> {
  const s = useStore.getState();
  const tab = s.tabs.find((t) => t.key === s.activeKey);
  if (!tab) return;
  // Painel SSH ou SFTP: o novo painel é um terminal que conecta ao mesmo destino (a conexão é compartilhada).
  if (tab.kind !== 'local' && tab.sshTarget) {
    await openSshTab(tab.sshTarget, { splitFrom: { target: tab.key, direction } });
    return;
  }
  if (tab.kind === 'git' || tab.kind === 'merge' || tab.kind === 'file' || tab.kind === 'home') {
    await openTab({ ...(tab.cwd ? { cwd: tab.cwd } : {}), splitFrom: { target: tab.key, direction } });
    return;
  }
  await openTab({
    profileId: tab.profileId,
    ...(tab.cwd ? { cwd: tab.cwd } : {}),
    projectId: tab.projectId,
    ...(tab.envProfileId ? { envProfileId: tab.envProfileId } : {}),
    splitFrom: { target: tab.key, direction },
  });
}

/** Fecha todos os painéis de uma aba (cada painel ocupado pede confirmação). */
export async function closeGroup(groupId: string): Promise<void> {
  const group = useStore.getState().groups.find((g) => g.id === groupId);
  if (!group) return;
  for (const key of panesOf(group.root)) await closeTab(key);
}

export function activeKey(): string | null {
  return useStore.getState().activeKey;
}

/** Liga os eventos do main às abas. Chamado uma vez na inicialização. */
export function wirePtyEvents(): void {
  // O último painel focado de cada aba volta a ter o foco quando a aba é selecionada.
  useStore.subscribe((s, prev) => {
    if (s.activeKey && s.activeKey !== prev.activeKey) s.markLastActive(s.activeKey);
  });

  api.on('pty:data', ({ sessionId, data }) => {
    if (discarded.has(sessionId)) return;
    const tab = tabBySession(sessionId);
    if (tab) terminals.write(tab.key, data);
    else {
      const list = earlyData.get(sessionId) ?? [];
      list.push(data);
      earlyData.set(sessionId, list);
    }
  });

  api.on('pty:exit', ({ sessionId, exitCode }) => {
    if (discarded.delete(sessionId)) return;
    if (tabBySession(sessionId)) handleExit(sessionId, exitCode);
    else earlyExit.set(sessionId, exitCode);
  });
}

function handleExit(sessionId: string, exitCode: number): void {
  const tab = tabBySession(sessionId);
  if (!tab) return;
  if (exitCode === 0) {
    disposeTab(tab.key);
    return;
  }
  if (tab.kind === 'ssh') {
    // A tela fica como estava; o motivo vem da etapa da sessão (ssh:state).
    const state = useStore.getState().sshStates[sessionId];
    useStore.getState().updateTab(tab.key, {
      status: state?.stage === 'failed' ? 'error' : 'exited',
      // Falha: a mensagem do erro; queda: o motivo ("o servidor não respondeu").
      error: state?.stage === 'failed' ? (state.message ?? 'Falha na conexão') : (state?.message ?? null),
      exitCode,
      sessionId: null,
      commandRunning: false,
    });
    return;
  }
  // sudo/gsudo saem logo com erro quando o UAC é recusado.
  if (tab.elevated && Date.now() - tab.startedAt < ELEVATION_CANCEL_WINDOW_MS) {
    useStore.getState().updateTab(tab.key, { status: 'error', error: 'Elevação cancelada', sessionId: null, commandRunning: false });
    return;
  }
  useStore.getState().updateTab(tab.key, { status: 'exited', exitCode, sessionId: null, commandRunning: false });
}

export function profileName(tab: Tab): string {
  if (tab.kind === 'ssh') return tab.sshLabel ?? 'SSH';
  if (tab.kind === 'sftp') return `SFTP: ${tab.sshLabel ?? 'servidor'}`;
  if (tab.kind === 'git') return `Git: ${useStore.getState().gitPanels[tab.key]?.name || (tab.cwd ?? '')}`;
  if (tab.merge) return `Conflito: ${tab.merge.path.split('/').at(-1)}`;
  if (tab.kind === 'home') return 'Início';
  if (tab.kind === 'file') return useStore.getState().openFiles[tab.key]?.path.split(/[\\/]/).at(-1) ?? 'Arquivo';
  return profileOf(useStore.getState(), tab.profileId)?.name ?? tab.profileId;
}

// ---------- abas SSH ----------

export interface OpenSshTabOptions {
  splitFrom?: { target: string; direction: SplitDirection };
  /** Cria o painel sem aba (workspaces e sessão restaurada montam o grupo depois). */
  detached?: boolean;
  /** false: a aba fica "Desconectado" até o usuário pedir (sessão restaurada). */
  connect?: boolean;
  /** Nome a mostrar antes da primeira conexão. */
  label?: string;
}

/** Nome do destino como o renderer o conhece (antes da resposta do main). */
export function sshTargetLabel(target: SshTarget): string {
  if (target.kind === 'host') return useStore.getState().config?.hosts.hosts.find((h) => h.id === target.hostId)?.name ?? 'Host não encontrado';
  return `${target.username ? `${target.username}@` : ''}${target.address}${target.port === 22 ? '' : `:${target.port}`}`;
}

/** Abre uma aba (ou painel) SSH. A conexão pode pedir fingerprint e credenciais pelo diálogo de SSH. */
export async function openSshTab(target: SshTarget, options: OpenSshTabOptions = {}): Promise<string | null> {
  const store = useStore.getState();
  const { config } = store;
  if (!config) return null;
  const key = `tab-${++tabCounter}`;
  terminals.create(key, config.settings, {
    onInput: (data) => {
      const tab = useStore.getState().tabs.find((t) => t.key === key);
      if (!tab) return;
      if (tab.sessionId) {
        api.send('pty:write', { sessionId: tab.sessionId, data });
        return;
      }
      // Enter numa aba desconectada reconecta.
      if (data === '\r' && (tab.status === 'exited' || tab.status === 'disconnected' || tab.status === 'error')) void connectSsh(key);
    },
    onResize: (cols, rows) => {
      const sessionId = useStore.getState().tabs.find((t) => t.key === key)?.sessionId;
      if (sessionId) api.send('pty:resize', { sessionId, cols, rows });
    },
    onTitle: (title) => useStore.getState().updateTab(key, { shellTitle: title || null }),
    // Sem integração de shell no servidor: pasta e comandos não são rastreados.
    onCwd: () => undefined,
    onCommandStart: () => undefined,
    onCommandEnd: () => undefined,
    onNodeVersion: () => undefined,
  });

  const hostMissing = target.kind === 'host' && !config.hosts.hosts.some((h) => h.id === target.hostId);
  store.addTab({
    key,
    sessionId: null,
    kind: 'ssh',
    profileId: '',
    sshTarget: target,
    sshLabel: options.label ?? sshTargetLabel(target),
    projectId: null,
    shellTitle: null,
    cwd: null,
    envGeneration: store.envGeneration,
    status: hostMissing ? 'error' : options.connect === false ? 'disconnected' : 'starting',
    exitCode: null,
    error: hostMissing ? 'Host não encontrado' : null,
    commandRunning: false,
    elevated: false,
    envProfileId: null,
    startedAt: Date.now(),
    nodeVersion: null,
  });
  if (options.detached) {
    // o grupo é montado por quem chamou
  } else if (options.splitFrom && groupOf(useStore.getState().groups, options.splitFrom.target)) {
    store.addPaneToGroup(options.splitFrom.target, key, options.splitFrom.direction);
  } else {
    store.addGroup(key);
  }
  if (!hostMissing && options.connect !== false) await connectSsh(key);
  terminals.focus(key);
  return key;
}

export interface OpenSftpTabOptions extends OpenSshTabOptions {
  /** Pastas iniciais; sem elas, a do usuário de cada lado. */
  localPath?: string | null;
  remotePath?: string | null;
}

/** Abre um painel SFTP numa aba nova ou dividindo um painel; usa a conexão que o host já tiver. */
export async function openSftpTab(target: SshTarget, options: OpenSftpTabOptions = {}): Promise<string | null> {
  const store = useStore.getState();
  if (!store.config) return null;
  const from = store.tabs.find((t) => t.key === store.activeKey);
  const localPath = options.localPath ?? (from?.kind === 'local' ? from.cwd : null);
  const hostMissing = target.kind === 'host' && !hostExists(target.hostId);
  const key = `tab-${++tabCounter}`;
  useStore.setState((s) => ({ sftpPanels: { ...s.sftpPanels, [key]: newSftpPanel(localPath, options.remotePath ?? null) } }));
  store.addTab({
    key,
    sessionId: null,
    kind: 'sftp',
    profileId: '',
    sshTarget: target,
    sshLabel: options.label ?? sshTargetLabel(target),
    projectId: null,
    shellTitle: null,
    cwd: null,
    envGeneration: store.envGeneration,
    status: hostMissing ? 'error' : 'disconnected',
    exitCode: null,
    error: hostMissing ? 'Host não encontrado' : null,
    commandRunning: false,
    elevated: false,
    envProfileId: null,
    startedAt: Date.now(),
    nodeVersion: null,
  });
  if (options.detached) {
    // o grupo é montado por quem chamou
  } else if (options.splitFrom && groupOf(useStore.getState().groups, options.splitFrom.target)) {
    store.addPaneToGroup(options.splitFrom.target, key, options.splitFrom.direction);
  } else {
    store.addGroup(key);
  }
  if (!hostMissing && options.connect !== false) await connectSftp(key);
  return key;
}

/** "Abrir SFTP": ao lado da aba SSH ativa, no mesmo servidor. */
export function openSftpForActive(): void {
  const s = useStore.getState();
  const tab = s.tabs.find((t) => t.key === s.activeKey);
  if (tab?.kind === 'ssh' && tab.sshTarget) void openSftpTab(tab.sshTarget, { splitFrom: { target: tab.key, direction: 'row' }, ...(tab.sshLabel ? { label: tab.sshLabel } : {}) });
  else s.pushNotice('info', 'Abra uma aba SSH primeiro, ou clique com o botão direito num host do painel lateral.');
}

export interface OpenGitTabOptions {
  splitFrom?: { target: string; direction: SplitDirection };
  /** Cria o painel sem aba (workspaces e sessão restaurada montam o grupo depois). */
  detached?: boolean;
}

/** Abre um painel Git para o repositório da pasta, numa aba nova ou dividindo um painel. */
export async function openGitTab(cwd: string, options: OpenGitTabOptions = {}): Promise<string | null> {
  const store = useStore.getState();
  if (!store.config) return null;
  const key = `tab-${++tabCounter}`;
  useStore.setState((s) => ({ gitPanels: { ...s.gitPanels, [key]: newGitPanel(cwd) } }));
  store.addTab({
    key,
    sessionId: null,
    kind: 'git',
    profileId: '',
    sshTarget: null,
    sshLabel: null,
    projectId: null,
    shellTitle: null,
    cwd,
    envGeneration: store.envGeneration,
    status: 'starting',
    exitCode: null,
    error: null,
    commandRunning: false,
    elevated: false,
    envProfileId: null,
    startedAt: Date.now(),
    nodeVersion: null,
  });
  if (options.detached) {
    // o grupo é montado por quem chamou
  } else if (options.splitFrom && groupOf(useStore.getState().groups, options.splitFrom.target)) {
    store.addPaneToGroup(options.splitFrom.target, key, options.splitFrom.direction);
  } else {
    store.addGroup(key);
  }
  await connectGit(key);
  return key;
}

/** Aba do arquivo em conflito, ao lado da aba do painel Git que a abriu. Se já existir, vai para ela. */
export function openMergeTab(panel: string, path: string): void {
  const store = useStore.getState();
  const open = store.tabs.find((t) => t.merge?.panel === panel && t.merge.path === path);
  if (open) return store.activate(open.key);
  const key = `tab-${++tabCounter}`;
  store.addTab({
    key,
    sessionId: null,
    kind: 'merge',
    merge: { panel, path },
    profileId: '',
    sshTarget: null,
    sshLabel: null,
    projectId: null,
    shellTitle: null,
    cwd: store.gitPanels[panel]?.root ?? null,
    envGeneration: store.envGeneration,
    status: 'running',
    exitCode: null,
    error: null,
    commandRunning: false,
    elevated: false,
    envProfileId: null,
    startedAt: Date.now(),
    nodeVersion: null,
  });
  store.addGroup(key, panel);
}

/** Arquivo do computador numa aba do app, ao lado da atual. Se já estiver aberto, vai para ele. */
export function openFileTab(path: string, line?: number, column?: number): void {
  const store = useStore.getState();
  const goto = line ? { line, column: column ?? 1 } : null;
  const same = (p: string): string => p.replace(/\\/g, '/').toLowerCase();
  const open = Object.entries(store.openFiles).find(([, f]) => same(f.path) === same(path))?.[0];
  if (open) {
    if (goto) store.updateFile(open, { goto });
    if (store.openFiles[open]!.problem) void loadFile(open);
    return store.activate(open);
  }
  const key = `tab-${++tabCounter}`;
  useStore.setState((s) => ({ openFiles: { ...s.openFiles, [key]: { path, id: null, format: null, problem: null, dirty: false, saving: false, outdated: false, failure: null, round: 0, goto } } }));
  store.addTab({
    key,
    sessionId: null,
    kind: 'file',
    profileId: '',
    sshTarget: null,
    sshLabel: null,
    projectId: null,
    shellTitle: null,
    cwd: path.replace(/[\\/][^\\/]*$/, '') || '/',
    envGeneration: store.envGeneration,
    status: 'running',
    exitCode: null,
    error: null,
    commandRunning: false,
    elevated: false,
    envProfileId: null,
    startedAt: Date.now(),
    nodeVersion: null,
  });
  store.addGroup(key, store.activeKey ?? undefined);
  void loadFile(key);
}

/** Tela inicial numa aba; só há uma. */
export function openHome(): void {
  const store = useStore.getState();
  const open = store.tabs.find((t) => t.kind === 'home');
  if (open) return store.activate(open.key);
  const key = `tab-${++tabCounter}`;
  store.addTab({
    key,
    sessionId: null,
    kind: 'home',
    profileId: '',
    sshTarget: null,
    sshLabel: null,
    projectId: null,
    shellTitle: null,
    cwd: null,
    envGeneration: store.envGeneration,
    status: 'running',
    exitCode: null,
    error: null,
    commandRunning: false,
    elevated: false,
    envProfileId: null,
    startedAt: Date.now(),
    nodeVersion: null,
  });
  store.addGroup(key);
}

/** Fecha a aba do conflito e volta ao painel Git. */
export async function closeMergeTab(panel: string, path: string): Promise<void> {
  const tab = useStore.getState().tabs.find((t) => t.merge?.panel === panel && t.merge.path === path);
  if (tab) await closeTab(tab.key);
}

/**
 * Painel Git da pasta da aba ativa, onde a configuração manda ou em `where` (`other`: no outro lugar).
 * Se já houver um desse repositório ali, vai para ele.
 */
export async function openGitForActive(where?: 'split' | 'tab' | 'other'): Promise<void> {
  const s = useStore.getState();
  const tab = s.tabs.find((t) => t.key === s.activeKey);
  if (tab?.kind !== 'local') return s.pushNotice('info', 'O painel Git abre a partir de um terminal local.');
  if (!tab.cwd) return s.pushNotice('info', 'A pasta desta aba não é conhecida, então não dá para achar o repositório.');
  const group = groupOf(s.groups, tab.key);
  const normal = (path: string): string => `${path.replace(/[\\/]+$/, '').replace(/\\/g, '/').toLowerCase()}/`;
  const usual = s.config?.settings.git.openIn ?? 'split';
  const place = where === 'other' ? (usual === 'tab' ? 'split' : 'tab') : (where ?? usual);
  const nearby = place === 'tab' ? s.groups.filter((g) => g.root.type === 'pane') : group ? [group] : [];
  const open = nearby.flatMap((g) => panesOf(g.root)).find((key) => s.gitPanels[key]?.panelId && normal(tab.cwd!) === normal(s.gitPanels[key]!.root));
  if (open) return s.activate(open);
  await openGitTab(tab.cwd, place === 'tab' ? {} : { splitFrom: { target: tab.key, direction: 'row' } });
}

/** Conecta (ou reconecta) a aba SSH: sempre uma sessão nova, no mesmo painel. */
export async function connectSsh(key: string): Promise<void> {
  const tab = useStore.getState().tabs.find((t) => t.key === key);
  if (!tab?.sshTarget || tab.sessionId) return;
  if (tab.sshTarget.kind === 'host' && !hostExists(tab.sshTarget.hostId)) {
    useStore.getState().updateTab(key, { status: 'error', error: 'Host não encontrado' });
    return;
  }
  if (tab.status !== 'starting') terminals.write(key, '\r\n');
  useStore.getState().updateTab(key, { status: 'starting', exitCode: null, error: null, startedAt: Date.now() });
  await nextFrame();
  const dims = terminals.fit(key) ?? terminals.dimensions(key);
  try {
    const res = await api.invoke('ssh:connect', { target: tab.sshTarget, cols: dims.cols, rows: dims.rows });
    useStore.getState().updateTab(key, { sessionId: res.sessionId, status: 'running', sshLabel: res.label });
    adoptSession(key, res.sessionId);
  } catch (err) {
    useStore.getState().updateTab(key, { status: 'error', error: err instanceof Error ? err.message : String(err) });
  }
}

function hostExists(hostId: string): boolean {
  return !!useStore.getState().config?.hosts.hosts.some((h) => h.id === hostId);
}

/** Espera a aba SSH conectar (para comandos iniciais de workspace); false se falhar ou demorar. */
export function waitForSshConnected(key: string, timeoutMs = 60_000): Promise<boolean> {
  return new Promise((resolve) => {
    const check = (): boolean | null => {
      const s = useStore.getState();
      const tab = s.tabs.find((t) => t.key === key);
      if (!tab || tab.status === 'error' || tab.status === 'exited' || tab.status === 'disconnected') return false;
      if (tab.sessionId && s.sshStates[tab.sessionId]?.stage === 'connected') return true;
      return null;
    };
    const first = check();
    if (first !== null) return resolve(first);
    // O tempo que o usuário leva para digitar a senha não conta.
    let left = timeoutMs;
    const timer = setInterval(() => {
      if (useStore.getState().sshPrompts.length === 0) left -= 250;
      if (left > 0) return;
      clearInterval(timer);
      unsubscribe();
      resolve(false);
    }, 250);
    const unsubscribe = useStore.subscribe(() => {
      const result = check();
      if (result === null) return;
      clearInterval(timer);
      unsubscribe();
      resolve(result);
    });
  });
}
