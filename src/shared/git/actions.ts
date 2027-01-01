import type { ShellType } from '../model';
import type { IgnoreRule } from './ignore';
import { SEQUENCE_EDITOR, type RewriteGroup } from './rewrite';
import { parseTyped } from './typed';
import type { GitCommit, GitOngoing, GitUndo } from './types';

/** Branch usada numa junção. */
export interface GitSource {
  kind: 'branch' | 'remote';
  name: string;
}

/** Operações que o renderer pode pedir. Os argumentos do Git são montados só no main, por `planAction`. */
export type GitAction =
  | { type: 'stage' | 'unstage' | 'discard' | 'trash'; paths: string[] }
  /** Acrescenta uma linha ao `.gitignore` da raiz. */
  | { type: 'ignore'; path: string; rule: IgnoreRule }
  | { type: 'commit'; message: string }
  /** `remote`: branch remota, que ganha uma local correspondente. */
  | { type: 'switch'; branch: string; remote: boolean }
  /** `start` null: a partir do commit atual. */
  | { type: 'createBranch'; name: string; start: string | null; checkout: boolean }
  | { type: 'fetch' }
  | { type: 'pull'; mode: 'ff' | 'merge' | 'rebase' }
  /** `setUpstream`: remoto em que a branch será criada. */
  | { type: 'push'; setUpstream: string | null }
  /** Trecho `hunk` do diff identificado por `diffId`: se o arquivo mudou, nada é aplicado. `lines`: só estas linhas dele. */
  | { type: 'stageHunk' | 'unstageHunk' | 'discardHunk'; path: string; hunk: number; diffId: string; lines?: number[] }
  /** `head`: o commit que será refeito. */
  | { type: 'amend'; message: string; head: string }
  | { type: 'renameBranch'; from: string; to: string }
  /** `hash`: o que a pessoa viu ao confirmar; se a branch ou tag mudou, nada é excluído. */
  | { type: 'deleteBranch'; name: string; hash: string }
  | { type: 'deleteRemoteBranch'; remote: string; name: string; hash: string }
  /** `message` null: tag simples, sem mensagem. */
  | { type: 'createTag'; name: string; start: string; message: string | null }
  | { type: 'pushTag'; name: string; remote: string }
  | { type: 'deleteTag'; name: string; hash: string }
  | { type: 'addRemote' | 'setRemoteUrl'; name: string; url: string }
  | { type: 'renameRemote'; from: string; to: string }
  | { type: 'removeRemote'; name: string }
  /** `untracked`: guarda também os arquivos novos. */
  | { type: 'stashPush'; message: string; untracked: boolean }
  /** Pelo hash: os números (`stash@{n}`) mudam a cada inclusão. */
  | { type: 'stashApply' | 'stashPop' | 'stashDrop'; hash: string }
  /** `ours` e `theirs` do Git; `remove`: esse lado excluiu o arquivo. */
  | { type: 'takeSide'; path: string; side: 'ours' | 'theirs'; remove: boolean }
  /** Vários de uma vez; todos precisam existir nesse lado. */
  | { type: 'takeSides'; paths: string[]; side: 'ours' | 'theirs' }
  | { type: 'markResolved'; paths: string[] }
  /** Volta a deixar em conflito um arquivo já resolvido. */
  | { type: 'redoConflict'; path: string }
  | { type: 'continueOp' | 'skipOp' | 'abortOp'; op: GitOngoing }
  /** `into` e `branch`: a branch que muda, que precisa ser a atual. Os hashes são os que a pessoa viu. */
  | { type: 'merge'; into: string; intoHash: string; source: GitSource; hash: string }
  | { type: 'rebase'; branch: string; branchHash: string; onto: GitSource; hash: string }
  | { type: 'reset'; mode: 'soft' | 'mixed' | 'hard'; branch: string; head: string; hash: string }
  /** `mainline`: em um merge, o pai (a partir de 1) em relação ao qual vale a mudança. */
  | { type: 'revert' | 'cherryPick'; commits: string[]; mainline: number | null }
  /** Rebase interativo de tudo depois de `base` (null: desde o primeiro commit), do mais antigo ao mais novo. */
  | { type: 'rewrite'; branch: string; head: string; base: string | null; groups: RewriteGroup[]; drop: string[] }
  | ({ type: 'undo' } & GitUndo)
  /** Só substitui `name` no remoto se ele ainda estiver em `hash`. */
  | { type: 'pushForce'; branch: string; remote: string; name: string; hash: string }
  /** `start` null: a branch já existe. */
  | { type: 'addWorktree'; path: string; branch: string; start: string | null }
  /** `state`: as alterações que a pessoa aceitou perder; null se não havia nenhuma. */
  | { type: 'removeWorktree'; path: string; state: string | null }
  | { type: 'updateSubmodules'; paths: string[] }
  | { type: 'bisectStart'; bad: string; good: string }
  | { type: 'bisectMark'; as: 'good' | 'bad' | 'skip'; hash: string }
  | { type: 'bisectReset' }
  /** Arquivos novos e ignorados. */
  | { type: 'clean'; paths: string[] }
  /** Digitado pela pessoa. `confirmed`: ela viu o que se perde. */
  | { type: 'typed'; text: string; confirmed: boolean };

export type GitHunkAction = Extract<GitAction, { diffId: string }>;
export const isHunkAction = (action: GitAction): action is GitHunkAction => 'diffId' in action;

export interface GitPlan {
  args: string[];
  input?: string | Uint8Array;
  /** Como a pessoa digitaria; difere de `args` só em como os caminhos e a mensagem são passados. */
  display: string[];
  /** O equivalente para digitar, quando o comando executado só funciona com a entrada montada pelo app. */
  insert?: string[];
  env?: Record<string, string>;
  /** Segundo comando, executado se o primeiro der certo. */
  then?: Pick<GitPlan, 'args' | 'input' | 'display'>;
  kind: 'local' | 'network' | 'commit';
}

export interface GitPreview {
  /** null: não é um comando do Git (vai para a Lixeira). */
  command: string | null;
  /** O conteúdo não pode ser recuperado. */
  permanent: boolean;
  /** Comando que a linha de comando recebe, se for diferente. */
  insert?: string;
  /** Excluir branch ou tag: commits que não ficariam em nenhuma outra. */
  lost?: number;
  /** Comando digitado: o que se perde. */
  risk?: string;
  /** Commits que seriam refeitos ou deixariam a branch já estão em algum remoto. */
  pushed?: boolean;
  /** Merge e rebase: commits só da branch que muda e só da outra. */
  compare?: { own: number; other: number };
  /** Merge, rebase e pull: arquivos que devem dar conflito; null se não dá para saber. */
  conflicts?: string[] | null;
  /** Rebase: merges entre os commits refeitos (eles são desmontados). */
  merges?: number;
  /** Reset e push forçado: commits que saem, do mais novo ao mais antigo (cortados), e quantos entram. */
  leaving?: { count: number; commits: GitCommit[]; gained: number };
  /** Reset que descarta: arquivos cujas alterações não commitadas se perdem. */
  losing?: { files: string[]; untracked: boolean };
  /** Push forçado: o que sai do remoto já esteve nesta branch, ou seja, foi reescrito aqui. */
  rewritten?: boolean;
  /** Marcar como resolvido: arquivos que ainda têm marcadores de conflito. */
  markers?: string[];
  /** Remover worktree: o que sai com a pasta. `lost`: commits que só ela alcança. */
  worktree?: { state: string | null; files: string[]; ignored: number; lost: number };
}

const OPS: Record<GitOngoing, string> = { merge: 'merge', rebase: 'rebase', cherryPick: 'cherry-pick', revert: 'revert' };
/** Nome completo: uma tag com o mesmo nome não é confundida com a branch. */
export const sourceRef = ({ kind, name }: GitSource): string => `refs/${kind === 'remote' ? 'remotes' : 'heads'}/${name}`;
/** A mensagem que o Git escreveria com o nome curto. */
export const mergeMessage = ({ source, into }: { source: GitSource; into: string }): string =>
  `Merge ${source.kind === 'remote' ? 'remote-tracking ' : ''}branch '${source.name}'${into === 'main' || into === 'master' ? '' : ` into ${into}`}`;
const PATHS_IN_DISPLAY = 3;
/** Os bytes do trecho entram como estão, seja qual for a configuração de espaços do usuário. */
const APPLY = ['-c', 'apply.ignoreWhitespace=no', 'apply', '--whitespace=nowarn'];

/** Problema do nome de uma branch nova (as regras completas são conferidas pelo Git), ou null. */
export function branchNameProblem(name: string): string | null {
  if (!name) return 'Informe o nome da branch.';
  if (name.startsWith('-')) return 'O nome não pode começar com hífen.';
  // eslint-disable-next-line no-control-regex
  if (/[\s~^:?*[\\\x00-\x1f\x7f]/.test(name)) return 'O nome não pode ter espaços nem os caracteres ~ ^ : ? * [ \\';
  if (/\.\.|@\{|\/\/|^\/|\/$|\.$|(^|\/)\.|\.lock(\/|$)/.test(name) || name === '@' || name === 'HEAD') return 'O Git não aceita esse nome de branch.';
  return null;
}

/** Problema do nome de um remoto, ou null. */
export function remoteNameProblem(name: string): string | null {
  if (!name) return 'Informe o nome do remoto.';
  return /^[\p{L}\p{N}_][\p{L}\p{N}_.-]*$/u.test(name) && !/\.\.|\.lock$|\.$/.test(name) ? null : 'Use só letras, números, ponto, hífen e sublinhado no nome.';
}

/** Problema do endereço de um remoto, ou null. */
export function remoteUrlProblem(url: string): string | null {
  if (!url.trim()) return 'Informe o endereço.';
  if (url.startsWith('-')) return 'O endereço não pode começar com hífen.';
  // eslint-disable-next-line no-control-regex
  if (/[\x00-\x1f\x7f]/.test(url)) return 'O endereço tem caracteres inválidos.';
  // O painel recebe o endereço com a credencial escondida: gravá-lo assim a apagaria.
  if (url.includes('***@')) return 'A credencial deste endereço está escondida. Digite o endereço completo.';
  return null;
}

/** `origin/feat/x` → remoto e branch (o nome do remoto também pode ter barras). */
export function splitRemoteBranch(ref: string, remotes: readonly string[]): { remote: string; name: string } | null {
  const remote = [...remotes].sort((a, b) => b.length - a.length).find((r) => ref.startsWith(`${r}/`));
  return remote ? { remote, name: ref.slice(remote.length + 1) } : null;
}

/** Argumentos do Git para a operação. `trash` não tem comando: os arquivos vão para a Lixeira. */
export function planAction(action: GitAction, branch: string | null, stash = 'stash@{?}'): GitPlan {
  const withPaths = (command: string[], paths: string[]): GitPlan => ({
    // Pela entrada padrão: a linha de comando do Windows tem limite, e `*` ou `-f` são só nomes de arquivo.
    args: ['--literal-pathspecs', ...command, '--pathspec-from-file=-', '--pathspec-file-nul'],
    input: paths.join('\0'),
    display: [...command, '--', ...paths.slice(0, PATHS_IN_DISPLAY), ...(paths.length > PATHS_IN_DISPLAY ? [`… (+${paths.length - PATHS_IN_DISPLAY})`] : [])],
    kind: 'local',
  });
  const plain = (args: string[], kind: GitPlan['kind'] = 'local'): GitPlan => ({ args, display: args, kind });
  switch (action.type) {
    case 'stage':
      return withPaths(['add'], action.paths);
    case 'unstage':
      return withPaths(['reset', '-q'], action.paths);
    case 'discard':
      return withPaths(['restore'], action.paths);
    case 'trash':
      // Só no WSL, que não tem Lixeira.
      return { args: ['--literal-pathspecs', 'clean', '-f', '-q', '--', ...action.paths], display: ['clean', '-f', '--', ...action.paths], kind: 'local' };
    case 'ignore':
      // O app escreve no `.gitignore`: não há comando.
      return plain([]);
    case 'commit':
      return { args: ['commit', '-F', '-'], input: action.message, display: ['commit', '-m', action.message], kind: 'commit' };
    case 'switch':
      return plain(action.remote ? ['switch', '--track', action.branch] : ['switch', '--no-guess', action.branch]);
    case 'createBranch':
      return plain([...(action.checkout ? ['switch', '--no-track', '-c'] : ['branch', '--no-track']), action.name, ...(action.start ? [action.start] : [])]);
    case 'fetch':
      return plain(['fetch', '--all'], 'network');
    case 'pull':
      return plain(['pull', ...{ ff: ['--ff-only'], merge: ['--no-rebase', '--ff', '--no-edit'], rebase: ['--rebase'] }[action.mode]], 'network');
    case 'push':
      return {
        ...plain(['push', ...(action.setUpstream ? ['-u', action.setUpstream, branch ?? 'HEAD'] : [])], 'network'),
        // Só para reconhecer a recusa; o resultado é o mesmo.
        args: ['push', '--porcelain', ...(action.setUpstream ? ['-u', action.setUpstream, branch ?? 'HEAD'] : [])],
      };
    case 'stageHunk':
      return { args: [...APPLY, '--cached', '-'], display: ['apply', '--cached', '-'], insert: ['add', '-p', '--', action.path], kind: 'local' };
    case 'unstageHunk':
      return { args: [...APPLY, '--cached', '--reverse', '-'], display: ['apply', '--cached', '--reverse', '-'], insert: ['reset', '-p', '--', action.path], kind: 'local' };
    case 'discardHunk':
      return { args: [...APPLY, '--reverse', '-'], display: ['apply', '--reverse', '-'], insert: ['restore', '-p', '--', action.path], kind: 'local' };
    case 'amend':
      return { args: ['commit', '--amend', '-F', '-'], input: action.message, display: ['commit', '--amend', '-m', action.message], kind: 'commit' };
    case 'renameBranch':
      return plain(['branch', '-m', action.from, action.to]);
    case 'deleteBranch':
      // `-D`: a confirmação já disse o que se perde, por um critério melhor que o do `-d` (que olha só a branch atual).
      return plain(['branch', '-D', action.name]);
    case 'deleteRemoteBranch': {
      const ref = `refs/heads/${action.name}`;
      return {
        // Só exclui se o remoto ainda estiver no commit que a pessoa viu.
        args: ['push', '--porcelain', `--force-with-lease=${ref}:${action.hash}`, action.remote, `:${ref}`],
        display: ['push', action.remote, '--delete', action.name],
        kind: 'network',
      };
    }
    case 'createTag':
      if (action.message === null) return { args: ['tag', '--no-sign', action.name, action.start], display: ['tag', action.name, action.start], kind: 'local' };
      return { args: ['tag', '-a', '-F', '-', action.name, action.start], input: action.message, display: ['tag', '-a', '-m', action.message, action.name, action.start], kind: 'commit' };
    case 'pushTag':
      return { args: ['push', '--porcelain', action.remote, `refs/tags/${action.name}`], display: ['push', action.remote, `refs/tags/${action.name}`], kind: 'network' };
    case 'deleteTag':
      return plain(['tag', '-d', action.name]);
    case 'addRemote':
      return plain(['remote', 'add', action.name, action.url]);
    case 'setRemoteUrl':
      return plain(['remote', 'set-url', action.name, action.url]);
    case 'renameRemote':
      return plain(['remote', 'rename', action.from, action.to]);
    case 'removeRemote':
      return plain(['remote', 'remove', action.name]);
    case 'stashPush': {
      const message = action.message.trim();
      return plain(['stash', 'push', ...(action.untracked ? ['--include-untracked'] : []), ...(message ? ['-m', message] : [])]);
    }
    case 'stashApply':
      return plain(['stash', 'apply', stash]);
    case 'stashPop':
      return plain(['stash', 'pop', stash]);
    case 'stashDrop':
      return plain(['stash', 'drop', stash]);
    case 'takeSide':
      if (action.remove) return { args: ['--literal-pathspecs', 'rm', '-q', '--', action.path], display: ['rm', '--', action.path], kind: 'local' };
      return {
        args: ['--literal-pathspecs', 'checkout', `--${action.side}`, '--', action.path],
        display: ['checkout', `--${action.side}`, '--', action.path],
        then: withPaths(['add'], [action.path]),
        kind: 'local',
      };
    case 'takeSides':
      return { ...withPaths(['checkout', `--${action.side}`], action.paths), then: withPaths(['add'], action.paths) };
    case 'redoConflict':
      return { args: ['--literal-pathspecs', 'checkout', '--merge', '--', action.path], display: ['checkout', '--merge', '--', action.path], kind: 'local' };
    case 'markResolved':
      return withPaths(['add'], action.paths);
    case 'continueOp':
      return plain([OPS[action.op], '--continue'], 'commit');
    case 'skipOp':
      return plain([OPS[action.op], '--skip'], 'commit');
    case 'abortOp':
      return plain([OPS[action.op], '--abort']);
    case 'merge':
      // `--ff`: o resultado é o que o desenho da confirmação mostrou.
      return { args: ['merge', '--ff', '--no-edit', '-m', mergeMessage(action), sourceRef(action.source)], display: ['merge', '--ff', '--no-edit', action.source.name], kind: 'commit' };
    case 'rebase':
      return { args: ['rebase', sourceRef(action.onto)], display: ['rebase', action.onto.name], kind: 'commit' };
    case 'reset':
      return plain(['reset', `--${action.mode}`, ...(action.mode === 'soft' ? [] : ['-q']), action.hash]);
    case 'revert':
    case 'cherryPick':
      return plain([action.type === 'revert' ? 'revert' : 'cherry-pick', ...(action.type === 'revert' ? ['--no-edit'] : []), ...(action.mainline ? ['-m', String(action.mainline)] : []), ...action.commits], 'commit');
    case 'rewrite': {
      const base = action.base ?? '--root';
      // Um passo que falha (um hook, por exemplo) é repetido ao continuar, em vez de ser pulado.
      return { args: ['rebase', '-i', '--no-autosquash', '--reschedule-failed-exec', base], display: ['rebase', '-i', base], env: { GIT_SEQUENCE_EDITOR: SEQUENCE_EDITOR }, kind: 'commit' };
    }
    case 'undo':
      return plain(['reset', `--${action.mode}`, ...(action.mode === 'mixed' ? ['-q'] : []), action.to]);
    case 'pushForce': {
      const rest = [`--force-with-lease=refs/heads/${action.name}:${action.hash}`, action.remote, `refs/heads/${action.branch}:refs/heads/${action.name}`];
      return { args: ['push', '--porcelain', ...rest], display: ['push', ...rest], kind: 'network' };
    }
    case 'addWorktree':
      return plain(['worktree', 'add', ...(action.start ? ['--no-track', '-b', action.branch, action.path, action.start] : [action.path, action.branch])], 'commit');
    case 'removeWorktree':
      return plain(['worktree', 'remove', ...(action.state ? ['--force'] : []), action.path]);
    case 'updateSubmodules':
      return { args: ['--literal-pathspecs', 'submodule', 'update', '--init', '--recursive', '--', ...action.paths], display: ['submodule', 'update', '--init', '--recursive', '--', ...action.paths], kind: 'network' };
    case 'bisectStart':
      return plain(['bisect', 'start', action.bad, action.good, '--']);
    case 'bisectMark':
      return plain(['bisect', action.as, action.hash]);
    case 'bisectReset':
      return plain(['bisect', 'reset']);
    case 'typed': {
      const typed = parseTyped(action.text);
      if (!typed.ok) throw new Error(typed.problem);
      return plain(typed.command.args, typed.command.kind);
    }
    case 'clean':
      // Só no WSL, que não tem Lixeira.
      return { args: ['--literal-pathspecs', 'clean', '-f', '-d', '-x', '-q', '--', ...action.paths], display: ['clean', '-f', '-d', '-x', '--', ...action.paths], kind: 'local' };
  }
}

/** Esconde usuário e senha de endereços (`https://user:token@servidor`). */
// O limite no começo mantém o tempo linear num texto longo sem espaços.
export const maskCredentials = (text: string): string => text.replace(/([a-z][a-z0-9+.-]{0,20}:\/\/)[^\s/@'"]+@/gi, '$1***@');

/** `~` só é especial no começo (a pasta do usuário). */
const SAFE = /^[\w@%+=:,./-][\w@%+=:,./~-]*$/;

function quote(arg: string, shell: ShellType | null): string {
  if (SAFE.test(arg)) return arg;
  if (shell === 'powershell' || shell === 'pwsh') return `'${arg.replace(/'/g, "''")}'`;
  if (shell === 'cmd' || shell === null) return `"${arg.replace(/"/g, '\\"')}"`;
  if (shell === 'fish') return `'${arg.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`;
  return `'${arg.replace(/'/g, `'\\''`)}'`;
}

/** Linha de comando para mostrar ou, com o shell do terminal, para inserir. */
export const formatCommand = (display: readonly string[], shell: ShellType | null = null): string => maskCredentials(['git', ...display.map((a) => quote(a, shell))].join(' '));

/**
 * Comando para escrever no prompt, ou null se não dá para representá-lo numa linha com segurança:
 * uma quebra de linha executaria o texto, e o CMD expande `%` mesmo entre aspas.
 */
export function insertableCommand(plan: GitPlan, shell: ShellType): string | null {
  if (plan.then) return null;
  const display = plan.insert ?? plan.display;
  // A credencial apareceria como `***`, e o comando gravaria isso.
  if (display.some((a) => maskCredentials(a) !== a)) return null;
  // eslint-disable-next-line no-control-regex
  if (display.some((a) => /[\x00-\x1f\x7f]/.test(a) || a.startsWith('… (+'))) return null;
  if (shell === 'cmd' && display.some((a) => /[%"!]/.test(a))) return null;
  // Shell personalizado: não se sabe como ele trata aspas. O PowerShell antigo perde as aspas duplas ao chamar programas.
  if (shell === 'custom' && display.some((a) => !SAFE.test(a))) return null;
  if (shell === 'powershell' && display.some((a) => a.includes('"'))) return null;
  // `--literal-pathspecs`: um arquivo chamado `*` não pode virar um padrão.
  const literal = plan.args[0] === '--literal-pathspecs' || plan.insert ? ['--literal-pathspecs'] : [];
  return formatCommand([...literal, ...display], shell);
}
