## Why
O painel Git já faz o trabalho pesado, mas o dia a dia ainda sai do app: abrir um arquivo, ver por que os testes do GitHub falharam, publicar a página da release, digitar um comando que não tem botão e voltar ao projeto de ontem.

## What Changes
- O painel Git abre ao lado do terminal ou numa aba, e qualquer painel pode ser ampliado.
- Campo para digitar um comando do Git, com aviso do que pode se perder.
- Do editor de conflitos, direto ao próximo arquivo em conflito.
- Testes do GitHub no painel: acompanhar, ler o log do que falhou e rodar de novo.
- Página da release no GitHub publicada pela Nova release, que ganha busca nos commits.
- Arquivos abertos e editados numa aba do app.
- Tela inicial com os repositórios recentes.

## Capabilities
### New Capabilities
- `file-editor`: abrir, editar e salvar arquivos numa aba.
- `start-screen`: repositórios recentes, abertos com um clique.
### Modified Capabilities
- `git-panel`: lugar do painel, comando digitado, próximo conflito e testes do GitHub.
- `release-builder`: busca nos commits e página no GitHub.

## Impact
Novos `src/main/files/`, `src/main/session/recent-repos.ts`, `src/shared/git/typed.ts` e `src/shared/pulls/runs.ts`; os serviços de pull request e de release; abas novas (`file` e `home`). Dependência nova: `@codemirror/search`, da mesma família do editor de conflitos.
