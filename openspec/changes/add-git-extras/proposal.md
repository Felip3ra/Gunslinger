## Why

O painel Git já faz as operações do dia a dia, mas ainda obriga a sair do app para o que vem em volta delas: preparar só parte de um trecho, comparar duas branches, ler um diff grande e abrir ou acompanhar um pull request.

## What Changes

- Pull requests do GitHub (`gh`) e do Azure DevOps (`az`): listar os abertos, ver os testes e abrir um novo.
- Preparar, desfazer e descartar linhas soltas de um trecho.
- Comparar duas branches, tags ou commits.
- Diff lado a lado, sem mudanças de espaço, com as palavras alteradas em destaque e prévia de imagens.
- Busca automática opcional no remoto, com aviso.
- Ajuda no commit: tipo, coautor, modelos e ignorar um arquivo novo.
- Conflitos: aviso antes de juntar, soluções anteriores, conflitos só de espaço e um lado para vários arquivos.

O pull request da release fica em `add-release-builder`.

## Capabilities

### New Capabilities

### Modified Capabilities
- `git-panel`: pull requests, linhas soltas, comparação, opções do diff, busca automática, ajuda no commit e nos conflitos.

## Impact

- `src/shared/pulls`, `src/main/pulls`, `src/shared/git`, `src/main/git`, painel Git e configurações.
- `gh` e `az` são opcionais: sem eles, só os pull requests ficam indisponíveis, com a explicação.
