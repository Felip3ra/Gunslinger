import { HighlightStyle, StreamLanguage, syntaxHighlighting } from '@codemirror/language';
import type { Extension } from '@codemirror/state';
import { tags as t } from '@lezer/highlight';

/** Cores por linguagem. Cada uma é um pedaço à parte do app, carregado só quando um arquivo dela é aberto. */
const LOADERS: [RegExp, () => Promise<Extension>][] = [
  [/\.(?:cs|csx)$/i, async () => StreamLanguage.define((await import('@codemirror/legacy-modes/mode/clike')).csharp)],
  [/\.(?:[cm]?[jt]s|[jt]sx)$/i, async () => (await import('@codemirror/lang-javascript')).javascript({ jsx: true, typescript: true })],
  [/(?:\.(?:json|jsonc|webmanifest)|\.(?:eslint|prettier)rc)$/i, async () => (await import('@codemirror/lang-json')).json()],
  [/\.(?:html?|cshtml|razor|vue)$/i, async () => (await import('@codemirror/lang-html')).html()],
  [/\.(?:xml|xaml|axaml|svg|resx|config|props|targets|nuspec|slnx|(?:cs|fs|vb|sql)proj)$/i, async () => (await import('@codemirror/lang-xml')).xml()],
  [/\.(?:css|scss|less)$/i, async () => (await import('@codemirror/lang-css')).css()],
  [/\.sql$/i, async () => (await import('@codemirror/lang-sql')).sql()],
  [/\.ya?ml$/i, async () => (await import('@codemirror/lang-yaml')).yaml()],
];

const style = HighlightStyle.define([
  { tag: [t.keyword, t.modifier, t.operatorKeyword], color: '#ff7b72' },
  { tag: [t.string, t.special(t.string), t.regexp, t.attributeValue], color: '#a5d6ff' },
  { tag: [t.number, t.bool, t.null, t.atom, t.constant(t.name)], color: '#79c0ff' },
  { tag: [t.comment, t.meta], color: '#8b949e', fontStyle: 'italic' },
  { tag: [t.typeName, t.className, t.namespace, t.standard(t.name)], color: '#ffa657' },
  { tag: [t.function(t.variableName), t.function(t.propertyName), t.definition(t.function(t.variableName))], color: '#d2a8ff' },
  { tag: [t.tagName, t.definition(t.propertyName)], color: '#7ee787' },
  { tag: [t.propertyName, t.attributeName], color: '#79c0ff' },
]);

/** null se o arquivo fica sem cores. */
export async function languageOf(path: string): Promise<Extension | null> {
  const load = LOADERS.find(([pattern]) => pattern.test(path))?.[1];
  return load ? [await load(), syntaxHighlighting(style)] : null;
}
