import type { RecentRepo, RecentRepoStatus } from './repos';
import type { FileOpenResult, FileSaveRequest, FileSaveResult } from './files';
import type { ReleaseCheck, ReleaseDraft, ReleaseMerge, ReleasePageResult, ReleasePullRequest, ReleaseRequest, ReleaseResult, ReleaseRunView, ReleaseSeen, ReleaseViewResult } from './release/types';
import type {
  ConfigSnapshot,
  CustomProfile,
  OpenResult,
  Project,
  ProjectAnalysis,
  ProfileOverride,
  SavedCommand,
  SaveResult,
  ShellProfile,
  ShellType,
  StatusInfo,
  ToolStatus,
  UiState,
  NodePackage,
  Workspace,
  KeychainResult,
  KeychainSnapshot,
  KeychainUsage,
  KnownHostView,
  SecretChange,
  SecretState,
  Host,
  HostGroup,
  TunnelRule,
} from './model';
import type { SshAnswer, SshPromptEvent, SshSessionState, SshTarget } from './ssh';
import type { ChmodScope, ConflictChoice, FileSide, ListResult, SftpConflict, SftpEditChange, SftpState, TransferItem } from './sftp';
import type { TunnelState } from './tunnels';
import type { GitAction, GitPreview, GitSource } from './git/actions';
import type { GitBlame, GitInquiryResult, GitQuery } from './git/inquiry';
import type { MergeDraft, MergeReadResult, MergeSaveRequest, MergeSaveResult } from './git/merge';
import type { CleanList, CloneRequest, GitSetupResult } from './git/repos';
import type { GitRange } from './git/rewrite';
import type { GitAuthor } from './git/message';
import type { RunJobsResult, RunLogResult, RunRerunResult, RunsView } from './pulls/runs';
import type { PullChecksResult, PullCreated, PullRequest, PullsView } from './pulls/types';
import type { AutoFetchResult, GitCommitDetails, GitCompare, GitDiff, GitDiffTarget, GitOpenResult, GitRemote, GitRunResult, GitSnapshot } from './git/types';
import type { PathEntry } from './autocomplete/suggest';
import type { EnvironmentProfile } from './env-profiles';
import type { ElevationInfo } from './elevation';
import type { TestRunResult, TestTarget } from './test-results';
import type { DockerAction, DockerListResult } from './docker';
import type { ListeningPort } from './ports';
import type { HistoryEntry } from './history';
import type { PluginsSnapshot } from './plugins';
import type { UpdateStatus } from './update';
import type { WorkspaceLayout } from './model';
import type { ConflictDecision, ExportSelection, ImportPreview, ImportResult } from './transfer';

export type ToolName = 'dotnet' | 'dotnet-ef' | 'node' | 'npm' | 'yarn' | 'pnpm' | 'bun';

/** Processo iniciado pela aba que continua rodando fora da árvore dela. */
export interface DetachedProcess {
  pid: number;
  name: string;
}

/** Requisição/resposta: ipcRenderer.invoke ↔ ipcMain.handle. */
export interface InvokeMap {
  'profiles:list': { req: void; res: ShellProfile[] };
  'profiles:save': { req: CustomProfile; res: SaveResult };
  'profiles:delete': { req: { id: string }; res: SaveResult };
  'profiles:setOverride': { req: { id: string; override: ProfileOverride }; res: SaveResult };
  'pty:create': {
    req: { profileId: string; cwd?: string; projectId?: string; cols: number; rows: number; elevated?: boolean; envProfileId?: string };
    res: { sessionId: string; profileId: string; envGeneration: number; cwd: string; elevated: boolean };
  };
  'pty:restart': { req: { sessionId: string; cols: number; rows: number }; res: { sessionId: string; envGeneration: number } };
  'elevation:info': { req: void; res: ElevationInfo };
  /** Abre o shell elevado numa janela separada do Windows (UAC). */
  'elevation:openExternal': { req: { profileId: string; cwd?: string }; res: OpenResult };
  'pty:isBusy': { req: { sessionId: string }; res: boolean };
  /**
   * Encerra o shell e a árvore. `detached`: processos iniciados pela aba que saíram da árvore e
   * continuam rodando (com `detachedProcesses: 'ask'`); `pty:killDetached` com o token os encerra.
   */
  'pty:kill': { req: { sessionId: string }; res: { token: string | null; detached: DetachedProcess[] } };
  'pty:killDetached': { req: { token: string }; res: void };
  /** Abas e painéis abertos, gravados para a próxima abertura (ignorado durante o fechamento do app). */
  'session:save': { req: { tabs: WorkspaceLayout[] }; res: void };
  'profiles:pickIcon': { req: void; res: string | null };
  'update:status': { req: void; res: UpdateStatus };
  'update:check': { req: void; res: UpdateStatus };
  /** Fecha o app (com a confirmação de abas ocupadas) e instala a versão baixada. */
  'update:install': { req: void; res: void };
  'config:get': { req: void; res: ConfigSnapshot };
  'settings:update': { req: { path: (string | number)[]; value: unknown }; res: SaveResult };
  /** Salva o ambiente e os valores das variáveis secretas novas (cifrados; nunca são devolvidos). */
  'environments:save': { req: { environment: EnvironmentProfile; secrets: Record<string, SecretChange> }; res: SaveResult };
  'environments:delete': { req: { id: string }; res: SaveResult };
  'environments:secretStates': { req: { id: string }; res: Record<string, SecretState> };
  /** Copia versões, shells, problemas de configuração e o fim do log para a área de transferência. */
  /** Estado das regras que já foram ligadas; as demais estão paradas. */
  'tunnels:list': { req: void; res: TunnelState[] };
  /** `confirmedExposure`: o usuário aceitou escutar fora de 127.0.0.1. */
  'tunnels:save': { req: { rule: TunnelRule; confirmedExposure: boolean }; res: SaveResult };
  'tunnels:delete': { req: { id: string }; res: SaveResult };
  'tunnels:start': { req: { id: string }; res: void };
  'tunnels:stop': { req: { id: string }; res: void };
  /** Abre um painel SFTP ou, com `panelId`, reconecta o que caiu. */
  'sftp:open': { req: { target: SshTarget; panelId: string | null }; res: { panelId: string; home: string } };
  'sftp:close': { req: { panelId: string }; res: void };
  /** O que se perde ao fechar o painel. */
  'sftp:busy': { req: { panelId: string }; res: { transfers: number; edits: string[] } };
  /** `path` null: pasta inicial; '' na coluna local do Windows: unidades. Só leitura. */
  'sftp:list': { req: { panelId: string; side: FileSide; path: string | null }; res: ListResult };
  'sftp:mkdir': { req: { panelId: string; side: FileSide; dir: string; name: string }; res: SaveResult };
  'sftp:rename': { req: { panelId: string; side: FileSide; path: string; name: string }; res: SaveResult };
  'sftp:count': { req: { panelId: string; side: FileSide; paths: string[] }; res: number };
  /** Local vai para a Lixeira; remoto é definitivo. */
  'sftp:delete': { req: { panelId: string; side: FileSide; paths: string[] }; res: SaveResult };
  'sftp:chmod': { req: { panelId: string; paths: string[]; mode: number; recursive: ChmodScope | null }; res: SaveResult };
  'sftp:start': { req: { panelId: string; direction: 'upload' | 'download'; sources: string[]; targetDir: string }; res: { queued: number; skipped: { name: string; reason: string }[] } };
  /** `answer` null cancela a transferência inteira. */
  'sftp:resolveConflict': { req: { conflictId: string; answer: { choice: ConflictChoice; applyToAll: boolean } | null }; res: void };
  /** `id` null: todas do painel. */
  'sftp:cancel': { req: { panelId: string; id: string | null }; res: void };
  'sftp:retry': { req: { panelId: string; id: string | null }; res: void };
  'sftp:clearFinished': { req: { panelId: string }; res: void };
  'sftp:edit': { req: { panelId: string; path: string }; res: SaveResult };
  'sftp:resolveEdit': {
    req: { editId: string; action: 'push' | 'overwrite' | 'beside' };
    res: { status: 'sent' | 'conflict' | 'downloaded' } | { status: 'error'; error: string };
  };
  /** Liga um painel Git ao repositório da pasta. Só lê. */
  'git:open': { req: { cwd: string }; res: GitOpenResult };
  'git:close': { req: { panelId: string }; res: void };
  /** `limit`: quantos commits, do mais novo para o mais antigo. */
  'git:snapshot': { req: { panelId: string; scope: 'all' | 'head'; limit: number }; res: GitSnapshot };
  'git:details': { req: { panelId: string; hash: string }; res: GitCommitDetails };
  'git:diff': { req: { panelId: string; target: GitDiffTarget; force: boolean; ignoreSpace: boolean }; res: GitDiff };
  /** Pesquisa, histórico de arquivo e reflog. */
  'git:query': { req: { panelId: string; query: GitQuery }; res: GitInquiryResult };
  'git:blame': { req: { panelId: string; path: string; hash: string | null }; res: GitBlame };
  /** Commits do escolhido até o atual, para reorganizar. */
  /** `direct`: compara os dois como estão, e não desde que se separaram. */
  'git:compare': { req: { panelId: string; from: string; to: string; direct: boolean }; res: GitCompare };
  'git:range': { req: { panelId: string; hash: string }; res: GitRange };
  /** Quem já fez commits no repositório (coautores possíveis). */
  'git:authors': { req: { panelId: string }; res: GitAuthor[] };
  'git:remotes': { req: { panelId: string }; res: GitRemote[] };
  /** Pull requests abertos do remoto (null: o principal), pela ferramenta do serviço (`gh` ou `az`). */
  'pulls:list': { req: { panelId: string; remote: string | null }; res: PullsView };
  'pulls:checks': { req: { panelId: string; remote: string; id: number }; res: PullChecksResult };
  'pulls:create': { req: { panelId: string; request: PullRequest }; res: PullCreated };
  /** Execuções do GitHub Actions; `branch` null: de todas. */
  'repos:recent': { req: void; res: RecentRepo[] };
  'repos:status': { req: { path: string }; res: RecentRepoStatus };
  'repos:forget': { req: { path: string }; res: RecentRepo[] };
  'files:pick': { req: void; res: string | null };
  'files:open': { req: { path: string }; res: FileOpenResult };
  'files:close': { req: { id: string }; res: void };
  'files:dirty': { req: { id: string; dirty: boolean }; res: void };
  'files:changed': { req: { id: string }; res: boolean };
  'files:save': { req: FileSaveRequest; res: FileSaveResult };
  'runs:list': { req: { panelId: string; remote: string | null; branch: string | null }; res: RunsView };
  'runs:jobs': { req: { panelId: string; remote: string; id: number }; res: RunJobsResult };
  'runs:log': { req: { panelId: string; remote: string; job: number }; res: RunLogResult };
  'runs:rerun': { req: { panelId: string; remote: string; id: number; failed: boolean }; res: RunRerunResult };
  /** O comando que `git:run` executaria e o que se perde com ele, para a confirmação. */
  'git:preview': { req: { panelId: string; action: GitAction }; res: GitPreview };
  /** Linha para escrever (sem executar) no prompt; null se não cabe numa linha com segurança. */
  'git:insertable': { req: { panelId: string; action: GitAction; shell: ShellType }; res: string | null };
  'git:run': { req: { panelId: string; action: GitAction }; res: GitRunResult };
  'git:cancel': { req: { panelId: string }; res: void };
  /** Os dois lados de um arquivo em conflito, em trechos. */
  'git:mergeRead': { req: { panelId: string; path: string }; res: MergeReadResult };
  /** Grava o resultado e marca o arquivo como resolvido, se nada mudou desde a leitura. */
  'git:mergeSave': { req: { panelId: string } & MergeSaveRequest; res: MergeSaveResult };
  /** Guarda (ou apaga, com null) o trabalho não concluído; false se não foi possível guardar. */
  'git:mergeDraft': { req: { panelId: string; path: string; draft: MergeDraft | null }; res: boolean };
  /** Arquivos novos e, se pedido, os ignorados, com o tamanho. */
  'git:cleanList': { req: { panelId: string; ignored: boolean }; res: CleanList };
  'git:init': { req: { cwd: string }; res: GitSetupResult };
  'git:clone': { req: CloneRequest; res: GitSetupResult };
  'git:cancelClone': { req: void; res: void };
  /** `start`: sem versão anterior, o commit que conta como já lançado (null: o salvo na montagem). */
  'release:view': { req: { cwd: string; start: string | null; source?: GitSource | null; branch?: string | null }; res: ReleaseViewResult };
  /** null descarta a montagem. */
  'release:save': { req: { cwd: string; draft: ReleaseDraft | null }; res: void };
  'release:check': { req: { cwd: string; request: ReleaseRequest }; res: ReleaseCheck };
  'release:start': { req: { cwd: string; request: ReleaseRequest; draft: ReleaseDraft; seen: ReleaseSeen }; res: ReleaseResult };
  /** `publish`: também a tag e o envio da release parcial montada em `head`. */
  'release:resume': { req: { cwd: string; publish: boolean; head: string | null }; res: ReleaseResult };
  /** Troca o envio direto, recusado, por um pull request. */
  'release:toPull': { req: { cwd: string; pull: ReleasePullRequest }; res: ReleaseResult };
  'release:stop': { req: { cwd: string }; res: void };
  'release:cancel': { req: { cwd: string; seen: { head: string; dirty: number } | null; merge: ReleaseMerge | null }; res: ReleaseResult };
  'release:finish': { req: { cwd: string; removeFolder: boolean }; res: ReleaseResult };
  /** Página da versão no GitHub, da release pronta e enviada deste repositório. */
  'release:page': { req: { cwd: string }; res: ReleasePageResult };
  'release:publish': { req: { cwd: string; title: string; draft: boolean; prerelease: boolean }; res: ReleasePageResult };
  'release:saveNotes': { req: { cwd: string; version: string; text: string }; res: boolean };
  'complete:paths': { req: { cwd: string; prefix: string }; res: PathEntry[] };
  /** Branches locais do repositório da pasta; vazio se o git demorar ou a pasta não for um repositório. */
  'complete:gitBranches': { req: { cwd: string }; res: string[] };
  'diagnostics:copy': { req: void; res: void };
  'diagnostics:openLog': { req: void; res: OpenResult };
  'settings:openFile': { req: void; res: OpenResult };
  'commands:save': { req: SavedCommand; res: SaveResult };
  'commands:delete': { req: { id: string }; res: SaveResult };
  'commands:renameCategory': { req: { from: string; to: string }; res: SaveResult };
  'workspaces:save': { req: Workspace; res: SaveResult };
  'workspaces:delete': { req: { id: string }; res: SaveResult };
  'projects:save': { req: Project; res: SaveResult };
  'projects:delete': { req: { id: string; linkedCommands: 'delete' | 'makeGlobal' }; res: SaveResult };
  /** Com projectId, o main passa a observar os package.json do projeto (evento project:packagesChanged). */
  'projects:analyze': { req: { root: string; projectId?: string }; res: ProjectAnalysis };
  'projects:pickFolder': { req: void; res: string | null };
  'tests:run': { req: { projectId: string; target: TestTarget; filter?: string[] }; res: { runId: string } };
  'tests:cancel': { req: { runId: string }; res: void };
  'plugins:get': { req: void; res: PluginsSnapshot };
  'plugins:reload': { req: void; res: PluginsSnapshot };
  'plugins:setEnabled': { req: { id: string; enabled: boolean }; res: SaveResult };
  'plugins:openFolder': { req: void; res: SaveResult };
  'history:list': { req: void; res: HistoryEntry[] };
  'history:create': { req: { label: string }; res: SaveResult };
  'history:restore': { req: { id: string }; res: SaveResult };
  'history:delete': { req: { id: string }; res: SaveResult };
  'ports:list': { req: void; res: ListeningPort[] };
  'ports:kill': { req: { pid: number }; res: SaveResult };
  'docker:list': { req: void; res: DockerListResult };
  'docker:action': { req: { id: string; action: DockerAction }; res: SaveResult };
  'tools:check': { req: { tool: ToolName; cwd: string }; res: ToolStatus };
  'env:reload': { req: void; res: { envGeneration: number } | { error: string } };
  'state:get': { req: void; res: UiState };
  'state:patch': { req: Partial<Omit<UiState, 'version'>>; res: void };
  'fs:statMany': { req: { paths: string[] }; res: boolean[] };
  /** useDefaultApp: abre com o programa padrão do Windows (alternativa quando o editor falha). */
  'editor:open': { req: { file: string; line?: number; column?: number; useDefaultApp?: boolean }; res: OpenResult };
  'shell:openExternal': { req: { url: string }; res: OpenResult };
  'clipboard:read': { req: void; res: string };
  'clipboard:write': { req: { text: string }; res: void };
  'notify:longCommand': {
    req: { sessionId: string; command: string; durationMs: number; exitCode?: number | null };
    res: void;
  };
  'transfer:export': { req: ExportSelection; res: { path: string } | null };
  'transfer:previewImport': { req: void; res: ImportPreview | { error: string } | null };
  'transfer:applyImport': { req: { previewId: string; decisions: ConflictDecision[] }; res: ImportResult };
  /** Keychain: só metadados e o estado dos segredos (nunca o segredo nem o id dele). */
  'keychain:get': { req: void; res: KeychainSnapshot };
  /** Escolhe um arquivo de chave privada (diálogo do sistema); null se cancelado. */
  'keychain:pickKeyFile': { req: void; res: string | null };
  'keychain:importKey': {
    req: { name: string; source: { kind: 'file'; path: string; mode: 'copy' | 'reference' } | { kind: 'text'; text: string }; passphrase?: string; savePassphrase: boolean };
    res: KeychainResult<{ keyId: string }>;
  };
  'keychain:generateKey': {
    req: { name: string; type: 'ed25519' | 'rsa'; comment?: string; passphrase?: string; savePassphrase: boolean };
    res: KeychainResult<{ keyId: string }>;
  };
  'keychain:renameKey': { req: { keyId: string; name: string }; res: SaveResult };
  'keychain:setKeyPassphrase': { req: { keyId: string; passphrase: string | null }; res: SaveResult };
  'keychain:saveIdentity': {
    req: { id?: string; name: string; username: string; keyId: string | null; password: SecretChange };
    res: KeychainResult<{ identityId: string }>;
  };
  'keychain:usage': { req: { kind: 'key' | 'identity'; id: string }; res: KeychainUsage };
  'keychain:delete': { req: { kind: 'key' | 'identity'; id: string }; res: SaveResult };
  'keychain:copyPublicKey': { req: { keyId: string }; res: SaveResult };
  /** Grava a chave num arquivo escolhido no diálogo; null se cancelado. */
  'keychain:exportKey': { req: { keyId: string; which: 'private' | 'public' }; res: SaveResult | null };
  'knownHosts:list': { req: void; res: KnownHostView[] };
  'knownHosts:delete': { req: { index: number }; res: SaveResult };
  /** Importa o ~/.ssh/known_hosts do usuário. */
  'knownHosts:importOpenSsh': { req: void; res: { ok: true; added: number; ignored: number } | { ok: false; error: string } };
  /** Hosts e grupos (a lista vem no snapshot da configuração, em `hosts`). */
  'hosts:save': { req: Host; res: SaveResult & { hostId?: string } };
  'hosts:duplicate': { req: { hostId: string }; res: SaveResult & { hostId?: string } };
  'hosts:delete': { req: { hostId: string }; res: SaveResult };
  /** Hosts e grupos que usam o host como salto (para avisar antes de excluir). */
  'hosts:jumpUsers': { req: { hostId: string }; res: string[] };
  'hosts:saveGroup': { req: HostGroup; res: SaveResult & { groupId?: string } };
  'hosts:groupContents': { req: { groupId: string }; res: { hosts: number; groups: number } };
  'hosts:deleteGroup': { req: { groupId: string; contents: 'moveUp' | 'deleteHosts' }; res: SaveResult };
  /** Prévia da importação do ~/.ssh/config (aplicada com transfer:applyImport). */
  'transfer:previewOpenSsh': { req: void; res: ImportPreview | { error: string } };
  /** Abre uma aba SSH: a sessão existe na hora; as etapas chegam por `ssh:state` e os dados por `pty:data`. */
  'ssh:connect': { req: { target: SshTarget; cols: number; rows: number }; res: { sessionId: string; label: string } };
  'ssh:reconnect': { req: { sessionId: string; cols: number; rows: number }; res: { sessionId: string; label: string } };
  /** Resposta a um `ssh:prompt`; false se a pergunta já não existe (respondida, expirada ou cancelada). */
  'ssh:answer': { req: { promptId: string; answer: SshAnswer }; res: boolean };
  'ssh:state': { req: { sessionId: string }; res: SshSessionState | null };
}

/** Fire-and-forget renderer → main (baixa latência). */
export interface SendMap {
  'pty:write': { sessionId: string; data: string };
  'pty:resize': { sessionId: string; cols: number; rows: number };
  'pty:ack': { sessionId: string; bytes: number };
  'session:state': {
    sessionId: string;
    cwd?: string;
    commandRunning?: boolean;
    lastExitCode?: number | null;
    commandFinished?: boolean;
  };
  'session:activate': { sessionId: string | null };
  /** Erro da janela, gravado no log local. */
  'log:error': { source: string; message: string };
}

/** Eventos main → renderer. */
export interface EventMap {
  'pty:data': { sessionId: string; data: string };
  'pty:exit': { sessionId: string; exitCode: number };
  'config:changed': ConfigSnapshot;
  'profiles:changed': ShellProfile[];
  'status:changed': { sessionId: string; status: StatusInfo };
  'project:packagesChanged': { projectId: string; packages: NodePackage[] };
  'env:changed': { envGeneration: number };
  'notification:clicked': { sessionId: string };
  'tests:output': { runId: string; data: string };
  'plugins:changed': PluginsSnapshot;
  'update:changed': UpdateStatus;
  'tests:finished': { runId: string; result: TestRunResult | null; error: string | null; cancelled: boolean };
  'keychain:changed': KeychainSnapshot;
  'ssh:prompt': SshPromptEvent;
  /** A pergunta foi respondida, expirou ou foi cancelada pelo main: o diálogo fecha. */
  'ssh:promptClosed': { promptId: string };
  'ssh:state': SshSessionState;
  'tunnels:changed': TunnelState[];
  'sftp:state': SftpState;
  /** Só os itens que mudaram, a cada 250 ms. */
  'sftp:transfer': TransferItem[];
  'sftp:conflict': SftpConflict;
  'sftp:editChanged': SftpEditChange;
  /** O repositório mudou (pelo app ou por fora): o painel relê. */
  'git:changed': { panelId: string };
  'git:fetched': { panelId: string; result: AutoFetchResult };
  'git:cloneProgress': { line: string };
  'release:progress': { root: string; run: ReleaseRunView };
}

export type InvokeChannel = keyof InvokeMap;
export type SendChannel = keyof SendMap;
export type EventChannel = keyof EventMap;
export type InvokeReq<K extends InvokeChannel> = InvokeMap[K]['req'];
export type InvokeRes<K extends InvokeChannel> = InvokeMap[K]['res'];

/** Erro tipado devolvido pelo main quando a requisição é rejeitada. */
export interface IpcError {
  code: 'invalid-args' | 'not-found' | 'failed';
  message: string;
}

/** API exposta em window.gunslinger pelo preload. */
export interface GunslingerApi {
  /** Caminho de um arquivo solto na janela (arrastado do Explorer). */
  pathForFile(file: File): string;
  invoke<K extends InvokeChannel>(channel: K, ...req: InvokeReq<K> extends void ? [] : [InvokeReq<K>]): Promise<InvokeRes<K>>;
  send<K extends SendChannel>(channel: K, payload: SendMap[K]): void;
  on<K extends EventChannel>(channel: K, listener: (payload: EventMap[K]) => void): () => void;
}
