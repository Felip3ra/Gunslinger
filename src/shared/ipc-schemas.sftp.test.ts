import { describe, expect, it } from 'vitest';
import { invokeSchemas } from './ipc-schemas';

const ok = (channel: keyof typeof invokeSchemas, value: unknown): boolean => invokeSchemas[channel].safeParse(value).success;

describe('canais sftp:*', () => {
  it('recusa byte nulo, listas vazias e caminhos longos demais', () => {
    expect(ok('sftp:list', { panelId: 'p', side: 'remote', path: '/var/log' })).toBe(true);
    expect(ok('sftp:list', { panelId: 'p', side: 'remote', path: null })).toBe(true);
    expect(ok('sftp:list', { panelId: 'p', side: 'remote', path: '/etc\0/x' })).toBe(false);
    expect(ok('sftp:list', { panelId: 'p', side: 'outro', path: '/' })).toBe(false);
    expect(ok('sftp:delete', { panelId: 'p', side: 'local', paths: [] })).toBe(false);
    expect(ok('sftp:delete', { panelId: 'p', side: 'local', paths: ['a'.repeat(4097)] })).toBe(false);
    expect(ok('sftp:mkdir', { panelId: 'p', side: 'local', dir: 'C:\\', name: 'a\0' })).toBe(false);
  });
  it('modo só até 7777', () => {
    const chmod = { panelId: 'p', paths: ['/a'], recursive: null };
    expect(ok('sftp:chmod', { ...chmod, mode: 0o744 })).toBe(true);
    expect(ok('sftp:chmod', { ...chmod, mode: 0o10000 })).toBe(false);
  });
});
