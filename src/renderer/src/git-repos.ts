import { insertableCommand, type GitAction } from '@shared/git/actions';
import { clonePlan, type CloneRequest, type GitSubmodule, type GitWorktree } from '@shared/git/repos';
import { api } from './api';
import { confirmAction, connectGit, errorText, runGit, selectRow, shortHash } from './git';
import { confirmDialog, profileOf, useStore } from './store';
import { openTab } from './tabs';
import { terminals } from './terminal/terminal-registry';

const NAMES_SHOWN = 8;
const notice = (kind: 'info' | 'error', text: string): void => useStore.getState().pushNotice(kind, text);
const plural = (n: number, one: string, many: string): string => (n === 1 ? `1 ${one}` : `${n} ${many}`);
/** `path` é `folder` ou está dentro dela. */
export const inside = (path: string, folder: string): boolean => {
  const normal = (p: string): string => `${p.replace(/[\\/]+$/, '').replace(/\\/g, '/').toLowerCase()}/`;
  return normal(path).startsWith(normal(folder));
};

// ---------- iniciar e clonar ----------

/** Transforma a pasta do painel em um repositório. */
export async function initRepo(key: string): Promise<void> {
  const cwd = useStore.getState().gitPanels[key]?.root;
  if (!cwd || !(await confirmDialog('Iniciar repositório', `O Git passa a registrar o histórico de ${cwd}. É criada a pasta oculta .git; nenhum arquivo seu muda. Comando: git init`, 'Iniciar'))) return;
  const r = await api.invoke('git:init', { cwd }).catch((err) => ({ ok: false as const, message: errorText(err) }));
  if (!r.ok) notice('error', r.message);
  await connectGit(key);
}

export function askClone(parent?: string | null): void {
  const s = useStore.getState();
  const tab = s.tabs.find((t) => t.key === s.activeKey);
  useStore.setState({ gitClone: { parent: parent ?? (tab?.kind === 'local' || tab?.kind === 'git' ? tab.cwd : null) ?? '' } });
}

/** Terminal na pasta de destino com o clone escrito, para quando o Git precisa perguntar algo (senha, host novo). */
export async function cloneInTerminal(request: CloneRequest): Promise<void> {
  const key = await openTab({ cwd: request.parent });
  const s = useStore.getState();
  const tab = s.tabs.find((t) => t.key === key);
  const profile = tab && profileOf(s, tab.profileId);
  if (!tab || !profile) return;
  const text = insertableCommand(clonePlan(request), profile.shellType);
  if (text === null) return notice('info', 'Este comando não cabe numa linha com segurança neste shell.');
  await terminals.waitForPrompt(tab.key, profile.shellIntegration);
  terminals.localOnly(() => terminals.paste(tab.key, text));
  terminals.focus(tab.key);
}

// ---------- worktrees e submódulos ----------

export async function removeWorktree(key: string, tree: GitWorktree): Promise<void> {
  const panelId = useStore.getState().gitPanels[key]?.panelId;
  if (!panelId) return;
  // Uma aba na pasta a mantém em uso: no Windows, a remoção pararia no meio.
  if (useStore.getState().tabs.some((t) => (t.kind === 'local' || t.kind === 'git') && t.cwd && inside(t.cwd, tree.path))) return notice('info', 'Feche as abas abertas nesta worktree antes de removê-la.');
  try {
    // `state` identifica as alterações que a confirmação mostra: se mudarem, nada é removido.
    const { worktree } = await api.invoke('git:preview', { panelId, action: { type: 'removeWorktree', path: tree.path, state: null } });
    const { state, files, ignored, lost } = worktree!;
    const listed = files.length > 0 ? `\n\n${[...files.slice(0, NAMES_SHOWN), ...(files.length > NAMES_SHOWN ? [`… e mais ${files.length - NAMES_SHOWN}`] : [])].join('\n')}\n\n` : ' ';
    await confirmAction(key, { type: 'removeWorktree', path: tree.path, state }, {
      title: 'Remover worktree',
      message: [
        tree.missing ? `A pasta ${tree.path} já não existe; só o registro dela sai do repositório.` : `A pasta ${tree.path} será apagada, sem passar pela Lixeira.`,
        files.length > 0 ? `${plural(files.length, 'arquivo tem alterações não commitadas, que serão perdidas', 'arquivos têm alterações não commitadas, que serão perdidas')}:${listed}` : '',
        ignored > 0 ? `Também ${plural(ignored, 'item ignorado sai', 'itens ignorados saem')} com ela (como .env e pastas de build).` : '',
        lost > 0 ? `${plural(lost, 'commit só existe', 'commits só existem')} nela, sem branch. Para guardar: git branch nome ${shortHash(tree.head!)}.` : '',
        tree.branch ? `A branch ${tree.branch} e os commits dela continuam.` : '',
      ].filter(Boolean).join(' '),
      confirm: 'Remover',
    });
  } catch (err) {
    notice('error', errorText(err));
  }
}

/** Baixa os submódulos e os deixa nos commits que o repositório registrou. */
export async function updateSubmodules(key: string, modules: GitSubmodule[]): Promise<void> {
  const action: GitAction = { type: 'updateSubmodules', paths: modules.map((m) => m.path) };
  const moved = modules.filter((m) => m.state === 'moved');
  if (moved.length === 0) return void (await runGit(key, action));
  await confirmAction(key, action, {
    title: 'Atualizar submódulos',
    message: `${moved.map((m) => m.path).join(', ')}: ${moved.length === 1 ? 'está em um commit diferente' : 'estão em commits diferentes'} do registrado aqui e ${moved.length === 1 ? 'volta' : 'voltam'} a ele. Commits feitos lá sem branch deixam de aparecer; o reflog do submódulo ainda os mostra (${moved.map((m) => shortHash(m.hash)).join(', ')}).`,
    confirm: 'Atualizar',
  });
}

// ---------- bisect ----------

/** Marca o commit e, quando o culpado aparece, mostra-o. */
export async function markBisect(key: string, as: 'good' | 'bad' | 'skip', hash: string): Promise<void> {
  const r = await runGit(key, { type: 'bisectMark', as, hash });
  const { bisect, status } = useStore.getState().gitPanels[key]?.snapshot ?? {};
  const next = bisect?.culprit ?? status?.head;
  if (r?.ok && next) await selectRow(key, next);
}
