import { describe, expect, it } from 'vitest';
import { searchCommits } from './search';
import type { ReleaseCommit } from './types';

const commit = (hash: string, subject: string, extra: Partial<ReleaseCommit> = {}): ReleaseCommit => ({ hash, subject, author: 'Ana Júlia', date: 0, files: [], breaking: false, children: null, ...extra });
const commits = [
  commit('abcd1234', 'Correção do frete', { files: ['src/frete.ts'] }),
  commit('ef567890', 'Desconto no Pix', { author: 'Beto' }),
  commit('99990000', "Merge branch 'login'", { files: ['src/login.ts', 'src/senha.ts'], children: [commit('11112222', 'Tela de login', { files: ['src/login.ts'] }), commit('33334444', 'Trocar senha', { files: ['src/senha.ts'] })] }),
];
const found = (text: string): string[] => searchCommits(commits, text).map((c) => c.hash);

describe('searchCommits', () => {
  it('acha por mensagem, autor, arquivo e hash, sem acentos nem maiúsculas', () => {
    expect(found('CORRECAO')).toEqual(['abcd1234']);
    expect(found('beto')).toEqual(['ef567890']);
    expect(found('frete.ts')).toEqual(['abcd1234']);
    expect(found('ef56')).toEqual(['ef567890']);
  });
  it('exige todas as palavras, em qualquer ordem', () => {
    expect(found('frete julia')).toEqual(['abcd1234']);
    expect(found('frete beto')).toEqual([]);
  });
  it('mostra o merge por um commit de dentro, só com o que foi achado', () => {
    const [merge] = searchCommits(commits, 'senha');
    expect(merge?.hash).toBe('99990000');
    expect(merge?.children?.map((c) => c.hash)).toEqual(['33334444']);
    expect(searchCommits(commits, 'merge')[0]?.children).toHaveLength(2);
  });
  it('sem texto, mostra tudo', () => expect(found('  ')).toHaveLength(3));
});
