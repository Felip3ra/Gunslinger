import { useEffect, useState } from 'react';
import { addCoAuthor, COMMIT_TYPES, coAuthorsOf, typeOf, withType, type GitAuthor } from '@shared/git/message';
import { api } from '../../api';
import { confirmDialog, useStore } from '../../store';

/** Tipo, coautores e modelos, acima da mensagem do commit. Só mudam o texto do campo. */
export function MessageHelp({ tabKey, message, disabled }: { tabKey: string; message: string; disabled: boolean }): JSX.Element {
  const panelId = useStore((s) => s.gitPanels[tabKey]!.panelId)!;
  const head = useStore((s) => s.gitPanels[tabKey]!.snapshot!.status.head);
  const templates = useStore((s) => s.config!.settings.git.commitTemplates).filter((t) => t.text.trim());
  const [authors, setAuthors] = useState<GitAuthor[]>([]);
  useEffect(() => {
    let gone = false;
    if (head) void api.invoke('git:authors', { panelId }).then((list) => !gone && setAuthors(list)).catch(() => undefined);
    return () => {
      gone = true;
    };
  }, [panelId, head]);
  const set = (text: string): void => useStore.getState().updateGit(tabKey, { message: text });
  const used = coAuthorsOf(message);
  const free = authors.filter((a) => !used.includes(a.email.toLowerCase()));
  const applyTemplate = async (text: string): Promise<void> => {
    if (message.trim() && !(await confirmDialog('Usar o modelo', 'O modelo entra no lugar da mensagem que está no campo.', 'Usar modelo'))) return;
    set(text);
  };
  return (
    <div className="git-message-help">
      <select aria-label="Tipo do commit" title="Tipo no começo da mensagem (Conventional Commits)" disabled={disabled} value={typeOf(message) ?? ''} onChange={(e) => set(withType(message, e.target.value || null))}>
        <option value="">Tipo…</option>
        {COMMIT_TYPES.map(([type, meaning]) => (
          <option key={type} value={type}>
            {type}: {meaning}
          </option>
        ))}
      </select>
      {authors.length > 0 && (
        <select aria-label="Acrescentar coautor" title="Quem fez o commit com você (Co-authored-by, no fim da mensagem)" disabled={disabled || free.length === 0} value="" onChange={(e) => set(addCoAuthor(message, free[Number(e.target.value)]!))}>
          <option value="">Coautor…</option>
          {free.map((a, i) => (
            <option key={a.email} value={i}>
              {a.name} ({a.email})
            </option>
          ))}
        </select>
      )}
      {templates.length > 0 && (
        <select aria-label="Usar um modelo de mensagem" disabled={disabled} value="" onChange={(e) => void applyTemplate(templates[Number(e.target.value)]!.text)}>
          <option value="">Modelo…</option>
          {templates.map((t, i) => (
            <option key={i} value={i}>
              {t.name}
            </option>
          ))}
        </select>
      )}
    </div>
  );
}
