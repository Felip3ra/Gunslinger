import type { GitUndo } from './types';

export const MAX_TYPED = 4000;

export interface TypedCommand {
  /** Depois de `git`. */
  args: string[];
  kind: 'local' | 'network' | 'commit';
  /** O que se perde, para confirmar antes; null se nada se perde. */
  risk: string | null;
  /** `git checkout x`: se for um arquivo, e não uma branch, as alterações dele se perdem. */
  maybeFile: string | null;
  undo: Pick<GitUndo, 'of' | 'mode'> | null;
}
/** `terminal`: o comando existe, mas precisa de um terminal. */
export type TypedResult = { ok: true; command: TypedCommand } | { ok: false; problem: string; terminal: boolean };

const READ = 'annotate blame cat-file check-attr check-ignore cherry count-objects describe diff diff-files diff-index diff-tree for-each-ref fsck grep log ls-files ls-remote ls-tree merge-base merge-tree name-rev range-diff rev-list rev-parse shortlog show show-branch show-ref status var verify-commit verify-tag version whatchanged';
const WRITE = 'add am apply archive bisect branch bundle checkout cherry-pick clean clone commit config fetch format-patch gc init lfs maintenance merge mv notes pull push rebase reflog remote repack rerere reset restore revert rm sparse-checkout stash submodule switch tag worktree';
/** Mexem direto no que o Git guarda: sempre com confirmação. */
const LOW_LEVEL = 'checkout-index prune read-tree replace symbolic-ref update-index update-ref';
const TERMINAL = 'citool credential daemon difftool fast-import fast-export filter-branch gui help instaweb mergetool send-email shell svn p4';
const set = (words: string): ReadonlySet<string> => new Set(words.split(' '));
const [read, write, lowLevel, terminal] = [READ, WRITE, LOW_LEVEL, TERMINAL].map(set) as [ReadonlySet<string>, ReadonlySet<string>, ReadonlySet<string>, ReadonlySet<string>];
const NETWORK = set('clone fetch lfs ls-remote pull push remote submodule');
/** Podem rodar hooks ou demorar. */
const LONG = set('am cherry-pick commit fsck gc maintenance merge rebase repack revert tag');
/** Opções que recebem um valor logo depois: o que vem nelas não é opção nem arquivo. */
const VALUED = set('-m -F -C -c --message --file --author --date --reuse-message --reedit-message --fixup --squash -b -B --orphan -s --source -n --max-count -S -G --grep -X --strategy-option --strategy --onto -u --set-upstream-to');

const LOSES_FILES = 'As alterações que ainda não estão em um commit se perdem, e não dá para recuperá-las.';
const LOSES_RESOLUTION = 'A operação em andamento é cancelada, com o que já foi resolvido nos conflitos.';

/** Separa como um shell faria com texto simples; null com aspas sem par ou algo que só um shell entende. */
export function splitTyped(text: string): string[] | null {
  const words: string[] = [];
  let word: string | null = null;
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!;
    if (c === '"' || c === "'") {
      let end = i + 1;
      let inner = '';
      while (end < text.length && text[end] !== c) {
        if (c === '"' && text[end] === '\\' && text[end + 1] === '"') end++;
        inner += text[end++];
      }
      if (end >= text.length) return null;
      word = (word ?? '') + inner;
      i = end;
    } else if (/\s/.test(c)) {
      if (word !== null) words.push(word);
      word = null;
    } else if (/[|&;<>`]/.test(c) || (c === '$' && /[({\w]/.test(text[i + 1] ?? ''))) return null;
    else word = (word ?? '') + c;
  }
  if (word !== null) words.push(word);
  return words;
}

class Options {
  readonly flags: string[] = [];
  readonly names: string[] = [];
  readonly separated: boolean;
  constructor(command: string, args: readonly string[]) {
    const end = args.indexOf('--');
    this.separated = end >= 0;
    const before = end >= 0 ? args.slice(0, end) : args;
    for (let i = 0; i < before.length; i++) {
      const a = before[i]!;
      if (a.startsWith('-') && a !== '-') {
        this.flags.push(a);
        // `commit -s -m x`: o que vem depois do `-s` é outra opção, e não o valor dele.
        const text = (command === 'commit' || command === 'tag') && (a === '-m' || a === '--message');
        if (VALUED.has(a) && (text || !before[i + 1]?.startsWith('-'))) i++;
      } else this.names.push(a);
    }
    if (end >= 0) this.names.push(...args.slice(end + 1));
  }
  /** O Git aceita as opções longas abreviadas (`--har`). */
  long(...names: string[]): boolean {
    return this.flags.some((f) => {
      const name = f.split('=')[0]!;
      return name.length > 2 && names.some((n) => `--${n}`.startsWith(name));
    });
  }
  /** Letra num grupo curto (`-fd`); depois de uma que recebe texto, o resto é o texto dela. */
  short(letters: string, valued = ''): boolean {
    return this.flags.some((f) => {
      if (f.startsWith('--')) return false;
      for (const c of f.slice(1)) {
        if (letters.includes(c)) return true;
        if (valued.includes(c)) return false;
      }
      return false;
    });
  }
}

function terminalOnly(name: string, sub: string | undefined, o: Options): string | null {
  const interactive = 'Este comando faz perguntas enquanto roda.';
  const editor = 'Este comando abre um editor.';
  const program = 'Este comando roda outro programa.';
  if (o.long('interactive') || (['rebase', 'clean', 'add'].includes(name) && o.short('i'))) return interactive;
  if ((['add', 'checkout', 'commit', 'reset', 'restore', 'stash'].includes(name) && (o.long('patch') || o.short('p', 'mFCctbB'))) || (name === 'add' && (o.long('edit') || o.short('e')))) return interactive;
  if (['config', 'branch', 'notes'].includes(name) && (o.long('edit', 'edit-description') || (name === 'config' && (o.short('e') || sub === 'edit')) || (name === 'notes' && sub === 'edit'))) return editor;
  if (o.long('exec', 'upload-pack', 'receive-pack', 'ext-diff', 'open-files-in-pager') || (name === 'rebase' && o.short('x', 'Xs')) || (name === 'grep' && o.short('O'))) return program;
  if ((name === 'submodule' && sub === 'foreach') || (name === 'bisect' && (sub === 'run' || sub === 'view' || sub === 'visualize'))) return program;
  return null;
}

function riskOf(name: string, sub: string | undefined, o: Options): string | null {
  const forced = o.long('force') || o.short('f');
  switch (name) {
    case 'reset':
      return o.long('hard', 'merge') ? LOSES_FILES : null;
    case 'clean':
      return o.long('dry-run') || o.short('n') ? null : 'Os arquivos novos são apagados de vez, sem passar pela Lixeira.';
    case 'restore':
      return (o.long('staged') || o.short('S')) && !(o.long('worktree') || o.short('W')) ? null : 'As alterações destes arquivos que ainda não estão em um commit se perdem, e não dá para recuperá-las.';
    case 'checkout':
      if (forced || o.long('ours', 'theirs', 'merge', 'pathspec-from-file') || o.short('m') || o.separated) return LOSES_FILES;
      if (o.short('B')) return 'Se a branch já existir, ela passa a apontar para outro commit, e os commits só dela deixam de aparecer.';
      return !o.long('orphan', 'detach', 'track') && !o.short('bdt') && o.names.length > 1 ? LOSES_FILES : null;
    case 'switch':
      if (forced || o.long('discard-changes')) return LOSES_FILES;
      return o.long('force-create') || o.short('C') ? 'Se a branch já existir, ela passa a apontar para outro commit, e os commits só dela deixam de aparecer.' : null;
    case 'push':
      if (forced || o.long('force-with-lease', 'force-if-includes', 'mirror') || o.names.some((n) => n.startsWith('+'))) return 'A branch no remoto é substituída pela sua. Commits que só existem lá saem dela, para todos que usam o repositório.';
      return o.long('delete', 'prune') || o.short('d') || o.names.some((n) => n.startsWith(':')) ? 'O que for indicado é excluído do remoto, para todos que usam o repositório.' : null;
    case 'branch':
      if (o.short('D') || (forced && (o.long('delete') || o.short('d')))) return 'A branch é excluída mesmo que tenha commits que não estão em nenhuma outra.';
      return forced || o.short('MC') ? 'Se a branch já existir, ela é substituída, e os commits só dela deixam de aparecer.' : null;
    case 'tag':
      return o.long('delete') || o.short('d', 'mFu') || o.long('force') || o.short('f', 'mFu') ? 'A tag é excluída ou passa a apontar para outro commit.' : null;
    case 'stash':
      return sub === 'drop' || sub === 'clear' ? 'As alterações guardadas no stash são apagadas.' : null;
    case 'reflog':
      return sub === 'expire' || sub === 'delete' ? 'O registro que permite recuperar commits perdidos é apagado.' : null;
    case 'gc':
      return o.long('prune') ? 'Commits que não estão em nenhuma branch são apagados de vez.' : null;
    case 'remote':
      return sub === 'remove' || sub === 'rm' ? 'O remoto e as branches dele saem deste repositório.' : null;
    case 'worktree':
      return sub === 'remove' && forced ? 'A pasta da worktree é apagada, com o que não estiver em um commit.' : null;
    case 'rm':
      return forced ? LOSES_FILES : null;
    case 'merge':
    case 'rebase':
    case 'cherry-pick':
    case 'revert':
    case 'am':
      return o.long('abort', 'quit', 'skip') ? LOSES_RESOLUTION : null;
    case 'bisect':
    case 'add':
    case 'config':
      return null;
    default:
      return forced ? 'Com esta opção, o Git substitui o que já existe sem perguntar.' : null;
  }
}

function undoOf(name: string, o: Options): TypedCommand['undo'] {
  switch (name) {
    case 'reset':
      return { of: 'reset', mode: o.long('soft') ? 'soft' : o.long('hard', 'keep', 'merge') ? 'keep' : 'mixed' };
    case 'merge':
    case 'rebase':
    case 'revert':
    case 'pull':
      return { of: name, mode: 'keep' };
    case 'cherry-pick':
      return { of: 'cherryPick', mode: 'keep' };
    case 'commit':
      return o.long('amend') ? { of: 'amend', mode: 'soft' } : null;
    default:
      return null;
  }
}

/** Entende o que foi digitado no painel. O texto nunca passa por um shell. */
export function parseTyped(text: string): TypedResult {
  const no = (problem: string, inTerminal = false): TypedResult => ({ ok: false, problem, terminal: inTerminal });
  if (text.length > MAX_TYPED) return no('O comando é longo demais.', true);
  // eslint-disable-next-line no-control-regex
  if (/[\x00-\x08\x0a-\x1f\x7f]/.test(text)) return no('Escreva o comando em uma linha só.');
  const words = splitTyped(text);
  if (!words) return no('Aqui entra um comando do Git por vez, sem |, >, && nem variáveis. Confira também se as aspas estão fechadas.', true);
  if (words[0] === 'git') words.shift();
  const [name, ...rest] = words;
  if (!name) return no('Escreva um comando do Git, como status ou reset --mixed HEAD~1.');
  if (name === '--version') return { ok: true, command: { args: ['version'], kind: 'local', risk: null, maybeFile: null, undo: null } };
  if (name.startsWith('-')) return no('Opções antes do comando só funcionam no terminal.', true);
  if (rest.includes('--help') || rest.includes('-h') || terminal.has(name)) return no(name === 'help' || rest.length > 0 ? 'A ajuda e este tipo de comando só funcionam no terminal.' : 'Este comando só funciona no terminal.', true);
  if (!read.has(name) && !write.has(name) && !lowLevel.has(name)) return no(`O painel não conhece o comando “${name}”. Se for um atalho seu, use o terminal.`, true);
  const o = new Options(name, rest);
  const sub = o.names[0];
  const reason = terminalOnly(name, sub, o);
  if (reason) return no(`${reason} Use o terminal.`, true);
  if (name === 'commit' && !o.long('message', 'file', 'reuse-message', 'fixup', 'squash', 'amend', 'dry-run') && !o.short('mFC')) return no('Informe a mensagem: commit -m "sua mensagem".');
  if (name === 'tag' && (o.long('annotate', 'sign') || o.short('as')) && !o.long('message', 'file') && !o.short('mF')) return no('Informe a mensagem da tag: tag -a v1.0 -m "sua mensagem".');
  const risk = lowLevel.has(name) ? 'Este comando mexe direto no que o Git guarda. Um engano aqui é difícil de desfazer.' : read.has(name) ? null : riskOf(name, sub, o);
  const switching = !o.long('orphan', 'detach', 'track') && !o.short('bBdt');
  return {
    ok: true,
    command: {
      args: [name, ...rest],
      kind: NETWORK.has(name) ? 'network' : LONG.has(name) ? 'commit' : 'local',
      risk,
      maybeFile: name === 'checkout' && !risk && switching && o.names.length === 1 && sub !== '-' ? sub! : null,
      undo: undoOf(name, o),
    },
  };
}

export const FILE_RISK = 'Isto é um arquivo, e não uma branch: as alterações dele que ainda não estão em um commit se perdem, e não dá para recuperá-las.';
