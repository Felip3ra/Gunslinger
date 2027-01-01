import { splitRemoteBranch, type GitAction, type GitPreview } from '@shared/git/actions';
import { LOCAL_ROW } from '@shared/git/graph';
import { joinOptions, joinPicture, resetPicture } from '@shared/git/join';
import type { GitCommit, GitFile, GitRef, GitStash, GitUndo } from '@shared/git/types';
import { api } from './api';
import { confirmAction, conflictText, listNames, errorText, pull, pushAction, runGit, selectRow, shortHash } from './git';
import { askDialog, confirmDialog, useStore } from './store';
import type { GitChoiceOption } from './store/git-slice';
import { openExternally, openFileLink } from './terminal/file-links';

const snapshotOf = (key: string) => useStore.getState().gitPanels[key]?.snapshot ?? null;
export const PUSHED = 'Commits que já estão no remoto serão trocados por outros. Depois será preciso forçar o push, o que afeta quem já os baixou.';
const line = (c: Pick<GitCommit, 'hash' | 'subject'>): string => `${shortHash(c.hash)} ${c.subject}`;
const plural = (n: number, one: string, many: string): string => (n === 1 ? `1 ${one}` : `${n} ${many}`);
const listLeaving = ({ count, commits }: NonNullable<GitPreview['leaving']>): string[] => [...commits.map(line), ...(count > commits.length ? [`… e mais ${count - commits.length}`] : [])];

/** Executa em ordem e para no primeiro que falhar. */
export async function runSteps(key: string, steps: GitAction[]): Promise<void> {
  for (const step of steps) if (!(await runGit(key, step))?.ok) return;
  // O conteúdo dos commits que saíram está nas alterações locais.
  if (steps.some((s) => s.type === 'reset' && s.mode !== 'hard')) await selectRow(key, LOCAL_ROW);
}

// ---------- juntar e levar branches ----------

/** Pergunta como juntar as duas branches. Soltar uma sobre a outra só abre esta confirmação. */
export function askJoin(key: string, dragged: GitRef, target: GitRef): void {
  const current = snapshotOf(key)?.status.branch;
  const options = joinOptions(dragged, target).map(({ id, label, changes, action }): GitChoiceOption => {
    const other = action.type === 'merge' ? action.source.name : action.onto.name;
    return {
      id,
      label,
      confirm: action.type === 'merge' ? 'Fazer merge' : 'Fazer rebase',
      steps: [...(changes === current ? [] : [{ type: 'switch' as const, branch: changes, remote: false }]), action],
      describe: ({ compare, pushed, merges, conflicts }) => {
        const { own, other: theirs } = compare ?? { own: 0, other: 0 };
        const picture = joinPicture(action.type, changes, own, other, theirs);
        if (theirs === 0) return { text: `${changes} já tem todos os commits de ${other}. Não há nada a fazer.`, picture, nothing: true };
        const lists = conflicts?.length ? [{ title: action.type === 'merge' ? 'Arquivos que vão dar conflito' : 'Arquivos que devem dar conflito', items: conflicts }] : [];
        // No rebase, cada commit é refeito: a soma de tudo só indica onde pode parar.
        const clash = !conflicts?.length ? [] : [action.type === 'merge' ? `${conflictText(conflicts)} O merge para neles, para você resolver ou abortar.` : `Os dois lados mexem nos mesmos pontos de ${plural(conflicts.length, 'arquivo', 'arquivos')}: o rebase deve parar para você resolver, talvez mais de uma vez.`];
        const trade = changes === current ? '' : ` Antes, o painel troca para ${changes}.`;
        if (action.type === 'merge')
          return {
            text: `Muda ${changes}, que recebe ${plural(theirs, 'commit', 'commits')} de ${other}${own === 0 ? ' e só avança, sem commit de merge' : ', com um commit que une os dois lados'}. ${other} não muda.${conflicts && conflicts.length === 0 && own > 0 ? ' Não há conflitos.' : ''}${trade}`,
            warnings: clash,
            lists,
            picture,
          };
        return {
          text: own === 0 ? `Muda ${changes}, que só avança até ${other}. ${other} não muda.${trade}` : `Muda ${changes}: ${plural(own, 'commit é refeito', 'commits são refeitos')} por cima de ${other}, com hashes novos. ${other} não muda.${trade}`,
          lists,
          warnings: [...clash, ...(pushed ? [PUSHED] : []), ...(merges ? [`${plural(merges, 'merge será desmontado', 'merges serão desmontados')}: os commits ficam em linha reta.`] : [])],
          picture,
        };
      },
    };
  });
  if (options.length === 0) return useStore.getState().pushNotice('info', 'Uma dessas branches precisa ser local: as do remoto só mudam com push.');
  useStore.setState({ gitChoice: { key, title: `Juntar ${dragged.name} e ${target.name}`, options } });
}

/** Leva a branch atual a outro commit, perguntando o que fazer com o conteúdo. `back`: quantos commits antes do atual ele está, se foi pedido assim. */
export function askReset(key: string, commit: GitCommit, back?: number): void {
  const status = snapshotOf(key)?.status;
  if (!status?.branch || !status.head) return;
  const { branch, head } = status;
  const option = (mode: 'mixed' | 'soft' | 'hard', label: string, result: string): GitChoiceOption => ({
    id: mode,
    label,
    command: `reset --${mode}`,
    confirm: mode === 'hard' ? 'Descartar e levar' : 'Levar a branch',
    steps: [{ type: 'reset', mode, branch, head, hash: commit.hash }],
    describe: ({ leaving, pushed, losing }) => {
      const { count, gained } = leaving ?? { count: 0, gained: 0 };
      return {
        text: [
          `${branch} passa a apontar para ${shortHash(commit.hash)} (${commit.subject}).`,
          count > 0 ? `${plural(count, 'commit deixa', 'commits deixam')} a branch. ${result}` : 'Nenhum commit deixa a branch.',
          losing?.files.length ? `${plural(losing.files.length, 'arquivo tem alterações', 'arquivos têm alterações')} que não estão em nenhum commit. Sem guardá-las antes, não há como recuperá-las.` : '',
          count > 0 ? 'Os commits podem ser recuperados com Desfazer.' : '',
        ].filter(Boolean).join(' '),
        warnings: pushed ? ['Commits que já estão no remoto seriam retirados só daqui. Se outras pessoas usam esta branch, prefira Reverter, que não muda o histórico.'] : [],
        picture: resetPicture(branch, count, gained),
        lists: [
          ...(count > 0 ? [{ title: 'Commits que deixam a branch', items: listLeaving(leaving!) }] : []),
          ...(losing?.files.length ? [{ title: 'Alterações perdidas', items: losing.files }] : []),
        ],
      };
    },
  });
  useStore.setState({
    gitChoice: {
      key,
      title: back ? `Voltar ${branch} ${plural(back, 'commit', 'commits')}` : `Levar ${branch} até este commit`,
      options: [
        option('mixed', 'Manter as mudanças nos arquivos', 'O conteúdo continua nos arquivos, como não preparado.'),
        option('soft', 'Manter as mudanças preparadas', 'O conteúdo fica preparado para um novo commit.'),
        option('hard', 'Descartar as mudanças', 'O conteúdo sai dos arquivos.'),
      ],
    },
  });
}

/** Abre os cartões com os commits deste até o atual. */
export async function askRewrite(key: string, hash: string): Promise<void> {
  const panelId = useStore.getState().gitPanels[key]?.panelId;
  if (!panelId) return;
  const range = await api.invoke('git:range', { panelId, hash }).catch((err) => ({ ok: false as const, message: errorText(err) }));
  if (range.ok) useStore.setState({ gitRewrite: { key, range } });
  else useStore.getState().pushNotice('info', range.message);
}

/** Num merge, em relação a qual dos pais; null se a pessoa desistiu. */
async function askMainline(key: string, commit: GitCommit): Promise<number | null> {
  const subjects = new Map(snapshotOf(key)?.commits.map((c) => [c.hash, c.subject]));
  const answer = await askDialog({
    title: 'Este commit é um merge',
    message: 'Ele une mais de um lado. Em relação a qual deles a mudança deve ser calculada? O primeiro é a branch que recebeu o merge; é quase sempre o certo.',
    detail: commit.parents.map((p, i) => `${i + 1}: ${shortHash(p)} ${subjects.get(p) ?? ''}`).join('\n'),
    buttons: [{ label: 'Cancelar', value: '', focus: true }, ...commit.parents.slice(0, 6).map((_, i) => ({ label: `Lado ${i + 1}`, value: String(i + 1) }))],
  });
  return answer ? Number(answer) : null;
}

/** Reverte ou copia os commits, dados do mais novo ao mais antigo. */
export async function replay(key: string, type: 'revert' | 'cherryPick', commits: GitCommit[]): Promise<void> {
  const branch = snapshotOf(key)?.status.branch ?? 'o commit atual';
  let mainline: number | null = null;
  if (commits.length === 1 && commits[0]!.parents.length > 1) {
    mainline = await askMainline(key, commits[0]!);
    if (mainline === null) return;
  }
  // Desfazer começa pelo mais novo; copiar segue a ordem em que foram feitos.
  const ordered = type === 'revert' ? commits : [...commits].reverse();
  const names = commits.length === 1 ? `o commit ${line(commits[0]!)}` : `${commits.length} commits`;
  await confirmAction(key, { type, commits: ordered.map((c) => c.hash), mainline }, {
    title: type === 'revert' ? 'Reverter' : `Copiar para ${branch}`,
    message:
      type === 'revert'
        ? `Cria em ${branch} ${plural(commits.length, 'commit novo', 'commits novos')} que desfaz${commits.length === 1 ? '' : 'em'} ${names}. Os commits existentes não mudam.`
        : `Repete em ${branch} ${names}, com ${plural(commits.length, 'hash novo', 'hashes novos')}. Os originais não mudam.`,
    confirm: type === 'revert' ? 'Reverter' : 'Copiar',
  });
}

export const UNDO_NAMES: Record<GitUndo['of'], string> = { merge: 'merge', rebase: 'rebase', reset: 'reset', revert: 'revert', cherryPick: 'cópia', amend: 'correção', pull: 'pull' };

export async function undoLast(key: string): Promise<void> {
  const undo = snapshotOf(key)?.undo;
  if (!undo) return;
  await confirmAction(key, { type: 'undo', ...undo }, {
    title: `Desfazer ${UNDO_NAMES[undo.of]}`,
    message: `${undo.branch} volta de ${shortHash(undo.head)} para ${shortHash(undo.to)}, onde estava antes. Suas alterações locais não são sobrescritas. O que nunca foi commitado e já foi descartado não volta.`,
    confirm: 'Desfazer',
  });
}

// ---------- push ----------

/** Envia; se o remoto tem commits que a branch não tem, pergunta entre trazê-los e substituí-los. */
export async function push(key: string): Promise<void> {
  const snapshot = snapshotOf(key);
  const { branch, upstream, behind, remotes } = snapshot?.status ?? {};
  const target = upstream ? splitRemoteBranch(upstream, remotes ?? []) : null;
  const hash = snapshot?.refs.find((r) => r.kind === 'remote' && r.name === upstream)?.hash;
  const panelId = useStore.getState().gitPanels[key]?.panelId;
  if (!behind || !branch || !target || !hash || !panelId) {
    const action = await pushAction(key);
    if (action) await runGit(key, action);
    return;
  }
  const force: GitAction = { type: 'pushForce', branch, ...target, hash };
  let preview: GitPreview;
  try {
    preview = await api.invoke('git:preview', { panelId, action: force });
  } catch (err) {
    return useStore.getState().pushNotice('error', errorText(err));
  }
  const { rewritten, leaving, command } = preview;
  const choice = await askDialog({
    title: `${upstream} tem commits que ${branch} não tem`,
    message: rewritten
      ? `O histórico de ${branch} foi reescrito aqui, então o push comum é recusado. Forçar tira do remoto os commits abaixo, para todos. Se alguém tiver enviado algo depois da última busca, nada é enviado.`
      : `Os commits abaixo nunca estiveram nesta branch: podem ser de outra pessoa. O caminho normal é Pull e depois Push. Forçar tiraria esses commits do remoto, para todos.`,
    detail: [...listLeaving(leaving!), '', command].join('\n'),
    buttons: [
      { label: 'Cancelar', value: 'cancel', focus: true },
      { label: 'Pull', value: 'pull' },
      { label: 'Forçar push', value: 'force', danger: true },
    ],
  });
  if (choice === 'pull') await pull(key);
  if (choice === 'force') await runGit(key, force);
}

// ---------- stash ----------

/** Guarda as alterações que impediram a operação e tenta de novo. */
export async function stashAndRetry(key: string, action: GitAction, name: string): Promise<void> {
  const untracked = !!snapshotOf(key)?.status.files.some((f) => f.group === 'untracked');
  if (!(await runGit(key, { type: 'stashPush', message: `Antes de ${name.toLowerCase()}`, untracked }))?.ok) return;
  await runGit(key, action);
  useStore.getState().pushNotice('info', 'Suas alterações estão guardadas em Stashes. Use Retirar para trazê-las de volta.');
}

export async function dropStash(key: string, stash: GitStash): Promise<void> {
  await confirmAction(key, { type: 'stashDrop', hash: stash.hash }, {
    title: 'Excluir stash',
    message: `As alterações guardadas em "${stash.subject}" serão perdidas. Por um tempo, ainda dá para recuperá-las pelo hash (git stash store ${shortHash(stash.hash)}).`,
    confirm: 'Excluir',
  });
}

// ---------- conflitos ----------

export async function takeSide(key: string, file: GitFile, side: 'ours' | 'theirs', names: { ours: string; theirs: string }): Promise<void> {
  const remove = !file.sides?.[side];
  await confirmAction(key, { type: 'takeSide', path: file.path, side, remove }, {
    title: remove ? 'Excluir o arquivo' : `Ficar com ${names[side]}`,
    message: `${file.path} fica ${remove ? `excluído, como em ${names[side]}` : `com a versão de ${names[side]}`}. A versão de ${names[side === 'ours' ? 'theirs' : 'ours']} e o que você já editou no arquivo saem do resultado.`,
    confirm: remove ? 'Excluir' : 'Ficar com esta',
  });
}

/** Fica com um lado em vários arquivos; onde esse lado excluiu o arquivo, ele sai. */
export async function takeSides(key: string, files: GitFile[], side: 'ours' | 'theirs', names: { ours: string; theirs: string }): Promise<boolean> {
  const kept = files.filter((f) => f.sides?.[side]).map((f) => f.path);
  const gone = files.filter((f) => !f.sides?.[side]).map((f) => f.path);
  const other = names[side === 'ours' ? 'theirs' : 'ours'];
  const yes = await confirmDialog(
    `Ficar com ${names[side]} em ${plural(files.length, 'arquivo', 'arquivos')}`,
    [kept.length > 0 ? `Ficam com a versão de ${names[side]}:\n${listNames(kept)}` : '', gone.length > 0 ? `São excluídos, como em ${names[side]}:\n${listNames(gone)}` : '', `A versão de ${other} e o que você já editou nesses arquivos saem do resultado.`].filter(Boolean).join('\n\n'),
    'Ficar com esta',
  );
  if (!yes) return false;
  const actions: GitAction[] = [...(kept.length > 0 ? [{ type: 'takeSides' as const, paths: kept, side }] : []), ...gone.map((path) => ({ type: 'takeSide' as const, path, side, remove: true }))];
  await runSteps(key, actions);
  return true;
}

export async function markResolved(key: string, path: string): Promise<void> {
  const panelId = useStore.getState().gitPanels[key]?.panelId;
  if (!panelId) return;
  const action: GitAction = { type: 'markResolved', paths: [path] };
  const { markers } = await api.invoke('git:preview', { panelId, action });
  if (markers?.length && !(await confirmDialog('Ainda há marcadores de conflito', `${path} ainda tem linhas como <<<<<<< e >>>>>>>. Marcar como resolvido assim mesmo?`, 'Marcar assim mesmo'))) return;
  await runGit(key, action);
}

export async function redoConflict(key: string, path: string): Promise<void> {
  await confirmAction(key, { type: 'redoConflict', path }, {
    title: 'Refazer o conflito',
    message: `${path} volta a ficar em conflito, com os dois lados. A solução atual e o que mais tiver sido editado no arquivo serão descartados e não podem ser recuperados.`,
    confirm: 'Descartar e refazer',
  });
}

/** Arquivo do repositório, na versão da pasta. `external`: sempre no editor configurado. */
export function editFile(key: string, path: string, external = false): void {
  const root = useStore.getState().gitPanels[key]?.root;
  if (root) void (external ? openExternally : openFileLink)(`${root}${root.includes('\\') ? `\\${path.replace(/\//g, '\\')}` : `/${path}`}`);
}

export async function abortOp(key: string): Promise<void> {
  const snapshot = snapshotOf(key);
  const op = snapshot?.status.ongoing;
  if (!op) return;
  await confirmAction(key, { type: 'abortOp', op }, {
    title: 'Abortar a operação',
    message: 'A branch volta ao commit em que estava antes. Os conflitos que você já resolveu serão perdidos e não podem ser recuperados.',
    confirm: 'Abortar',
  });
}

export async function skipOp(key: string): Promise<void> {
  const snapshot = snapshotOf(key);
  const op = snapshot?.status.ongoing;
  if (!op) return;
  await confirmAction(key, { type: 'skipOp', op }, {
    title: 'Pular este commit',
    message: `As mudanças do commit atual (${snapshot.sides?.theirs ?? ''}) ficam fora do resultado, e a operação segue para o próximo.`,
    confirm: 'Pular',
  });
}
