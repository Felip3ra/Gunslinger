import { broadcastTargets, canBroadcast, isMultiLine, type BroadcastPane } from '@shared/broadcast';
import { panesOf } from './layout/layout';
import { askDialog, groupOf, useStore, type AppState, type TabGroup } from './store';
import { terminals } from './terminal/terminal-registry';

const PREVIEW_LINES = 8;

export function panesOfGroup(s: Pick<AppState, 'tabs'>, group: TabGroup): BroadcastPane[] {
  return panesOf(group.root).flatMap((key) => {
    const tab = s.tabs.find((t) => t.key === key);
    return tab ? [{ key, terminal: tab.kind === 'local' || tab.kind === 'ssh', live: tab.status === 'running' && !!tab.sessionId }] : [];
  });
}

/** Painéis que também recebem o que for digitado em `key`. */
function peersOf(key: string): string[] {
  const s = useStore.getState();
  const group = groupOf(s.groups, key);
  return group?.broadcast.on ? broadcastTargets(group.broadcast, key, panesOfGroup(s, group)) : [];
}

export function toggleBroadcast(groupId?: string): void {
  const s = useStore.getState();
  const group = groupId ? s.groups.find((g) => g.id === groupId) : groupOf(s.groups, s.activeKey);
  if (!group) return;
  if (!group.broadcast.on && !canBroadcast(panesOfGroup(s, group))) return s.pushNotice('info', 'Divida a aba em dois ou mais terminais para transmitir.');
  s.setBroadcast(group.id, !group.broadcast.on);
}

/** Colagem de várias linhas com a transmissão ligada: pergunta antes. */
async function confirmPaste(key: string, text: string, count: number): Promise<void> {
  const lines = text.replace(/[\r\n]+$/, '').split(/\r\n|\r|\n/);
  const shown = lines.slice(0, PREVIEW_LINES).join('\n');
  const choice = await askDialog({
    title: 'Colar em vários painéis',
    message: `Você está transmitindo para ${count} painéis. O texto tem ${lines.length} linhas:`,
    detail: lines.length > PREVIEW_LINES ? `${shown}\n… e mais ${lines.length - PREVIEW_LINES}` : shown,
    buttons: [
      { label: 'Cancelar', value: 'cancel' },
      { label: `Colar em ${count} painéis`, value: 'all' },
      { label: 'Colar só neste painel', value: 'one', primary: true },
    ],
  });
  if (choice === 'all') terminals.paste(key, text);
  else if (choice === 'one') terminals.localOnly(() => terminals.paste(key, text));
  terminals.focus(key);
}

export function wireBroadcast(): void {
  terminals.setBroadcast(peersOf, (key, text) => {
    const peers = peersOf(key);
    if (peers.length === 0 || !isMultiLine(text)) return false;
    void confirmPaste(key, text, peers.length + 1);
    return true;
  });
}
