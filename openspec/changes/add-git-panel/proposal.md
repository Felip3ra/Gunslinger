## Why

O Gunslinger já mostra a branch na barra de status, mas para ver o que mudou, preparar só parte de um arquivo ou entender o histórico é preciso digitar vários comandos ou abrir outro programa. Um painel Git visual mostra o repositório como um desenho (commits, branches e alterações locais) e permite agir clicando e arrastando nele, sem esconder qual comando foi executado.

## What Changes

O painel é um novo tipo de painel do layout, como o SFTP, entregue em cinco etapas. Cada etapa pode ser publicada sozinha.

**Etapa 1: o repositório desenhado (primeira versão)**
- **Grafo como tela principal**: cada branch com sua cor, commits ligados aos pais, etiquetas de branches e tags, e as alterações locais como o primeiro ponto do desenho.
- **Agir no desenho**: clicar em um commit mostra arquivos e diff; duplo clique na etiqueta troca de branch; o botão direito cria uma branch a partir de qualquer commit.
- Abrir o painel pela barra de status, pela paleta ou por `Ctrl+Shift+G`, em aba ou dividindo a tela.
- Lista de arquivos alterados (preparados, não preparados e novos) com diff colorido.
- Preparar e desfazer preparo por arquivo ou todos, por botão ou arrastando entre os grupos; descartar alterações de um arquivo, com confirmação.
- Commit do que está preparado, com a saída dos hooks.
- Trocar e criar branch; buscar (fetch), pull e push.
- Registro dos comandos que o painel executou.

**Etapa 2: ajustes finos**
- Preparar, desfazer preparo e descartar por trecho do diff.
- Corrigir o último commit (amend).
- Renomear e excluir branches, criar e excluir tags, gerenciar remotos.

**Etapa 3: mudar o histórico**
- Arrastar a etiqueta de uma branch sobre outra para fazer merge ou rebase, com o antes e o depois e confirmação.
- Levar a branch a outro commit (reset), manter ou descartar o conteúdo, reverter commits e copiar commits (cherry-pick).
- Desfazer a última dessas operações e push forçado seguro, com confirmação.
- Stash, também no grafo, e resolução de conflitos.

**Etapa 4: reescrever e investigar**
- Rebase interativo com cartões: reordenar, juntar, renomear e remover commits arrastando.
- Histórico e autoria por linha (blame) de um arquivo, busca no histórico e reflog para recuperar commits.

**Etapa 5: repositórios e casos especiais**
- Iniciar e clonar repositórios, worktrees, submódulos, bisect guiado e limpeza de arquivos novos e ignorados.

**Todos os comandos, desde a etapa 1**: o painel abre uma linha de comando, um terminal de verdade na pasta do repositório. Qualquer comando do Git funciona nela, inclusive os interativos e os que não têm botão, e o desenho se atualiza em seguida. Cada ação visual também pode ser inserida ali para ser conferida ou ajustada antes de rodar.

Fora desta change: pull requests, repositórios em servidores SSH e preparar linhas avulsas pelo desenho (na linha de comando, `git add -p` faz isso).

## Capabilities

### New Capabilities
- `git-panel`: painel para ver e alterar o repositório Git da pasta atual: grafo interativo do histórico, alterações, diff, commit, branches, sincronização, reescrita do histórico, stash, conflitos e linha de comando para qualquer comando do Git.

### Modified Capabilities
_Nenhuma._

## Impact

- **Shared**: interpretação do status completo, do diff e do log; desenho das trilhas do grafo; montagem do comando mostrado; schemas e canais `git:*`.
- **Main**: `src/main/git/` (serviço, fila por repositório, operações); `runTool` ganha entrada padrão, saída em bytes e cancelamento; a execução do Git e a observação do repositório saem de `src/main/status/` para serem usadas pelos dois recursos.
- **Renderer**: fatia `git`, `GitPanel.tsx` e componentes, `Tab.kind: 'git'`, `workspacePaneSchema.git`, ação `git.openPanel` e clique na branch da barra de status.
- **Sistema**: exige Git 2.25 ou mais novo. Nenhuma dependência nova no app.
