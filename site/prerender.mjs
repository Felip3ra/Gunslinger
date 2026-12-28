// Último passo do build: grava o conteúdo pronto nas páginas, para abrir rápido e aparecer nos buscadores.
import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import { render } from './.ssr/entry-server.js';

for (const [page, html] of Object.entries(render())) {
  const path = new URL(`dist/${page}`, import.meta.url);
  const text = readFileSync(path, 'utf8');
  if (!text.includes('<!--app-->')) throw new Error(`${page} sem o lugar do conteúdo`);
  writeFileSync(path, text.replace('<!--app-->', () => html));
}
rmSync(new URL('.ssr', import.meta.url), { recursive: true });
