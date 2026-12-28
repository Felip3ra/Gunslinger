import { canBroadcast, participates } from '@shared/broadcast';
import { panesOfGroup, toggleBroadcast } from '../broadcast';
import { useStore } from '../store';
import { closeGroup, profileName } from '../tabs';
import { ContextMenu, type MenuAt } from './ContextMenu';
import { DropdownMenuCheckboxItem, DropdownMenuItem } from './ui/dropdown-menu';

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
      <DropdownMenuItem
        disabled={!enabled}
        title={enabled ? undefined : 'Divida a aba em dois ou mais terminais'}
        onSelect={() => {
          toggleBroadcast(groupId);
          onClose();
        }}
      >
        {broadcast.on ? 'Parar transmissão' : 'Transmitir para todos os painéis'}
      </DropdownMenuItem>
      {broadcast.on &&
        panes
          .filter((p) => p.terminal)
          .map((p, i) => (
            <DropdownMenuCheckboxItem
              key={p.key}
              checked={participates(broadcast, p)}
              onSelect={(e) => {
                // Continua aberto, para marcar vários.
                e.preventDefault();
                useStore.getState().toggleBroadcastPane(p.key);
              }}
            >
              Painel {i + 1}: {profileName(tabs.find((t) => t.key === p.key)!)}
            </DropdownMenuCheckboxItem>
          ))}
      <DropdownMenuItem
        onSelect={() => {
          onClose();
          void closeGroup(groupId);
        }}
      >
        Fechar aba
      </DropdownMenuItem>
    </ContextMenu>
  );
}
