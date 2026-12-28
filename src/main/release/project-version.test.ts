import { describe, expect, it } from 'vitest';
import { declaredVersion, withVersion } from './project-version';

const swap = (path: string, text: string): string | undefined => withVersion(path, Buffer.from(text, 'utf8'), '2.0.0')?.toString('utf8');

describe('versão nos arquivos do projeto', () => {
  it('package.json: só o valor muda, com BOM, CRLF, tabulação e acentos', () => {
    const text = '\uFEFF{\r\n\t"name": "loja-é",\r\n\t"config": { "version": "9.9.9" },\r\n\t"version" : "1.4.0",\r\n\t"list": [1, {"version": "8.0.0"}, "a\\"}"]\r\n}\r\n';
    expect(declaredVersion('app/package.json', Buffer.from(text, 'utf8'))).toBe('1.4.0');
    expect(swap('package.json', text)).toBe(text.replace('1.4.0', '2.0.0'));
  });

  it('package-lock.json: a raiz e o pacote raiz, nunca as dependências', () => {
    const text = JSON.stringify({ name: 'a', version: '1.4.0', packages: { '': { name: 'a', version: '1.4.0' }, 'node_modules/b': { version: '1.4.0' } } }, null, 2);
    expect(JSON.parse(swap('package-lock.json', text)!)).toEqual({ name: 'a', version: '2.0.0', packages: { '': { name: 'a', version: '2.0.0' }, 'node_modules/b': { version: '1.4.0' } } });
  });

  it('csproj: ignora comentário, pacote e versão calculada', () => {
    const text = '<Project>\r\n  <!-- <Version>0.0.1</Version> -->\r\n  <PropertyGroup>\r\n    <Version> 1.4.0 </Version>\r\n  </PropertyGroup>\r\n  <PackageReference Include="X" Version="1.4.0" />\r\n</Project>';
    expect(swap('src/Loja.csproj', text)).toBe(text.replace('> 1.4.0 <', '> 2.0.0 <'));
    expect(declaredVersion('a.csproj', Buffer.from('<Version>$(Base)</Version>'))).toBeNull();
  });

  it('sem versão ou malformado: não mexe', () => {
    for (const text of ['{"name":"a"}', '{"version": 3}', '{', '', '[]', '{"a" "b"}', '{"version']) expect(withVersion('package.json', Buffer.from(text), '2.0.0'), text).toBeNull();
  });
});
