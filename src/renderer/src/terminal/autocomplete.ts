import {
  branchSuggestions,
  inlineRest,
  insertionFor,
  localSuggestions,
  nextWord,
  pathSuggestions,
  rankSuggestions,
  remoteQueries,
  type PathEntry,
  type ProjectScript,
  type SuggestContext,
  type Suggestion,
} from '@shared/autocomplete/suggest';
import { shellFamily } from '@shared/autocomplete/tokenize';
import { samePath } from '@shared/cd-command';
import type { ShellType } from '@shared/model';
import { projectRunnables } from '@shared/project-runnables';
import { fromSavedCommand, type RunnableCommand } from '@shared/runnable';
import { api } from '../api';
import { hasModalOpen, shellProfileOf, useStore, type Tab } from '../store';
import { suggestionKeyAction } from './suggestion-keys';
import { terminals } from './terminal-registry';

const DEBOUNCE_MS = 16;
/** Setas e Home/End que o shell pode responder sem mudar a tela (← e → em seguida). */
// eslint-disable-next-line no-control-regex
const CURSOR_KEYS = /^(?:\x1b(?:\[|O)[CDHF])+$/;
const NO_ECHO_MS = 150;
/** Shells em que Backspace apaga a palavra com segurança no modo de edição padrão. */
const CAN_ERASE: readonly ShellType[] = ['bash', 'gitbash', 'wsl', 'powershell', 'pwsh', 'cmd'];

interface Active {
  tab: Tab;
  shellType: ShellType;
  input: string;
  /** O próprio shell já mostra uma previsão depois do cursor. */
  ghost: boolean;
}

let timer: ReturnType<typeof setTimeout> | null = null;
/** Uma tecla foi enviada e o eco dela ainda não chegou: a sugestão na tela pode estar velha. */
let stale = false;
/** Ctrl+Space pedido e ainda sem lista: vale até ela abrir ou até as fontes responderem que não há nada. */
let openWhenFresh = false;
/** Não havia nada para a linha lida, mas o resto do eco ainda pode chegar: o pedido vale até este instante. */
let openUntil = 0;
const ECHO_REST_MS = 500;

const wantsList = (): boolean => openWhenFresh || performance.now() < openUntil;

function dropListRequest(): void {
  openWhenFresh = false;
  openUntil = 0;
}

/** As fontes responderam. O prazo não se renova: saída contínua no terminal não pode mantê-lo aberto. */
function settleListRequest(): void {
  if (openWhenFresh && openUntil === 0) openUntil = performance.now() + ECHO_REST_MS;
  openWhenFresh = false;
}
/** Muda a cada consulta: respostas do disco e do Git para uma linha antiga são descartadas. */
let request = 0;
let remote: { input: string; items: Suggestion[] } = { input: '', items: [] };

const settings = () => useStore.getState().config?.settings.terminal.autocomplete;

/** O prompt do painel ativo com o cursor no fim do texto, ou null se não dá para sugerir agora. */
function activePrompt(): Active | null {
  const s = useStore.getState();
  const tab = s.tabs.find((t) => t.key === s.activeKey);
  const profile = tab && shellProfileOf(s, tab);
  if (!tab || !profile || tab.status !== 'running') return null;
  const current = terminals.currentInput(tab.key);
  if (!current?.cursorAtEnd) return null;
  return { tab, shellType: profile.shellType, input: current.text, ghost: current.ghost };
}

function inlineEnabled(shellType: ShellType): boolean {
  const inline = settings()?.inline;
  if (!inline) return false;
  if (shellType === 'powershell' || shellType === 'pwsh') return inline.powershell;
  if (shellType === 'cmd') return inline.cmd;
  return shellType === 'bash' || shellType === 'gitbash' || shellType === 'wsl' ? inline.bash : inline.other;
}

/** O pacote que `npm run` usaria na pasta: o package.json mais próximo, subindo até a raiz do projeto. */
function isInside(folder: string | null, cwd: string): boolean {
  if (!folder) return false;
  const norm = (p: string): string => p.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase() + '/';
  return norm(cwd).startsWith(norm(folder));
}

function projectSources(tab: Tab): { scripts: ProjectScript[]; project: RunnableCommand[]; saved: RunnableCommand[] } {
  const s = useStore.getState();
  const commands = s.config?.commands.commands ?? [];
  const project = tab.projectId ? s.config?.projects.projects.find((p) => p.id === tab.projectId) : undefined;
  const global = [...commands, ...(s.plugins?.contributions.commands ?? [])].filter((c) => c.projectId === null).map(fromSavedCommand);
  if (!project) return { scripts: [], project: [], saved: global };
  const r = projectRunnables(project, s.projectAnalyses[project.id], commands);
  const cwd = tab.cwd ?? '';
  const nearest = r.node
    .filter((g) => isInside(g.commands[0]?.cwd ?? null, cwd))
    .sort((a, b) => b.pkg.dir.length - a.pkg.dir.length)[0];
  // Os comandos de EF e os perfis usam caminhos relativos à raiz do projeto.
  const atRoot = samePath(tab.cwd, project.rootPath);
  return {
    scripts: nearest ? Object.keys(nearest.pkg.scripts).map((name) => ({ packageManager: nearest.pkg.packageManager, name })) : [],
    project: [...(atRoot ? [...r.ef, ...r.launch] : []), ...(nearest?.commands ?? [])],
    saved: [...r.linked, ...global],
  };
}

function context(at: Active): SuggestContext {
  return {
    input: at.input,
    family: shellFamily(at.shellType),
    cwd: at.tab.cwd,
    now: Date.now(),
    sources: settings()!.sources,
    history: useStore.getState().ui?.commandHistory ?? [],
    ...projectSources(at.tab),
  };
}

const canErase = (type: ShellType): boolean => CAN_ERASE.includes(type);

function show(at: Active, listOpen: boolean): void {
  const local = localSuggestions(context(at));
  const extra = remote.input === at.input ? remote.items : [];
  const ranked = rankSuggestions(at.input, [...local, ...extra], canErase(at.shellType));
  const previous = useStore.getState().suggestion;
  const inline = inlineEnabled(at.shellType) && !at.ghost ? inlineRest(at.input, ranked) : null;
  const list = listOpen && ranked.length > 0 ? ranked : null;
  if (list) dropListRequest();
  if (!inline && !list) {
    if (previous) useStore.setState({ suggestion: null });
    return;
  }
  // A mesma linha com itens que chegaram depois: mantém o item escolhido.
  const chosen = previous?.input === at.input ? previous.list?.[previous.selected]?.text : undefined;
  const selected = Math.max(0, list?.findIndex((s) => s.text === chosen) ?? 0);
  useStore.setState({ suggestion: { key: at.tab.key, input: at.input, inline, list, selected } });
}

function refresh(openList = false): void {
  if (timer) clearTimeout(timer);
  timer = null;
  const at = settings()?.enabled ? activePrompt() : null;
  const current = useStore.getState().suggestion;
  if (!at || !at.input.trim() || hasModalOpen(useStore.getState())) {
    if (current) useStore.setState({ suggestion: null });
    return;
  }
  stale = false;
  const listOpen = openList || wantsList() || (current?.key === at.tab.key && !!current.list);
  if (!listOpen && !inlineEnabled(at.shellType)) {
    if (current) useStore.setState({ suggestion: null });
    return;
  }
  // O eco pode chegar em pedaços ("cd " e depois "s"): o pedido continua valendo para a linha completa.
  openWhenFresh = listOpen;
  show(at, listOpen);
  if (remote.input !== at.input) void loadRemote(at);
  else settleListRequest();
}

/** Fontes do disco e do Git: entram quando chegam, se a linha ainda for a mesma. */
async function loadRemote(at: Active): Promise<void> {
  const mine = ++request;
  const { cwd } = at.tab;
  if (!cwd) {
    settleListRequest();
    return;
  }
  const family = shellFamily(at.shellType);
  const wanted = remoteQueries(at.input, family);
  const { sources } = settings()!;
  const [branches, entries] = await Promise.all([
    wanted.branches && sources.git ? api.invoke('complete:gitBranches', { cwd }).catch((): string[] => []) : [],
    wanted.pathPrefix !== null && sources.paths ? api.invoke('complete:paths', { cwd, prefix: wanted.pathPrefix }).catch((): PathEntry[] => []) : [],
  ]);
  if (mine !== request) return;
  remote = { input: at.input, items: [...branchSuggestions(at.input, family, branches), ...pathSuggestions(at.input, family, entries)] };
  const now = activePrompt();
  if (stale || !now || now.input !== at.input || now.tab.key !== at.tab.key) return;
  const open = !!useStore.getState().suggestion?.list || wantsList();
  settleListRequest();
  show(now, open);
}

/** Digita a linha escolhida no lugar da atual (sem Enter). */
function insert(key: string, target: string): void {
  const s = useStore.getState();
  const at = activePrompt();
  useStore.setState({ suggestion: null });
  if (!at || at.tab.key !== key) return;
  const data = insertionFor(at.input, target, canErase(at.shellType));
  if (data === null) s.pushNotice('warning', 'Não foi possível inserir a sugestão neste shell.');
  else if (data) terminals.input(key, data);
}

async function insertSuggestion(key: string, suggestion: Suggestion): Promise<void> {
  if (!suggestion.command) return insert(key, suggestion.text);
  useStore.setState({ suggestion: null });
  // Importado aqui: run-command depende das abas, que dependem do registro de terminais.
  const { resolveText } = await import('../run-command');
  const text = await resolveText(suggestion.command);
  if (text !== null) insert(key, text);
  terminals.focus(key);
}

export const autocomplete = {
  /** Entrada do usuário a caminho do shell. */
  onUserInput(key: string, data: string): void {
    if (useStore.getState().activeKey !== key) return;
    stale = true;
    if (data.includes('\r') || data === '\x03') dropListRequest();
    if (CURSOR_KEYS.test(data)) setTimeout(() => stale && this.onOutput(key), NO_ECHO_MS);
    const current = useStore.getState().suggestion;
    if (!current) return;
    // Digitou o próximo caractere da sugestão: ela continua na tela, sem piscar, até o eco chegar.
    if (current.inline?.startsWith(data) && current.inline.length > data.length) return;
    useStore.setState({ suggestion: data.includes('\r') || data === '\x03' ? null : { ...current, inline: null } });
  },

  /** O terminal processou saída nova (inclui o eco do que foi digitado). */
  onOutput(key: string): void {
    if (useStore.getState().activeKey !== key || timer) return;
    timer = setTimeout(() => refresh(), DEBOUNCE_MS);
  },

  /** true se a tecla foi consumida pelas sugestões. */
  onKey(key: string, e: KeyboardEvent): boolean {
    const current = useStore.getState().suggestion;
    if (e.type !== 'keydown' || !current || current.key !== key || e.isComposing) return false;
    const action = suggestionKeyAction(e, { inline: !!current.inline && !stale, list: !!current.list });
    if (!action) return false;
    const { list, selected, inline, input } = current;
    if (action === 'accept') insert(key, input + inline!);
    else if (action === 'acceptWord') insert(key, input + nextWord(inline!));
    else if (action === 'close') {
      dropListRequest();
      useStore.setState({ suggestion: { ...current, list: null } });
    } else if (action === 'insert') void insertSuggestion(key, list![selected]!);
    else useStore.setState({ suggestion: { ...current, selected: (selected + (action === 'next' ? 1 : -1) + list!.length) % list!.length } });
    e.preventDefault();
    return true;
  },

  /** Ctrl+Space: abre (ou fecha) a lista do painel ativo. */
  toggleList(): void {
    const s = useStore.getState();
    if (s.suggestion?.list) {
      dropListRequest();
      return useStore.setState({ suggestion: { ...s.suggestion, list: null } });
    }
    const tab = s.tabs.find((t) => t.key === s.activeKey);
    if (!settings()?.enabled) return s.pushNotice('info', 'As sugestões estão desligadas nas configurações.');
    if (!tab || !terminals.currentInput(tab.key)) return s.pushNotice('info', 'Sugestões indisponíveis nesta aba');
    if (!stale && !activePrompt()) return s.pushNotice('info', 'Leve o cursor ao fim da linha para ver as sugestões.');
    dropListRequest();
    if (stale) openWhenFresh = true;
    else refresh(true);
  },

  choose(index: number): void {
    const current = useStore.getState().suggestion;
    const item = current?.list?.[index];
    if (current && item) void insertSuggestion(current.key, item).then(() => terminals.focus(current.key));
  },

  hide(): void {
    dropListRequest();
    if (useStore.getState().suggestion) useStore.setState({ suggestion: null });
  },
};
