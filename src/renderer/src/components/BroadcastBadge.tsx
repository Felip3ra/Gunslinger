import { useStore } from '../store';

/** Selo do painel enquanto a aba transmite; o clique tira ou devolve o painel. */
export function BroadcastBadge({ tabKey, excluded }: { tabKey: string; excluded: boolean }): JSX.Element {
  return (
    <button
      className={`broadcast-badge ${excluded ? 'excluded' : ''}`}
      data-testid="broadcast-badge"
      title={excluded ? 'Clique para voltar à transmissão' : 'Clique para tirar este painel da transmissão'}
      // Sem roubar o foco do terminal em que se está digitando.
      onMouseDown={(e) => {
        e.preventDefault();
        e.stopPropagation();
      }}
      onClick={() => useStore.getState().toggleBroadcastPane(tabKey)}
    >
      {excluded ? 'Fora da transmissão' : 'Transmitindo'}
    </button>
  );
}
