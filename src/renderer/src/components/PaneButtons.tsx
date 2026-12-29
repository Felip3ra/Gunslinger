import { Maximize2, Minimize2, X } from 'lucide-react';
import { groupOf, useStore } from '../store';
import { closeTab, toggleZoom } from '../tabs';

/** Ampliar e fechar só este painel. Numa aba sem divisão não aparecem: quem fecha é a própria aba. */
export function PaneButtons({ tabKey, name, floating = false }: { tabKey: string; name: string; floating?: boolean }): JSX.Element | null {
  const group = useStore((s) => groupOf(s.groups, tabKey));
  if (group?.root.type !== 'split') return null;
  const zoom = group.zoomed ? 'Voltar a mostrar todos os painéis' : `Ampliar ${name}`;
  return (
    <span
      className={`pane-buttons ${floating ? 'floating' : ''}`}
      // Fechar um vizinho não tira o foco de onde a pessoa está.
      onMouseDown={(e) => {
        e.preventDefault();
        e.stopPropagation();
      }}
    >
      <button className="icon" title={`${zoom} (os outros continuam rodando)`} aria-label={zoom} aria-pressed={group.zoomed} data-testid="pane-zoom" onClick={() => toggleZoom(tabKey)}>
        {group.zoomed ? <Minimize2 /> : <Maximize2 />}
      </button>
      <button className="icon" title={`Fechar ${name} (os outros painéis da aba continuam)`} aria-label={`Fechar ${name}`} data-testid="pane-close" onClick={() => void closeTab(tabKey)}>
        <X />
      </button>
    </span>
  );
}
