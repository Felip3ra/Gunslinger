import { language } from '@codemirror/language';
import { EditorState } from '@codemirror/state';
import { expect, it } from 'vitest';
import { languageOf } from './languages';

it.each([
  ['src/Total.cs', 'csharp'],
  ['a/b.test.tsx', 'typescript'],
  ['x.mjs', 'typescript'],
  ['package.json', 'json'],
  ['Pages/Index.cshtml', 'html'],
  ['Loja.csproj', 'xml'],
  ['app.scss', 'css'],
  ['v1.SQL', 'sql'],
  ['.github/workflows/ci.yml', 'yaml'],
])('%s tem cores de %s', async (path, name) => {
  const state = EditorState.create({ extensions: (await languageOf(path))! });
  expect(state.facet(language)?.name).toBe(name);
});
it('outros ficam sem cores', async () => expect(await languageOf('LEIAME')).toBeNull());
