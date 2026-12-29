import { X } from 'lucide-react';
import { groupOf, useStore } from '../store';
import { closeTab } from '../tabs';

/** Fecha só este painel; os vizinhos ocupam o lugar. Numa aba sem divisão, quem fecha é a própria aba. */
export function PaneClose({ tabKey, name, floating = false }: { tabKey: string; name: string; floating?: boolean }): JSX.Element | null {
  const divided = useStore((s) => groupOf(s.groups, tabKey)?.root.type === 'split');
  if (!divided) return null;
  const label = `Fechar ${name}`;
  return (
    <button
      className={`icon ${floating ? 'pane-close' : ''}`}
      title={`${label} (os outros painéis da aba continuam)`}
      aria-label={label}
      data-testid="pane-close"
      // Fechar um vizinho não tira o foco de onde a pessoa está.
      onMouseDown={(e) => {
        e.preventDefault();
        e.stopPropagation();
      }}
      onClick={() => void closeTab(tabKey)}
    >
      <X />
    </button>
  );
}
