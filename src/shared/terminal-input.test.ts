import { describe, expect, it } from 'vitest';
import { isTerminalReport } from './terminal-input';

describe('isTerminalReport', () => {
  it.each(['\x1b[12;40R', '\x1b[?1;2c', '\x1b[>0;276;0c', '\x1b[0n', '\x1b[?2026;2$y', '\x1b[I', '\x1b[O', '\x1b[<0;10;5M', '\x1b]11;rgb:0d0d/1111/1717\x1b\\', '\x1bP1$r0m\x1b\\', '\x1b[I\x1b[12;3R'])(
    'resposta automática: %j',
    (data) => expect(isTerminalReport(data)).toBe(true),
  );
  it.each(['a', 'á', '\r', '\x03', '\x1b', '\x1b[A', '\x1bOP', '\x1b[1;5C', '\x1b[1;2R', '\x1b[200~oi\x1b[201~', '\x1bb', '\x1b[3~', ''])('tecla do usuário: %j', (data) => expect(isTerminalReport(data)).toBe(false));
});
