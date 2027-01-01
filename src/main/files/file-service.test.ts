import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { FILE_MAX_BYTES } from '@shared/files';
import { FileService } from './file-service';

let dir: string;
let service: FileService;
const at = (name: string): string => join(dir, name);
const open = async (name: string, content: string | Buffer) => {
  writeFileSync(at(name), content);
  const r = await service.open(at(name));
  if (!r.ok) throw new Error(r.message);
  return r;
};
const save = (id: string, text: string, over = {}) => service.save({ id, text, overwrite: false, toUtf8: false, ...over });

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'gs-files-'));
  service = new FileService();
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe('FileService', () => {
  it('mantém BOM e fins de linha do Windows', async () => {
    const { id, text, format } = await open('a.cs', '\uFEFFum\r\ndois\r\n');
    expect([text, format]).toEqual(['um\r\ndois\r\n', { eol: '\r\n', bom: true, encoding: 'utf-8', mixed: false }]);
    expect(await save(id, 'um\ntrês\n')).toEqual({ ok: true });
    expect(readFileSync(at('a.cs'), 'utf8')).toBe('\uFEFFum\r\ntrês\r\n');
    // Salvar de novo não é visto como mudança de fora.
    expect(await service.changed(id)).toBe(false);
    expect(await save(id, 'x')).toEqual({ ok: true });
  });
  it('mantém Windows-1252 e pede para trocar de codificação', async () => {
    const { id, text, format } = await open('a.txt', Buffer.from([0x61, 0xe7, 0xe3, 0x6f]));
    expect([text, format.encoding]).toEqual(['ação', 'windows-1252']);
    await save(id, 'coração');
    expect(readFileSync(at('a.txt'), 'latin1')).toBe('coração');
    expect(await save(id, 'ação →')).toMatchObject({ ok: false, reason: 'encoding' });
    expect(readFileSync(at('a.txt'), 'latin1')).toBe('coração');
    expect(await save(id, 'ação →', { toUtf8: true })).toEqual({ ok: true });
    expect(readFileSync(at('a.txt'), 'utf8')).toBe('ação →');
  });
  it('não passa por cima do que outro programa gravou', async () => {
    const { id } = await open('a.txt', 'um\n');
    writeFileSync(at('a.txt'), 'de fora\n');
    expect(await service.changed(id)).toBe(true);
    expect(await save(id, 'meu\n')).toMatchObject({ ok: false, reason: 'changed' });
    expect(readFileSync(at('a.txt'), 'utf8')).toBe('de fora\n');
    expect(await save(id, 'meu\n', { overwrite: true })).toEqual({ ok: true });
    rmSync(at('a.txt'));
    expect(await save(id, 'meu\n')).toMatchObject({ ok: false, reason: 'changed', message: expect.stringContaining('apagado') });
  });
  it('recusa binário, pasta, grande demais, relativo e ausente', async () => {
    writeFileSync(at('b.bin'), Buffer.from([1, 0, 2]));
    writeFileSync(at('g.txt'), Buffer.alloc(FILE_MAX_BYTES + 1, 'a'));
    expect(await service.open(at('b.bin'))).toMatchObject({ reason: 'unsupported' });
    expect(await service.open(at('g.txt'))).toMatchObject({ reason: 'unsupported' });
    expect(await service.open(dir)).toMatchObject({ reason: 'unsupported' });
    expect(await service.open('a.txt')).toMatchObject({ reason: 'error' });
    expect(await service.open(at('nada'))).toMatchObject({ reason: 'missing' });
  });
  it('avisa da mistura de fins de linha e diz o que se perde ao sair', async () => {
    const { id, format } = await open('a.txt', 'um\r\ndois\r\ntres\n');
    expect(format).toMatchObject({ eol: '\r\n', mixed: true });
    service.setDirty(id, true);
    expect(service.unsaved()).toEqual(['a.txt']);
    service.close(id);
    expect(service.unsaved()).toEqual([]);
    expect(await save(id, 'x')).toMatchObject({ ok: false, reason: 'error' });
  });
});
