## Why

Em um conflito, o painel Git só permite ficar com um dos lados do arquivo inteiro ou abrir o editor externo e tratar as marcas `<<<<<<<` à mão. Quase sempre a solução é trecho por trecho, e às vezes junta os dois. A release parcial torna isso mais comum, porque copia commits para uma versão mais antiga.

## What Changes

Um editor de conflitos dentro do painel Git, com os dois lados em cima e o resultado embaixo. Entregue em duas etapas, cada uma utilizável sozinha.

**Etapa 1: resolver**
- Os dois lados lado a lado, com o nome de cada um, rolagem conjunta e diferenças destacadas até a palavra.
- Em cada conflito: aceitar um lado, o outro, os dois em qualquer ordem, ou deixar como está.
- Resultado editável, com desfazer, contador do que falta e atalhos para ir ao próximo e ao anterior.
- **Concluir** grava o arquivo e o marca como resolvido. Antes disso, nada muda no disco.
- Vale para merge, rebase, cópia, reversão, stash e release parcial.

**Etapa 2: conforto**
- Mostrar também o texto de antes dos dois lados (a base).
- Cores por linguagem.
- Refazer um conflito já concluído.
- Rascunho que sobrevive a fechar o app.

Fora desta change: autocompletar e análise de erros (o botão **Editar** abre o editor configurado), arquivos binários, submódulos, resolução automática por IA e uso como `git mergetool` a partir de outros programas.

## Capabilities

### New Capabilities
- `merge-editor`: resolver conflitos trecho por trecho dentro do app, com os dois lados e o resultado.

### Modified Capabilities

Nenhuma. As ações atuais de conflito do painel Git continuam.

## Impact

- **Shared:** `src/shared/git/merge.ts` com os trechos, as escolhas e o texto final (regra pura).
- **Main:** leitura das três versões e gravação conferida, nos canais `git:mergeRead` e `git:mergeSave`.
- **Renderer:** visão nova no painel Git e fatia própria.
- **Dependências:** CodeMirror 6 (`@codemirror/state`, `view`, `commands` e, na etapa 2, os pacotes de linguagem), carregado só ao abrir o editor.
