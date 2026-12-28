import { describe, expect, it } from 'vitest';
import { addIgnore, ignoreLine } from './ignore';
import { addCoAuthor, coAuthorsOf, parseAuthors, typeOf, withType } from './message';

describe('mensagem do commit', () => {
  it('põe, troca e tira o tipo, mantendo o escopo', () => {
    expect(withType('', 'feat')).toBe('feat: ');
    expect(withType('novo botão', 'feat')).toBe('feat: novo botão');
    expect(withType('fix(git)!: erro\n\ncorpo', 'feat')).toBe('feat(git)!: erro\n\ncorpo');
    expect(withType('feat: x', null)).toBe('x');
    expect(typeOf('fix(a): b')).toBe('fix');
    expect(typeOf('nota: b')).toBeNull();
  });

  it('coautores ficam juntos no fim, sem repetir', () => {
    const [bia, leo] = [{ name: 'Bia', email: 'Bia@x.com' }, { name: 'Léo', email: 'leo@x.com' }];
    const one = addCoAuthor('fix: algo', bia);
    expect(one).toBe('fix: algo\n\nCo-authored-by: Bia <Bia@x.com>');
    expect(addCoAuthor(one, leo)).toBe(`${one}\nCo-authored-by: Léo <leo@x.com>`);
    expect(addCoAuthor(one, { ...bia, email: 'bia@X.com' })).toBe(one);
    expect(coAuthorsOf(one)).toEqual(['bia@x.com']);
    expect(addCoAuthor('fix: algo\n\ntexto\n', bia)).toBe('fix: algo\n\ntexto\n\nCo-authored-by: Bia <Bia@x.com>');
  });

  it('autores pela quantidade de commits, sem a própria pessoa', () => {
    expect(parseAuthors('Bia\0b@x\nAna\0a@x\nLéo\0l@x\nLeo\0L@x\n', 'A@x')).toEqual([
      { name: 'Léo', email: 'l@x' },
      { name: 'Bia', email: 'b@x' },
    ]);
  });
});

describe('.gitignore', () => {
  it('monta a linha pelo arquivo, pela pasta ou pela extensão', () => {
    expect(ignoreLine('a/b.log', 'file')).toBe('/a/b.log');
    expect(ignoreLine('a/[x]*.log ', 'file')).toBe('/a/\\[x\\]\\*.log\\ ');
    expect(ignoreLine('a/b/c.log', 'folder')).toBe('/a/b/');
    expect(ignoreLine('c.log', 'folder')).toBeNull();
    expect(ignoreLine('a/c.min.js', 'extension')).toBe('*.js');
    expect(ignoreLine('.env', 'extension')).toBeNull();
    expect(ignoreLine('outro/', 'file')).toBe('/outro/');
  });
  it('acrescenta no fim, na quebra de linha do arquivo', () => {
    expect(addIgnore('', '*.log')).toBe('*.log\n');
    expect(addIgnore('a\r\nb', '*.log')).toBe('a\r\nb\r\n*.log\r\n');
    expect(addIgnore('a\n*.log', '*.log')).toBeNull();
  });
});
