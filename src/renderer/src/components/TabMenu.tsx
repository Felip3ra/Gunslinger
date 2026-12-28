import { canBroadcast, participates } from '@shared/broadcast';
import { panesOfGroup, toggleBroadcast } from '../broadcast';
import { useStore } from '../store';
import { closeGroup, profileName } from '../tabs';
import { ContextMenu, type MenuAt } from './ContextMenu';

/** Menu da aba (botão direito). */
export function TabMenu({ groupId, at, onClose }: { groupId: string; at: MenuAt; onClose: () => void }): JSX.Element | null {
  const group = useStore((s) => s.groups.find((g) => g.id === groupId));
  const tabs = useStore((s) => s.tabs);
  if (!group) return null;
  const panes = panesOfGroup({ tabs }, group);
  const { broadcast } = group;
  const enabled = broadcast.on || canBroadcast(panes);
  return (
    <ContextMenu at={at} onClose={onClose} testId="tab-menu">
      <button
        role="menuitem"
        className="menu-item"
        disabled={!enabled}
        title={enabled ? undefined : 'Divida a aba em dois ou mais terminais'}
        onClick={() => {
          toggleBroadcast(groupId);
          onClose();
        }}
      >
        {broadcast.on ? 'Parar transmissão' : 'Transmitir para todos os painéis'}
      </button>
      {broadcast.on &&
        panes
          .filter((p) => p.terminal)
          .map((p, i) => (
            <button key={p.key} role="menuitemcheckbox" aria-checked={participates(broadcast, p)} className="menu-item" onClick={() => useStore.getState().toggleBroadcastPane(p.key)}>
              {participates(broadcast, p) ? '☑' : '☐'} Painel {i + 1}: {profileName(tabs.find((t) => t.key === p.key)!)}
            </button>
          ))}
      <button
        role="menuitem"
        className="menu-item"
        onClick={() => {
          onClose();
          void closeGroup(groupId);
        }}
      >
        Fechar aba
      </button>
    </ContextMenu>
  );
}
