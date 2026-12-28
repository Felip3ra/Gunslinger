import { renderToString } from 'react-dom/server';
import { Home } from './home/home';
import content from './manual/content.html?raw';
import { Manual } from './manual/manual';
import { TOC } from './manual/toc';

/** HTML pronto de cada página, para prerender.mjs. */
export function render(): Record<string, string> {
  const sections = [...content.matchAll(/<h2 id="([^"]+)"/g)].map((m) => m[1]!).sort();
  const listed = TOC.flatMap((g) => g.links.map(([id]) => id)).sort();
  if (sections.join() !== listed.join()) throw new Error(`Sumário (toc.ts) e seções do manual não batem:\n${listed.join()}\n${sections.join()}`);
  return { 'index.html': renderToString(<Home />), 'manual.html': renderToString(<Manual content={content} />) };
}
