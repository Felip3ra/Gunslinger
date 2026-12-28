import { textOn } from '@shared/colors';
import { uiColorVars, type Settings, type UiColors } from '@shared/model';

/** Aplica as cores das configurações nas variáveis CSS da raiz. */
export function applyUiColors({ ui, theme }: Settings['appearance']): void {
  const root = document.documentElement.style;
  for (const [key, cssVar] of Object.entries(uiColorVars) as [keyof UiColors, string][]) root.setProperty(cssVar, ui[key]);
  root.setProperty('--accent-text', textOn(ui.accent));
  // A margem em volta do terminal acompanha o tema dele.
  root.setProperty('--terminal-bg', theme.background);
}
