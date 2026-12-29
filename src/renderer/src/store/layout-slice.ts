import type { StateCreator } from 'zustand';
import { BROADCAST_OFF, type BroadcastState } from '@shared/broadcast';
import { containsPane, pane, panesOf, removePane, splitPane, type LayoutNode, type SplitDirection } from '../layout/layout';

/** Uma aba da barra de abas: um ou mais painéis organizados em árvore. */
export interface TabGroup {
  id: string;
  root: LayoutNode;
  /** Último painel ativo do grupo (volta a ter o foco quando o grupo é ativado). */
  lastActive: string;
  /** Só em memória: reabrir o app ou um workspace começa desligado. */
  broadcast: BroadcastState;
  /** O painel ativo cobre os outros da aba, que continuam vivos por baixo. */
  zoomed: boolean;
}

export interface LayoutSlice {
  groups: TabGroup[];
  /** `after`: painel cuja aba fica logo antes; sem ele, vai para o fim. */
  addGroup(paneKey: string, after?: string): void;
  /** Cria uma aba com um layout já montado (usado ao abrir workspaces). */
  addGroupWithRoot(root: LayoutNode, lastActive: string): void;
  addPaneToGroup(targetKey: string, newKey: string, direction: SplitDirection): void;
  /** Tira o painel do seu grupo (o grupo some se ficar vazio). */
  removePaneFromGroups(key: string): void;
  setGroupRoot(groupId: string, root: LayoutNode): void;
  markLastActive(key: string): void;
  setZoomed(groupId: string, on: boolean): void;
  /** Ligar começa sempre com todos os painéis. */
  setBroadcast(groupId: string, on: boolean): void;
  /** Tira o painel da transmissão ou o devolve. */
  toggleBroadcastPane(key: string): void;
}

let groupCounter = 0;

export const createLayoutSlice: StateCreator<LayoutSlice, [], [], LayoutSlice> = (set) => ({
  groups: [],
  addGroup: (paneKey, after) =>
    set((s) => {
      const groups = [...s.groups];
      const at = after ? groups.findIndex((g) => containsPane(g.root, after)) : -1;
      groups.splice(at < 0 ? groups.length : at + 1, 0, { id: `group-${++groupCounter}`, root: pane(paneKey), lastActive: paneKey, broadcast: BROADCAST_OFF, zoomed: false });
      return { groups };
    }),
  addGroupWithRoot: (root, lastActive) => set((s) => ({ groups: [...s.groups, { id: `group-${++groupCounter}`, root, lastActive, broadcast: BROADCAST_OFF, zoomed: false }] })),
  addPaneToGroup: (targetKey, newKey, direction) =>
    set((s) => ({
      groups: s.groups.map((g) => (containsPane(g.root, targetKey) ? { ...g, root: splitPane(g.root, targetKey, newKey, direction), lastActive: newKey, zoomed: false } : g)),
    })),
  removePaneFromGroups: (key) =>
    set((s) => ({
      groups: s.groups.flatMap((g) => {
        if (!containsPane(g.root, key)) return [g];
        const root = removePane(g.root, key);
        if (!root) return [];
        // Sobrou um painel: dividir de novo não pode voltar a transmitir sozinho.
        const broadcast = panesOf(root).length < 2 ? BROADCAST_OFF : { ...g.broadcast, excluded: g.broadcast.excluded.filter((k) => k !== key) };
        return [{ ...g, root, lastActive: g.lastActive === key ? '' : g.lastActive, broadcast, zoomed: false }];
      }),
    })),
  setGroupRoot: (groupId, root) => set((s) => ({ groups: s.groups.map((g) => (g.id === groupId ? { ...g, root } : g)) })),
  markLastActive: (key) => set((s) => ({ groups: s.groups.map((g) => (containsPane(g.root, key) ? { ...g, lastActive: key } : g)) })),
  setZoomed: (groupId, zoomed) => set((s) => ({ groups: s.groups.map((g) => (g.id === groupId ? { ...g, zoomed } : g)) })),
  setBroadcast: (groupId, on) => set((s) => ({ groups: s.groups.map((g) => (g.id === groupId ? { ...g, broadcast: { on, excluded: [] } } : g)) })),
  toggleBroadcastPane: (key) =>
    set((s) => ({
      groups: s.groups.map((g) => {
        if (!containsPane(g.root, key)) return g;
        const { excluded } = g.broadcast;
        return { ...g, broadcast: { ...g.broadcast, excluded: excluded.includes(key) ? excluded.filter((k) => k !== key) : [...excluded, key] } };
      }),
    })),
});

/** Grupo que contém o painel. */
export function groupOf(groups: TabGroup[], key: string | null): TabGroup | undefined {
  return key ? groups.find((g) => containsPane(g.root, key)) : undefined;
}
