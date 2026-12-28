# Site do Gunslinger

Duas páginas para a Vercel, a inicial (com o download) e o manual, em React, Tailwind e [shadcn/ui](https://ui.shadcn.com). O build grava o HTML já pronto (`prerender.mjs`), então elas abrem e aparecem nos buscadores sem depender do JavaScript.

```bash
cd site
npm ci
npm run dev                        # http://localhost:5173 e /manual
npm run build && npm run preview   # como vai ao ar
npx shadcn@latest add dialog       # acrescenta um componente em src/components/ui
```

| Arquivo | O que é |
|---|---|
| `src/home/` | página inicial; as perguntas ficam em `faq.tsx` |
| `src/manual/content.html` | texto do manual, em HTML simples. Uma seção nova (`<h2 id>`) entra também em `toc.ts`; o build falha se faltar |
| `src/components/ui/` | componentes do shadcn |
| `src/index.css` | cores do tema e estilo do texto do manual |
| `config.js` | versão de reserva (gravada pelo workflow de release), link do instalador e da API de releases do GitHub (troque `Felip3ra/Gunslinger` se o repositório tiver outro nome) |
| `public/logo.svg` | logo; os PNGs e o `og-image.png` são gerados a partir dele |
| `public/img/` | prints reais do app (Windows) |
| `capture/` | script que gera logo em PNG, `og-image.png` e prints (não vai para o deploy) |

## Atualizar as imagens

```bash
npm run site:capture
```

Faz o build do app, abre o Gunslinger com um projeto de demonstração (.NET + Node + Git em `site/capture/.demo`, ignorado pelo Git) e grava as imagens. Para que nenhum caminho com o seu nome de usuário apareça nos prints, o script cria a junção temporária `C:\src\Loja` e a remove no fim (se `C:\src\Loja` já existir, ele para sem mexer em nada).

## Downloads por sistema

A seção de download consulta a última release do GitHub. Dela saem a versão e o tamanho dos arquivos. Os botões apontam sempre para a última release, por nomes que não mudam (`Gunslinger-Setup.exe`, `Gunslinger-linux-x86_64.AppImage`, `Gunslinger-linux-amd64.deb`, `Gunslinger-mac-arm64.dmg`, `Gunslinger-mac-x64.dmg`); o workflow não publica sem todos eles. Os nomes vêm do `artifactName` em `electron-builder.yml`.

## 1. Publicar os instaladores (GitHub Releases)

A Vercel não aceita arquivos acima de 100 MB por deploy, então o instalador fica no GitHub. O `electron-builder.yml` gera o nome fixo `Gunslinger-Setup.exe`, e o link `releases/latest/download/Gunslinger-Setup.exe` sempre aponta para a última versão.

O workflow `.github/workflows/release.yml` gera, testa e publica os instaladores dos três sistemas: **Actions > Release > Run workflow** (veja "Atualizações" no README principal).

O repositório precisa ser **público** para o download funcionar sem login.

## 2. Publicar o site (Vercel)

Pelo painel: **Add New → Project**, importe o repositório e defina **Root Directory = `site`** (o build está no `vercel.json`). Cada `git push` na branch principal publica o site.

Pela CLI:

```bash
cd site
npx vercel        # primeira vez: cria e liga o projeto
npx vercel --prod
```

O site fica em `https://gunslinger-site.vercel.app` (projeto `gunslinger-site` na Vercel, publicado a cada push no `main`). Se o domínio mudar, troque-o em `og:image` (`index.html` e `manual.html`) e em `homepage` no `package.json`.
