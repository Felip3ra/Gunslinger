export type SuggestionKeyAction = 'accept' | 'acceptWord' | 'next' | 'prev' | 'insert' | 'close';

/** O que a tecla faz com as sugestões na tela; null: a tecla é do shell. */
export function suggestionKeyAction(
  e: Pick<KeyboardEvent, 'key' | 'ctrlKey' | 'altKey' | 'shiftKey' | 'metaKey'>,
  shown: { inline: boolean; list: boolean },
): SuggestionKeyAction | null {
  if (e.altKey || e.shiftKey || e.metaKey) return null;
  if (shown.list && !e.ctrlKey) {
    switch (e.key) {
      case 'ArrowDown':
        return 'next';
      case 'ArrowUp':
        return 'prev';
      case 'Tab':
      case 'Enter':
        return 'insert';
      case 'Escape':
        return 'close';
    }
  }
  if (shown.inline) {
    if (e.key === 'ArrowRight') return e.ctrlKey ? 'acceptWord' : 'accept';
    if (e.key === 'End' && !e.ctrlKey) return 'accept';
  }
  return null;
}
