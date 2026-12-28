## 1. Base

- [x] 1.1 `runTool`: entrada padrão, saída em `Buffer` e cancelamento por `AbortSignal`, sem mudar as chamadas atuais; testes com processo real (entrada, bytes, cancelar encerra a árvore)
- [x] 1.2 `src/main/git/git-runner.ts`: escolha entre Git do sistema e do WSL extraída de `GitStatusProvider`, versão mínima e limites de tempo; testes dos argumentos nos dois casos
- [x] 1.3 `RepoWatcher` extraído de `StatusService`, com contagem de uso, worktrees e caminhos de Linux e macOS; testes em repositório temporário e e2e atuais da barra de status passando

## 2. Etapa 1: domínio e main

- [x] 2.1 `src/shared/git/`: leitura de `status --porcelain=v2 -z` (renomeado, conflito, nomes com espaço, acento e quebra de linha) e do diff unificado para exibição, com testes
- [x] 2.2 Schemas e contrato dos canais `git:*` da etapa 1 (caminho relativo sem `..` nem byte nulo, branch, limites), com testes
- [x] 2.3 Montagem dos argumentos em função pura, usada por `git:preview` e pela execução, e ocultação de credenciais no registro; testes com arquivos chamados `*` e `-f`
- [x] 2.4 `GitService`: abrir e fechar painel, status, diff e fila de escrita por repositório; testes em repositórios temporários (sem commits, worktree, índice bloqueado)
- [x] 2.5 Preparar, desfazer preparo e descartar (Lixeira por `DesktopPort`), com testes que conferem disco e índice
- [x] 2.6 Commit com hooks, falha e cancelamento; testes com hook que recusa e hook lento
- [x] 2.7 Branches, fetch, pull (`--ff-only`, merge, rebase) e push; testes com remoto local em pasta temporária (primeiro push, recusado, divergente)
- [x] 2.8 Leitura do log e `src/shared/git/graph.ts` (trilhas, cores, linha das alterações locais, continuação entre páginas); testes de merge, várias raízes, octopus e continuidade
- [x] 2.9 Detalhes e diff de um commit e criação de branch a partir de um hash, com testes
- [x] 2.10 `ipc/handlers/git.ts`, eventos de estado e linha em `composition.ts`; operações em andamento entram na pergunta ao sair do app

## 3. Etapa 1: renderer

- [x] 3.1 `Tab.kind: 'git'`, `git-slice.ts`, layout, workspaces e sessão, com teste de compatibilidade de workspaces antigos
- [x] 3.2 Ação `git.openPanel` (`Ctrl+Shift+G`), paleta e clique na branch da barra de status, com motivo quando indisponível
- [x] 3.3 `GitPanel` com branches, grafo e detalhes, adaptado a painéis estreitos, com estados vazios e de erro
- [x] 3.4 `CommitGraph` virtualizado: trilhas em SVG, etiquetas, alterações locais no topo, seleção mantida ao atualizar, cores dos temas claro e escuro
- [x] 3.5 Interação do grafo: clique, duplo clique na etiqueta, menu (criar branch aqui, trocar, copiar hash) e o mesmo pelo teclado
- [x] 3.6 Lista de arquivos por grupo, com seleção múltipla e arrastar entre preparados e não preparados
- [x] 3.7 `DiffView` virtualizado, com números, sinais, cores dos temas, binário e diff grande
- [x] 3.8 Commit, seletor de branches, sincronização com andamento e cancelar, e "Inserir na linha de comando"
- [x] 3.9 Diálogo de confirmação com o comando e registro de comandos
- [x] 3.10 Linha de comando: dividir o painel com um terminal na raiz do repositório e inserir comandos sem executar

## 4. Etapa 1: verificação

- [x] 4.1 e2e: abrir pela barra de status, grafo com merge e mais de 200 commits, criar branch a partir de um commit, commit feito na linha de comando aparecendo no grafo, comando inserido e não executado, alterar arquivo por fora, ver diff, preparar, commit, hook que recusa, descartar com Esc e confirmando, criar e trocar branch, push e pull com remoto local, restaurar a sessão
- [ ] 4.2 Conferir manualmente uma pasta do WSL e um remoto HTTPS e um SSH reais
- [x] 4.3 README e atalhos; lint, tipos e suítes completas; app empacotado

## 5. Etapa 2: ajustes finos

- [x] 5.1 Separação do diff em trechos por bytes, hash e montagem do patch, com testes (CRLF, Windows-1252, fim sem quebra de linha, arquivo novo e excluído)
- [x] 5.2 Preparar, desfazer preparo e descartar trecho, com resposta `stale`; testes que comparam os bytes do índice
- [x] 5.3 Botões por trecho no `DiffView` e e2e com dois trechos e com diff desatualizado

- [x] 5.4 Corrigir o último commit, com aviso de commit já enviado; testes de só mensagem e só conteúdo
- [x] 5.5 Renomear e excluir branches, tags e remotos, com contagem de commits que seriam perdidos; testes com remoto local
- [x] 5.6 Interface de branches, tags e remotos, e e2e

## 6. Etapa 3: mudar o histórico

- [x] 6.1 Stash (guardar, listar, aplicar, retirar, excluir) com conferência do hash; testes com lista alterada por fora e conflito ao retirar
- [x] 6.2 Stashes na coluna lateral e no grafo, e opção de guardar quando a troca de branch for bloqueada
- [x] 6.3 Detecção da operação em andamento e nomes dos lados; testes de merge, rebase, cherry-pick e revert
- [x] 6.4 Escolher lado, exclusão contra alteração, marcar como resolvido, continuar e abortar; testes em repositórios temporários
- [x] 6.5 Interface de conflitos e e2e de merge resolvido, rebase e abortar
- [x] 6.6 Merge e rebase entre branches: montagem do comando, prévia do antes e depois em função pura, menu da branch; testes em repositórios temporários
- [x] 6.7 Arrastar etiqueta sobre etiqueta com confirmação e e2e de merge, rebase com conflito e arraste cancelado
- [x] 6.8 Reset nas três formas, com lista do que se perde e stash antes; revert e cherry-pick, inclusive de merge; testes em repositórios temporários
- [x] 6.9 Desfazer (hash anterior, `reset --keep`, invalidação quando a branch muda) e push forçado seguro; testes com alterações locais e com remoto que avançou
- [x] 6.10 Menus e diálogos de reset, revert, cherry-pick e Desfazer, com antes e depois; e2e

## 7. Etapa 4: reescrever e investigar

- [ ] 7.1 Plano do rebase interativo em função pura e execução por `sequence.editor`; testes de reordenar, juntar, renomear, remover e conflito no meio, no Windows e no Linux
- [x] 7.2 Cartões do rebase interativo, por mouse e teclado, com prévia; e2e de juntar e cancelar
- [x] 7.3 Histórico de arquivo, blame, busca e reflog, com testes (renomeação, commit fora das branches)
- [x] 7.4 Telas de investigação e e2e de recuperar um commit pelo reflog

## 8. Etapa 5: repositórios e casos especiais

- [x] 8.1 Iniciar e clonar, com destino validado, andamento e cancelamento; testes com remoto local
- [x] 8.2 Worktrees e submódulos, com testes
- [x] 8.3 Bisect guiado e limpeza de arquivos (ignorados desmarcados), com testes
- [x] 8.4 Interfaces e e2e da etapa
- [ ] 8.5 README, `docs/BACKLOG.md`, suítes completas e app empacotado ao fim de cada etapa
