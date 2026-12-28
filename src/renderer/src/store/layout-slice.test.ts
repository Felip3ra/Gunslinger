import { describe, expect, it } from 'vitest';
import { captureLayout, type KeyTree } from '@shared/workspaces';
import { create } from 'zustand';
import { createLayoutSlice, type LayoutSlice } from './layout-slice';

describe('transmissão na aba', () => {
  it('liga, retira painéis, desliga ao sobrar um e não entra no layout salvo', () => {
    const store = create<LayoutSlice>()((...a) => createLayoutSlice(...a));
    const s = store.getState();
    s.addGroup('a');
    s.addPaneToGroup('a', 'b', 'row');
    const group = () => store.getState().groups[0]!;
    expect(group().broadcast).toEqual({ on: false, excluded: [] });
    s.setBroadcast(group().id, true);
    s.toggleBroadcastPane('b');
    expect(group().broadcast).toEqual({ on: true, excluded: ['b'] });
    const layout = captureLayout(group().root as KeyTree, () => ({ profileId: null, cwd: null, projectId: null, command: null, hostId: null, sftp: null, git: null }));
    expect(JSON.stringify(layout)).not.toContain('broadcast');
    s.toggleBroadcastPane('b');
    expect(group().broadcast.excluded).toEqual([]);
    // Ligar de novo começa com todos.
    s.toggleBroadcastPane('b');
    s.setBroadcast(group().id, false);
    s.setBroadcast(group().id, true);
    expect(group().broadcast.excluded).toEqual([]);
    s.removePaneFromGroups('b');
    expect(group().broadcast.on).toBe(false);
  });
});
