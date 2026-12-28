import { SOURCE_LABELS, suggestionSources } from '@shared/autocomplete/suggest';
import { useStore } from '../../store';
import { update } from './update';

const SHELLS = [
  ['bash', 'Bash (Git Bash, WSL)'],
  ['cmd', 'CMD'],
  ['powershell', 'PowerShell (o PSReadLine já tem a dele)'],
  ['other', 'Outros (zsh, fish)'],
] as const;

export function AutocompleteSettings(): JSX.Element {
  const auto = useStore((s) => s.config!.settings.terminal.autocomplete);
  const shortcut = useStore((s) => s.config!.settings.keybindings['terminal.suggest']);
  const base = ['terminal', 'autocomplete'];
  return (
    <fieldset className="variables" data-testid="autocomplete-settings">
      <legend>Sugestões enquanto digita</legend>
      <label className="checkline">
        <input type="checkbox" checked={auto.enabled} onChange={(e) => void update([...base, 'enabled'], e.target.checked)} />
        Sugerir comandos no prompt (lista com {shortcut ?? 'a ação "Sugestões"'}; → aceita a continuação). Nada é executado sozinho.
      </label>
      <p className="hint">Mostrar a continuação esmaecida em:</p>
      <div className="check-grid">
        {SHELLS.map(([id, label]) => (
          <label key={id} className="checkline">
            <input type="checkbox" disabled={!auto.enabled} checked={auto.inline[id]} onChange={(e) => void update([...base, 'inline', id], e.target.checked)} />
            {label}
          </label>
        ))}
      </div>
      <p className="hint">Origem das sugestões:</p>
      <div className="check-grid">
        {suggestionSources.map((id) => (
          <label key={id} className="checkline">
            <input type="checkbox" disabled={!auto.enabled} checked={auto.sources[id]} onChange={(e) => void update([...base, 'sources', id], e.target.checked)} />
            {SOURCE_LABELS[id]}
          </label>
        ))}
      </div>
    </fieldset>
  );
}
