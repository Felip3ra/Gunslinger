import { z } from 'zod';
import { DEFAULT_PALETTE, PALETTE_MAX } from '../colors';
import { environmentProfileSchema } from '../env-profiles';
import { defaultLogHighlight, logHighlightSchema } from '../log-highlight';
import { defaultSshSettings, sshSettingsSchema } from './hosts';
import { customProfileSchema, hexColor, profileOverrideSchema } from './profiles';

export const themeSchema = z.object({
  background: hexColor,
  foreground: hexColor,
  cursor: hexColor,
  selection: hexColor,
  ansi: z.array(hexColor).length(16),
});
export type Theme = z.infer<typeof themeSchema>;

export const defaultTheme: Theme = {
  background: '#0d1117',
  foreground: '#c9d1d9',
  cursor: '#58a6ff',
  selection: '#264f78',
  ansi: [
    '#484f58', '#ff7b72', '#3fb950', '#d29922', '#58a6ff', '#bc8cff', '#39c5cf', '#b1bac4',
    '#6e7681', '#ffa198', '#56d364', '#e3b341', '#79c0ff', '#d2a8ff', '#56d4dd', '#f0f6fc',
  ],
};

/** Cores da interface; cada chave vira uma variável CSS (ver `uiColorVars`). */
export const uiColorsSchema = z.object({
  bg: hexColor,
  bgElevated: hexColor,
  bgHover: hexColor,
  border: hexColor,
  text: hexColor,
  textMuted: hexColor,
  accent: hexColor,
  danger: hexColor,
  warning: hexColor,
  success: hexColor,
});
export type UiColors = z.infer<typeof uiColorsSchema>;

export const defaultUiColors: UiColors = {
  bg: '#0a0c10',
  bgElevated: '#111419',
  bgHover: '#1e222a',
  border: '#272b34',
  text: '#e8eaee',
  textMuted: '#9ba1ad',
  accent: '#5b9dff',
  danger: '#f8716b',
  warning: '#e0a63a',
  success: '#45c46b',
};

/** Aumenta quando `defaultUiColors` muda (ver `upgradeUiColors`). */
export const UI_DEFAULTS = 2;
const PREVIOUS_UI_COLORS: UiColors = {
  bg: '#0d1117',
  bgElevated: '#161b22',
  bgHover: '#1f2630',
  border: '#30363d',
  text: '#c9d1d9',
  textMuted: '#8b949e',
  accent: '#58a6ff',
  danger: '#f85149',
  warning: '#d29922',
  success: '#3fb950',
};

/**
 * O settings.json guarda as cores padrão por extenso: as que ainda são as da versão anterior passam para as
 * novas, e as escolhidas pelo usuário ficam. null se não há nada a trocar.
 */
export function upgradeUiColors(ui: UiColors): Partial<UiColors> | null {
  const old = (Object.keys(PREVIOUS_UI_COLORS) as (keyof UiColors)[]).filter((k) => ui[k].toLowerCase() === PREVIOUS_UI_COLORS[k]);
  return old.length > 0 ? Object.fromEntries(old.map((k) => [k, defaultUiColors[k]])) : null;
}

export const uiColorVars: Record<keyof UiColors, string> = {
  bg: '--bg',
  bgElevated: '--bg-elevated',
  bgHover: '--bg-hover',
  border: '--border',
  text: '--text',
  textMuted: '--text-muted',
  accent: '--accent',
  danger: '--danger',
  warning: '--warning',
  success: '--success',
};

export const autocompleteSchema = z.object({
  enabled: z.boolean(),
  /** Continuação esmaecida depois do cursor, por tipo de shell. */
  inline: z.object({ powershell: z.boolean(), bash: z.boolean(), cmd: z.boolean(), other: z.boolean() }),
  sources: z.object({ history: z.boolean(), saved: z.boolean(), project: z.boolean(), specs: z.boolean(), git: z.boolean(), paths: z.boolean() }),
});

export const actionIds = [
  'tab.new',
  'tab.close',
  'tab.next',
  'tab.prev',
  'palette.open',
  'terminal.find',
  'terminal.suggest',
  'sidebar.toggle',
  'terminal.copy',
  'terminal.paste',
  'env.reload',
  'settings.open',
  'data.import',
  'data.export',
  'pane.splitRight',
  'pane.splitDown',
  'pane.focusNext',
  'pane.focusPrev',
  'workspace.save',
  'workspace.manage',
  'logHighlight.toggle',
  'tests.open',
  'dockerPorts.open',
  'history.open',
  'plugins.open',
  'commandHistory.search',
  'update.check',
  'hosts.new',
  'keychain.open',
  'hosts.importOpenSsh',
  'tunnels.open',
  'sftp.open',
  'pane.broadcastToggle',
  'pane.zoom',
  'git.openPanel',
  'file.open',
  'home.open',
  'release.new',
] as const;
export type ActionId = (typeof actionIds)[number];

export const defaultKeybindings: Record<ActionId, string | null> = {
  'tab.new': 'Ctrl+T',
  'tab.close': 'Ctrl+W',
  'tab.next': 'Ctrl+Tab',
  'tab.prev': 'Ctrl+Shift+Tab',
  'palette.open': 'Ctrl+P',
  'terminal.find': 'Ctrl+F',
  'terminal.suggest': 'Ctrl+Space',
  'sidebar.toggle': 'Ctrl+B',
  'terminal.copy': 'Ctrl+Shift+C',
  'terminal.paste': 'Ctrl+Shift+V',
  'env.reload': null,
  'settings.open': 'Ctrl+,',
  'data.import': null,
  'data.export': null,
  'pane.splitRight': 'Alt+Shift+=',
  'pane.splitDown': 'Alt+Shift+-',
  'pane.focusNext': 'Alt+ArrowRight',
  'pane.focusPrev': 'Alt+ArrowLeft',
  'workspace.save': null,
  'workspace.manage': null,
  'logHighlight.toggle': null,
  'tests.open': null,
  'dockerPorts.open': null,
  'history.open': null,
  'plugins.open': null,
  'commandHistory.search': 'Ctrl+Shift+H',
  'update.check': null,
  'hosts.new': null,
  'keychain.open': null,
  'hosts.importOpenSsh': null,
  'tunnels.open': null,
  'sftp.open': null,
  'pane.broadcastToggle': 'Ctrl+Shift+I',
  'pane.zoom': 'Alt+Shift+Enter',
  'git.openPanel': 'Ctrl+Shift+G',
  'file.open': null,
  'home.open': null,
  'release.new': null,
};

export const settingsSchema = z.object({
  version: z.literal(1),
  defaultProfile: z.string().nullable(),
  appearance: z.object({
    fontFamily: z.string().min(1),
    fontSize: z.number().int().min(6).max(72),
    cursorStyle: z.enum(['block', 'bar', 'underline']),
    scrollback: z.number().int().min(0).max(1_000_000),
    theme: themeSchema,
    ui: uiColorsSchema,
    /** Versão das cores padrão já aplicada a `ui`. */
    uiDefaults: z.number().int().optional(),
    /** Paleta do seletor de cores (a mais nova primeiro). */
    palette: z.array(hexColor).max(PALETTE_MAX),
  }),
  editor: z.object({
    /** Onde abrem os arquivos do painel Git e dos caminhos no terminal: numa aba do app ou no editor configurado. */
    openIn: z.enum(['app', 'external']).default('app'),
    command: z.string().min(1),
    args: z.array(z.string()),
  }),
  notifications: z.object({
    longCommand: z.object({
      enabled: z.boolean(),
      thresholdSeconds: z.number().min(1),
    }),
  }),
  keybindings: z.record(z.string(), z.string().nullable()),
  terminal: z.object({
    copyOnCtrlCWithSelection: z.boolean(),
    /** Guarda os comandos digitados (busca pela paleta). */
    commandHistory: z.boolean(),
    /** Processos iniciados pela aba que saíram da árvore dela (`start`, daemons), ao fechar a aba. */
    detachedProcesses: z.enum(['ask', 'kill', 'keep']),
    /** Sugestões enquanto digita no prompt. */
    autocomplete: autocompleteSchema,
  }),
  /** Reabre as abas e painéis da última sessão ao iniciar. */
  /** Ao iniciar: reabrir a última sessão; sem ela, a tela inicial (`home`) ou um terminal. */
  session: z.object({ restore: z.boolean(), home: z.boolean().default(true) }),
  /** Procura, baixa e instala atualizações sozinho (só no app instalado). */
  updates: z.object({ auto: z.boolean() }),
  git: z.object({
    /** Onde o painel abre a partir de um terminal: ao lado dele ou numa aba própria. */
    openIn: z.enum(['split', 'tab']),
    /** Busca automática no remoto com um painel aberto; 0 desliga. */
    autoFetchMinutes: z.number().int().min(0).max(1440),
    commitTemplates: z.array(z.object({ name: z.string().min(1).max(80), text: z.string().max(5000) })).max(50),
  }),
  logHighlight: logHighlightSchema,
  environments: z.array(environmentProfileSchema),
  /** Ids de plugins desativados. */
  plugins: z.object({ disabled: z.array(z.string()) }),
  profiles: z.object({
    overrides: z.record(z.string(), profileOverrideSchema),
    custom: z.array(customProfileSchema),
  }),
  ssh: sshSettingsSchema,
});
export type Settings = z.infer<typeof settingsSchema>;

export const defaultSettings: Settings = {
  version: 1,
  defaultProfile: null,
  appearance: {
    fontFamily: 'Cascadia Mono, Consolas, monospace',
    fontSize: 14,
    cursorStyle: 'bar',
    scrollback: 10_000,
    theme: defaultTheme,
    ui: defaultUiColors,
    uiDefaults: UI_DEFAULTS,
    palette: DEFAULT_PALETTE,
  },
  editor: { openIn: 'app', command: 'code', args: ['-g', '{file}:{line}:{column}'] },
  notifications: { longCommand: { enabled: true, thresholdSeconds: 10 } },
  keybindings: { ...defaultKeybindings },
  terminal: {
    copyOnCtrlCWithSelection: true,
    commandHistory: true,
    detachedProcesses: 'ask',
    autocomplete: {
      enabled: true,
      // O PSReadLine já mostra a própria previsão.
      inline: { powershell: false, bash: true, cmd: true, other: true },
      sources: { history: true, saved: true, project: true, specs: true, git: true, paths: true },
    },
  },
  session: { restore: true, home: true },
  updates: { auto: true },
  git: { openIn: 'split', autoFetchMinutes: 0, commitTemplates: [] },
  logHighlight: defaultLogHighlight,
  environments: [],
  plugins: { disabled: [] },
  profiles: { overrides: {}, custom: [] },
  ssh: defaultSshSettings,
};
