## Context

Motivação em `proposal.md`. O que já existe e condiciona a solução:

- `GitStatusProvider` executa o Git do Windows ou, em pastas `\\wsl.localhost`, o da distribuição, mas só lê branch e "há alterações".
- `runTool` executa sem shell e com timeout, mas não aceita entrada padrão, só devolve texto UTF-8 e não pode ser cancelado.
- `StatusService` observa o repositório com `fs.watch`. No Linux e no macOS `locate` trata todo caminho iniciado por `/` como WSL, então lá o repositório nunca é observado.
- O SFTP já mostrou como um painel sem terminal participa do layout (`Tab.kind`), dos workspaces e da sessão.

## Goals / Non-Goals

**Goals:**
- O renderer pede operações nomeadas; nunca envia argumentos do Git nem texto de patch.
- O grafo é a tela principal, e tudo o que se faz nele também tem botão ou menu, para funcionar pelo teclado.
- O painel mostra o estado real do repositório, mesmo quando ele muda pelo terminal ou por outro programa.
- Cada operação destrutiva mostra antes o comando exato.

**Non-Goals:**
- Reimplementar Git ou usar biblioteca própria (libgit2, isomorphic-git).
- Pedir ou guardar credenciais.
- Um botão para cada comando do Git. Comandos internos (`cat-file`, `update-index`) e opções raras ficam na linha de comando.

## Decisions

### 1. Usar o `git` instalado
Tudo passa pelo executável do usuário, com o ambiente do `EnvironmentService`. Assim valem os hooks, a assinatura, o gerenciador de credenciais e a configuração dele, e o comando mostrado é o mesmo que ele digitaria. Uma biblioteca evitaria processos, mas ignoraria parte disso e traria outro módulo nativo para compilar. Com Git ausente ou anterior a 2.25 (`--pathspec-from-file`), o painel explica o que falta.

### 2. Operações nomeadas e ligadas ao painel
`git:open({ panelId, cwd })` localiza a raiz e o main guarda essa associação; os demais canais recebem só `panelId` e dados da operação. O main monta os argumentos. Proteções:
- Caminhos relativos à raiz, conferidos com o status atual e enviados pela entrada padrão (`--pathspec-from-file=- --pathspec-file-nul`) com `--literal-pathspecs`. Um arquivo chamado `*` ou `-f` é só um arquivo, e a linha de comando não estoura o limite do Windows.
- Nome de branch validado por `git check-ref-format --branch`; início com `-` é recusado.
- Commits só por hash hexadecimal.
- Diffs com `--no-ext-diff --no-textconv`, para que ver um arquivo não execute programas configurados no repositório.

Opções do Git vão como argumentos (`--no-optional-locks`, `-c core.quotePath=false`), e não por variáveis, porque o `wsl.exe` não repassa o ambiente. A exceção é `GIT_TERMINAL_PROMPT=0`, que no WSL vai por `env`.

### 3. Um executor de Git compartilhado
`src/main/git/git-runner.ts` assume a escolha entre Git do Windows e do WSL, hoje dentro de `GitStatusProvider`. `runTool` ganha `input`, saída em `Buffer` e `AbortSignal`. O diff precisa ser tratado em bytes: decodificar como UTF-8 e montar o patch de volta corromperia arquivos em Windows-1252 ou UTF-16. O renderer recebe só uma versão em texto para exibir.

### 4. Leituras concorrentes, escritas em fila
Há uma fila de escrita por repositório (chave: pasta Git), pois duas escritas disputam `index.lock`. Se o lock for de outro programa, a operação falha com "Outro programa está usando o repositório"; o painel nunca apaga o arquivo de lock. Leituras superadas por outra mais nova são descartadas por número de geração.

Limites de tempo: leituras 15 s, escritas locais 60 s, rede 5 min, commit e continuação 15 min (hooks podem rodar testes). Rede, commit e continuação têm botão Cancelar, que encerra a árvore de processos. Depois de qualquer resultado, inclusive cancelamento, o status é relido.

### 5. Trechos identificados, não enviados
Na etapa 2, o main numera os trechos do diff e devolve um hash do diff inteiro. Para preparar um trecho, o renderer manda arquivo, lado, número e hash. O main refaz o diff: se o hash mudou, responde `stale` e o painel recarrega; se não, monta o patch com os bytes originais e usa `git apply --cached` (com `--reverse` para desfazer preparo, e sem `--cached` para descartar). Mandar o patch pelo renderer seria mais simples, mas permitiria aplicar conteúdo arbitrário e perderia a codificação. Linhas avulsas ficam fora: exigem recalcular o cabeçalho e tratar fim de arquivo sem quebra.

### 6. Descartar de forma recuperável quando possível
- Arquivo novo: vai para a Lixeira por `DesktopPort.trashItem`. No WSL não há Lixeira; o diálogo avisa que a exclusão é definitiva e usa `git clean -f` no arquivo.
- Arquivo versionado: `git restore`, que não tem volta; o diálogo diz isso.

O comando do diálogo vem do main (`git:preview`), da mesma função que monta a execução. Assim o texto não diverge do que roda.

### 7. Rede sem perguntas escondidas
Fetch, pull e push rodam sem terminal, com `GIT_TERMINAL_PROMPT=0`. O gerenciador de credenciais e o agente SSH funcionam normalmente. Se faltar autenticação, houver frase-senha ou host desconhecido, o painel mostra a mensagem do Git e "Inserir na linha de comando", que escreve o comando sem executá-lo. Um diálogo próprio de senha foi descartado para o app não lidar com credenciais do Git.

Pull usa `--ff-only`. Se as branches divergiram, o painel pergunta entre merge e rebase, em vez de escolher pelo usuário. Na etapa 1, se isso gerar conflito, o painel mostra a operação em andamento e indica a linha de comando; a resolução chega na etapa 3. Push sem upstream usa `push -u` no remoto escolhido (o único, ou uma pergunta).

### 8. Observação compartilhada
A observação sai de `StatusService` para `RepoWatcher`, com contagem de uso, e passa a funcionar em Linux e macOS (caminhos por `path`, WSL detectado pelo caminho UNC). Em worktrees, também observa a pasta Git comum, onde ficam as refs. Sem observação possível (WSL), o painel atualiza ao receber foco, após suas operações, no fim de comandos do terminal na mesma pasta e pelo botão Atualizar.

### 9. Histórico
`git log --topo-order` com campos separados por NUL, começando em 200 commits. `src/shared/git/graph.ts` atribui trilhas a partir de hashes e pais. Rolar até o fim aumenta o limite e lê de novo desde o topo, em vez de usar `--skip`: um commit feito entre duas páginas deslocaria a lista e repetiria linhas. As trilhas não mudam de coluna, então as linhas já desenhadas continuam iguais. O desenho é SVG por linha, em lista virtualizada. As alterações locais são uma linha extra no topo, ligada ao commit atual. As cores das trilhas saem de uma paleta única, legível em fundos claros e escuros; a branch atual também se distingue por forma e texto, não só pela cor. `git log --graph` foi descartado porque o texto não permite interação nem alinhamento confiável.

### 10. Ações no desenho
Clique só seleciona e nunca altera o repositório. Duplo clique na etiqueta troca de branch, operação que o Git recusa se for perder alterações. As demais ações ficam no menu do botão direito, também aberto pelo teclado.

Na etapa 3, soltar a etiqueta de uma branch sobre outra abre um diálogo com as opções possíveis (merge ou rebase), uma frase dizendo qual branch muda, o desenho simplificado do antes e depois e o comando. Nada roda ao soltar: um arraste acidental não pode mudar o histórico. Quando a branch que muda não é a atual, o diálogo mostra também a troca de branch. O arraste espera a etapa 3 porque merge e rebase podem gerar conflitos, e só nela o painel sabe resolvê-los.

Antes e depois de cada operação o grafo é relido; a posição da rolagem e a seleção são mantidas pelo hash do commit. Transições são curtas e respeitam a preferência do sistema por menos movimento.

### 11. Conflitos com nomes claros
"Ours" e "theirs" se invertem num rebase. O painel usa o nome da branch ou do commit de cada lado. Em conflitos de exclusão, as opções são manter ou excluir o arquivo. "Marcar como resolvido" avisa se restarem marcadores. Todo comando roda com `GIT_EDITOR=:`, que o Git entende como não abrir editor (`core.editor` perderia para a variável do usuário). Escolher um lado pede confirmação, pois perde edições manuais no arquivo.

Stashes são identificados pelo hash: antes de agir, o main confere que `stash@{n}` ainda é ele, porque os números mudam a cada inclusão.

### 12. Todos os comandos por um terminal, não por um canal
"Linha de comando" divide o painel e abre abaixo um terminal local comum na raiz do repositório, com o perfil padrão do usuário. Nada novo é preciso no main: valem o autocompletar, o histórico e os editores interativos, e o `RepoWatcher` atualiza o grafo.

Um canal que recebesse argumentos livres do Git foi descartado. Opções como `-c alias.x='!programa'` permitem executar qualquer coisa, o que quebraria a regra de o renderer não escolher o que roda. No terminal, quem envia o comando é a pessoa, com Enter. Pelo mesmo motivo, "Inserir na linha de comando" escreve o comando e nunca o executa.

### 13. Mudar o histórico com volta
- **Reset**: opções manter preparado (`--soft`), manter nos arquivos (`--mixed`, padrão) e descartar (`--hard`). A última lista os arquivos com alterações não commitadas e oferece guardá-las num stash antes.
- **Desfazer**: antes de merge, rebase, reset, revert, cherry-pick e amend, o main guarda o hash da branch. Desfazer usa `git reset --keep` para esse hash, que se recusa a sobrescrever alterações locais. Depois de um amend ou reset que mantém o conteúdo, usa `--soft` ou `--mixed`, que não tocam nos arquivos: o `--keep` recusaria, pois o conteúdo que saiu dos commits conta como alteração local. Numa operação que parou por conflito, o ponto de partida vem dos arquivos do próprio Git (`sequencer/head`, `rebase-merge/orig-head`), então vale mesmo se ela começou no terminal. Só vale para a última operação e se a branch ainda estiver onde ela a deixou. Depois de um amend ou reset, o conteúdo volta como estava no commit, não o que nunca foi commitado.
- **Commits já enviados**: se a operação mudar commits presentes no remoto, o diálogo avisa e, no reset, sugere revert.
- **Push forçado**: só `--force-with-lease=<branch>:<hash>`, com o hash remoto que o painel mostrou; se alguém enviou algo depois, o Git recusa. O diálogo lista os commits que sairão do remoto. `--force` puro só existe na linha de comando.

### 14. Rebase interativo
Os cartões geram um plano validado no main (hashes do intervalo, ação e ordem). O main grava a lista e as mensagens em arquivos temporários e usa `git rebase -i` com `GIT_SEQUENCE_EDITOR` (que vence a configuração do usuário) copiando a lista pronta; renomear vira `pick` seguido de `commit --amend -F` do arquivo de mensagem. Os arquivos ficam em `gunslinger-rebase`, dentro da pasta do Git, até o rebase acabar: depois de um conflito, Continuar ainda precisa das mensagens. O main confere que cada commit do intervalo aparece uma vez, como mantido ou removido. Commits de merge no intervalo ficam fora da primeira versão, e o painel indica a linha de comando.

### 15. Renderer e layout
Fatia `store/git-slice.ts`; `GitPanel.tsx` com uma tela só: branches à esquerda, grafo no centro e detalhes à direita (do commit ou das alterações locais, com o diff e o campo de commit). Em painéis estreitos, a coluna de branches recolhe e os detalhes passam para baixo do grafo. O painel fica preso ao repositório em que abriu e não segue o `cd` do terminal: mudar de repositório sob o cursor tornaria perigosos os botões. `workspacePaneSchema.git: { cwd } | null`; ao restaurar, abre direto, pois só lê. A mensagem de commit em edição fica na fatia enquanto o painel existir.

Diffs acima de 1 MB ou 5.000 linhas só aparecem depois de "Mostrar mesmo assim", com teto de 16 MB.

### 12. Repositórios e casos especiais
- Clonar e iniciar ficam em `GitSetup`, fora do painel. O destino precisa não existir ou estar vazio; se o clone falha ou é cancelado, sai só o que ele criou.
- Remover worktree mostra alterações, itens ignorados e commits sem branch. A confirmação leva um resumo do estado visto: se ele mudou, nada é removido. Abas abertas na pasta impedem a remoção, que no Windows pararia no meio.
- `git submodule status` é lento no Windows e só roda se houver `.gitmodules`.
- O estado do bisect vem das referências `refs/bisect` e do registro do Git, então uma busca iniciada no terminal também aparece, inclusive com termos próprios. Durante a busca, operações que mudam o histórico são recusadas.
- A limpeza usa a Lixeira, não `git clean`, exceto no WSL. Nada vem marcado, nem os arquivos novos. A soma dos tamanhos tem limite de tempo, e um repositório dentro de uma pasta ignorada é sinalizado.

## Risks / Trade-offs

- [Um commit cancelado pode deixar `index.lock`] → O painel avisa e mostra o caminho; quem remove é o usuário.
- [Repositórios enormes deixam o status lento] → Uma consulta por vez, a última lista continua na tela e, no timeout, há "Tentar de novo".
- [Hooks e filtros do repositório executam programas] → Igual ao terminal. Abrir o painel e ver diffs não aciona hooks, programas de diff ou textconv; `safe.directory` é respeitado.
- [`fs.watch` recursivo no Linux consome muitos observadores] → Fora do Windows e do macOS, observar só a pasta Git e atualizar a árvore ao receber foco.
- [Escopo grande] → Cada etapa é publicável sozinha, e a linha de comando já cobre desde a primeira o que ainda não tem botão.
- [Mensagens do Git no idioma do usuário] → Decisões usam códigos de saída e formatos porcelain; o texto do Git é só exibido.
