import { describe, expect, it } from 'vitest';
import { conflictKey, spacesOnly } from './assist';

describe('conflitos só de espaço', () => {
  it.each([
    ['recuo de um lado, mudança do outro', '\tfrete();\n', 'frete();\n', 'frete(pix);\n', 'theirs'],
    ['mudança daqui, linha vazia do outro', 'frete(pix);\n', 'frete();\n', '\nfrete();\n', 'ours'],
    ['os dois com o mesmo conteúdo', '  a;\n', '', '\ta;\n', 'ours'],
    ['os dois mudaram', 'a\n', 'b\n', 'c\n', null],
    ['excluído de um lado e recuado do outro', '', 'a\n', '  a\n', 'ours'],
    ['espaço que separa palavras conta', 'ab\n', 'x\n', 'a b\n', null],
  ] as const)('%s', (_, ours, base, theirs, side) => expect(spacesOnly({ ours, base, theirs })).toBe(side));
});

it('reconhece o mesmo conflito com os lados trocados', () => {
  const c = { ours: 'a\n', base: 'b\n', theirs: 'c\n' };
  expect(conflictKey(c)).toBe(conflictKey({ ours: 'c\n', base: 'b\n', theirs: 'a\n' }));
  expect(conflictKey(c)).not.toBe(conflictKey({ ...c, base: 'x\n' }));
});
