import { describe, expect, it } from 'vitest';
import { BROADCAST_OFF, broadcastTargets, canBroadcast, isMultiLine } from './broadcast';

const pane = (key: string, over: object = {}) => ({ key, terminal: true, live: true, ...over });
const on = (...excluded: string[]) => ({ on: true, excluded });

describe('broadcastTargets', () => {
  const panes = [pane('a'), pane('b'), pane('c')];
  it('desligado ou com um painel só: ninguém', () => {
    expect(broadcastTargets(BROADCAST_OFF, 'a', panes)).toEqual([]);
    expect(broadcastTargets(on(), 'a', [pane('a')])).toEqual([]);
  });
  it('todos os outros; retirados não recebem nem transmitem', () => {
    expect(broadcastTargets(on(), 'b', panes)).toEqual(['a', 'c']);
    expect(broadcastTargets(on('c'), 'a', panes)).toEqual(['b']);
    expect(broadcastTargets(on('a'), 'a', panes)).toEqual([]);
  });
  it('ignora encerrados, desconectados e SFTP', () => {
    expect(broadcastTargets(on(), 'a', [pane('a'), pane('b', { live: false }), pane('s', { terminal: false }), pane('c')])).toEqual(['c']);
  });
  it('precisa de dois terminais; a quebra final não conta como outra linha', () => {
    expect(canBroadcast([pane('a'), pane('s', { terminal: false })])).toBe(false);
    expect(canBroadcast(panes)).toBe(true);
    expect([isMultiLine('ls\r\n'), isMultiLine('a\nb'), isMultiLine('a')]).toEqual([false, true, false]);
  });
});
