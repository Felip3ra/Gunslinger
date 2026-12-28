## 1. Etapa 1: domínio e main

- [x] 1.1 `src/shared/git/merge.ts`: ler a saída do `merge-file` com rótulo próprio, trechos, escolhas e texto final; testes com marcas no conteúdo, sem base, arquivo sem quebra no fim e conflitos vizinhos
- [x] 1.2 `git:mergeRead`: três versões do índice, nomes dos lados, limites e motivo quando não abre; testes em repositório real com merge, rebase, stash e cópia
- [x] 1.3 Arquivo já mexido por fora: comparar com o que o Git deixou e reconhecer o que falta, com testes
- [x] 1.4 `git:mergeSave`: conferência, gravação e `git add` na fila do repositório; testes que comparam os bytes (CRLF, BOM, Windows-1252, permissões) e com mudança no meio

## 2. Etapa 1: renderer

- [x] 2.1 CodeMirror com versões fixas, carregado sob demanda; conferir a política de segurança, o tamanho do pacote e o tempo de abertura
- [x] 2.2 Resultado editável com faixas de conflito, estado e desfazer juntos
- [x] 2.3 Dois lados com rolagem conjunta, diferenças por palavra e botões por conflito
- [x] 2.4 Contador, próximo e anterior, teclado, leitor de tela e painel estreito
- [x] 2.5 Botão Resolver na lista de conflitos, Concluir, sair e voltar sem perder escolhas
- [x] 2.6 e2e: merge com os quatro tipos de escolha, rebase com os lados certos, mudança por fora e conflito de release parcial
- [ ] 2.7 README, CLAUDE.md, lint, tipos e suítes no CI dos três sistemas (falta só o CI)

## 3. Etapa 2

- [x] 3.1 Mostrar a base
- [x] 3.2 Cores por linguagem, carregadas conforme o arquivo (C#, TypeScript/JavaScript, JSON, HTML/XML, CSS, SQL, YAML)
- [x] 3.3 Refazer com `git checkout --merge`, com confirmação e testes
- [x] 3.4 Rascunho guardado ao fechar o app, descartado se o conflito mudou
- [ ] 3.5 e2e (feitos), manual do site quando a versão sair e suítes no CI
