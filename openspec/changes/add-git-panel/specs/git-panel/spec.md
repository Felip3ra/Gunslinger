## Purpose

Permite ver e alterar o repositório Git da pasta atual em um painel ao lado do terminal, com controle explícito de cada operação e do comando que ela executa.

## ADDED Requirements

### Requirement: Abrir o painel Git
O painel SHALL abrir pelo clique na branch da barra de status, pela paleta e por um atalho configurável (padrão Ctrl+Shift+G), para o repositório da pasta da aba local ativa, em uma aba ou dividindo a tela. O painel SHALL mostrar a pasta do repositório e continuar nele mesmo que o terminal mude de pasta. Em abas SSH e SFTP a ação SHALL ficar desabilitada com o motivo.

#### Scenario: Abrir a partir de uma subpasta
- **GIVEN** um terminal na pasta `src` de um repositório
- **WHEN** o usuário clica na branch da barra de status
- **THEN** o painel abre com as alterações do repositório inteiro

#### Scenario: Pasta sem repositório
- **WHEN** o usuário abre o painel em uma pasta fora de um repositório
- **THEN** o painel informa que a pasta não é um repositório Git, sem criar nada nela

#### Scenario: Git ausente ou antigo
- **WHEN** o Git não é encontrado ou é anterior à versão 2.25
- **THEN** o painel informa o que falta e a versão mínima

### Requirement: Painel Git no layout
O painel SHALL participar de foco, divisão, redimensionamento e fechamento como os demais. Ações exclusivas de terminal SHALL ficar desabilitadas nele. Workspaces e a sessão restaurada SHALL guardar o painel pela pasta. Fechar o painel com uma operação em andamento SHALL pedir confirmação.

#### Scenario: Restaurar a sessão
- **GIVEN** um terminal com o painel Git dividido à direita
- **WHEN** o usuário fecha e reabre o app
- **THEN** os dois painéis voltam, e o painel Git mostra o estado atual do mesmo repositório

### Requirement: Grafo do repositório
A tela principal do painel SHALL ser um grafo com os commits ligados aos pais, uma cor por trilha, etiquetas de branches locais, remotas e tags, mensagem, autor e data. A branch atual SHALL ser destacada também por forma ou texto. As alterações locais SHALL aparecer como o primeiro item, ligado ao commit atual, com a quantidade de arquivos. O grafo SHALL mostrar todas as branches ou só a atual e carregar mais ao rolar.

#### Scenario: Merge no grafo
- **GIVEN** um histórico com uma branch incorporada por merge
- **WHEN** o usuário abre o painel
- **THEN** o commit de merge aparece ligado aos dois pais, em trilhas distintas

#### Scenario: Continuar ao rolar
- **GIVEN** um repositório com mais de 200 commits
- **WHEN** o usuário rola até o fim da lista
- **THEN** os commits seguintes aparecem com as trilhas contínuas e sem repetição

#### Scenario: Commit feito no terminal
- **GIVEN** o painel aberto em um repositório local
- **WHEN** o usuário faz um commit pelo terminal
- **THEN** o commit aparece no grafo sem ação no painel

### Requirement: Interagir com o grafo
Selecionar um commit SHALL mostrar a mensagem completa, os arquivos e seus diffs, e selecionar as alterações locais SHALL mostrar os arquivos alterados e o campo de commit. Um clique simples MUST NOT alterar o repositório. Duplo clique na etiqueta de uma branch SHALL trocar para ela. O menu de um commit SHALL permitir criar uma branch a partir dele e copiar o hash. Toda ação do grafo SHALL estar disponível também pelo teclado.

#### Scenario: Ver o que um commit mudou
- **WHEN** o usuário clica em um commit
- **THEN** os arquivos e o diff daquele commit aparecem ao lado, e a branch atual não muda

#### Scenario: Branch a partir de um commit antigo
- **WHEN** o usuário escolhe "Criar branch aqui" em um commit e informa um nome válido
- **THEN** a branch é criada naquele commit e a etiqueta aparece nele

#### Scenario: Usar sem mouse
- **WHEN** o usuário percorre o grafo com as setas e abre o menu pelo teclado
- **THEN** as mesmas ações do botão direito ficam disponíveis

### Requirement: Qualquer comando do Git
O painel SHALL oferecer uma linha de comando na raiz do repositório onde qualquer comando do Git, inclusive interativo, possa ser digitado. O grafo e os arquivos SHALL refletir o resultado sem ação adicional em repositórios locais. As ações do painel que alteram o repositório SHALL poder ser inseridas nela sem serem executadas.

#### Scenario: Comando sem botão
- **GIVEN** a linha de comando do painel aberta
- **WHEN** o usuário executa `git commit --allow-empty -m "teste"`
- **THEN** o commit aparece no grafo

#### Scenario: Conferir antes de rodar
- **WHEN** o usuário escolhe "Inserir na linha de comando" na confirmação de uma ação
- **THEN** o comando aparece no prompt e o repositório não muda até o usuário teclar Enter

### Requirement: Arquivos alterados
O painel SHALL listar separadamente arquivos com conflito, preparados, não preparados e novos, com o tipo da alteração e, em renomeações, o nome antigo. Um arquivo preparado e alterado de novo SHALL aparecer nos dois grupos. A lista SHALL se atualizar após alterações feitas por outros programas e oferecer Atualizar.

#### Scenario: Alteração feita no editor
- **GIVEN** o painel aberto em um repositório local sem alterações
- **WHEN** outro programa salva um arquivo versionado
- **THEN** o arquivo aparece como não preparado sem ação do usuário

#### Scenario: Nome com espaços e acentos
- **WHEN** existe um arquivo novo chamado `relatório final.txt`
- **THEN** o nome aparece corretamente e o arquivo pode ser preparado

### Requirement: Diff colorido
Selecionar um arquivo SHALL mostrar o diff do grupo selecionado, com números de linha e com adições e remoções distinguíveis por cor e por sinal. Arquivos novos SHALL mostrar o conteúdo como adição. Arquivos binários SHALL ser identificados sem mostrar o conteúdo. Diffs muito grandes SHALL aparecer só após pedido. Mostrar um diff MUST NOT executar programas de diff configurados no repositório.

#### Scenario: Arquivo nos dois grupos
- **GIVEN** um arquivo com uma alteração preparada e outra não preparada
- **WHEN** o usuário o seleciona no grupo preparado
- **THEN** o diff mostra só a alteração preparada

#### Scenario: Diff muito grande
- **WHEN** o usuário seleciona um arquivo com mais de 5.000 linhas alteradas
- **THEN** o painel informa o tamanho e oferece "Mostrar mesmo assim"

### Requirement: Preparar e desfazer preparo por arquivo
O painel SHALL preparar e desfazer o preparo de um arquivo, de vários selecionados ou de todos, por botão ou arrastando entre os grupos, sem mudar o conteúdo dos arquivos na pasta. SHALL funcionar também antes do primeiro commit.

#### Scenario: Preparar um arquivo
- **WHEN** o usuário prepara um arquivo alterado
- **THEN** ele passa ao grupo preparado e o conteúdo em disco não muda

#### Scenario: Repositório sem commits
- **GIVEN** um repositório recém-criado com um arquivo preparado
- **WHEN** o usuário desfaz o preparo
- **THEN** o arquivo volta ao grupo dos novos e continua em disco

### Requirement: Confirmação de operações destrutivas
Descartar alterações, corrigir commit, fazer merge, rebase, reset, revert ou cherry-pick, forçar push, excluir branch, tag, remoto, worktree ou stash, limpar arquivos, escolher um lado de um conflito e abortar uma operação SHALL pedir confirmação. O diálogo SHALL dizer o que será perdido, se há como recuperar e o comando que será executado. O foco inicial MUST NOT estar no botão que confirma.

#### Scenario: Cancelar o descarte
- **WHEN** o usuário pede para descartar um arquivo e tecla Esc na confirmação
- **THEN** nenhum arquivo é alterado

### Requirement: Descartar alterações de um arquivo
Descartar um arquivo versionado SHALL desfazer só as alterações não preparadas. Descartar um arquivo novo SHALL mandá-lo para a Lixeira; onde não houver Lixeira, a confirmação SHALL avisar que a exclusão é definitiva.

#### Scenario: Descartar preservando o preparado
- **GIVEN** um arquivo com alterações preparadas e outras não preparadas
- **WHEN** o usuário confirma o descarte
- **THEN** só as não preparadas são desfeitas

#### Scenario: Descartar um arquivo novo
- **WHEN** o usuário confirma o descarte de um arquivo novo em uma pasta do Windows
- **THEN** o arquivo sai do repositório e fica na Lixeira

### Requirement: Commit
O painel SHALL criar um commit com o que está preparado e a mensagem digitada, respeitando hooks, assinatura e identidade configurados. Sem mensagem ou sem nada preparado, o botão SHALL ficar desabilitado. Em caso de falha, a mensagem SHALL ser mantida e a saída do Git e dos hooks mostrada. O painel MUST NOT pular hooks. O commit em andamento SHALL poder ser cancelado.

#### Scenario: Commit parcial
- **GIVEN** dois arquivos alterados e um deles preparado
- **WHEN** o usuário escreve a mensagem e faz o commit
- **THEN** o commit contém só o arquivo preparado e o outro continua alterado

#### Scenario: Hook recusa o commit
- **GIVEN** um hook de pre-commit que falha
- **WHEN** o usuário faz o commit
- **THEN** nenhum commit é criado, a saída do hook aparece e a mensagem digitada continua no campo

### Requirement: Branches
O painel SHALL mostrar a branch atual, ou o commit quando não há branch, listar branches locais e remotas com busca, trocar de branch e criar uma nova a partir da atual ou de um commit do grafo. Escolher uma branch remota SHALL criar a local correspondente. Se a troca fosse sobrescrever alterações locais, ela MUST NOT acontecer, e o painel SHALL listar o motivo informado pelo Git.

#### Scenario: Troca bloqueada por alterações
- **GIVEN** alterações locais em um arquivo que difere na branch de destino
- **WHEN** o usuário tenta trocar de branch
- **THEN** a branch não muda, as alterações continuam e o motivo aparece

#### Scenario: Nome inválido
- **WHEN** o usuário tenta criar a branch `minha branch` ou `-f`
- **THEN** o painel recusa o nome e nenhuma branch é criada

### Requirement: Buscar, pull e push
O painel SHALL mostrar quantos commits a branch está à frente e atrás do remoto e oferecer buscar, pull e push, com andamento e cancelamento. O pull SHALL avançar a branch sem criar commits; se as branches divergiram, SHALL perguntar entre merge e rebase. Push de uma branch sem correspondente remoto SHALL criá-la no remoto. O painel MUST NOT acessar a rede sem ação do usuário.

#### Scenario: Primeiro push
- **GIVEN** uma branch local sem correspondente remoto e um único remoto
- **WHEN** o usuário faz push
- **THEN** a branch é criada no remoto e a local passa a acompanhá-la

#### Scenario: Push recusado
- **GIVEN** commits novos no remoto
- **WHEN** o usuário faz push
- **THEN** o remoto não muda e o painel explica que é preciso fazer pull antes

#### Scenario: Branches divergentes
- **GIVEN** commits diferentes na branch local e no remoto
- **WHEN** o usuário faz pull
- **THEN** o painel pergunta entre merge e rebase antes de mudar a branch

### Requirement: Autenticação do Git
As operações de rede SHALL usar os gerenciadores de credenciais e agentes já configurados. O painel MUST NOT pedir nem guardar senhas do Git. Quando for preciso digitar algo, SHALL mostrar a mensagem do Git e oferecer inserir o comando na linha de comando do painel sem executá-lo.

#### Scenario: Falta autenticação
- **WHEN** o push falha por autenticação e o usuário escolhe "Inserir na linha de comando"
- **THEN** o comando aparece no prompt, na pasta do repositório, sem ser executado

### Requirement: Registro de comandos
O painel SHALL listar as operações de escrita e de rede que executou enquanto esteve aberto, com o comando, o resultado e a saída, e permitir copiar o comando. Credenciais em endereços de remotos SHALL ser ocultadas.

#### Scenario: Conferir o que foi executado
- **WHEN** o usuário prepara um arquivo e abre o registro
- **THEN** a operação aparece com o comando Git usado e o resultado

### Requirement: Operações simultâneas
Operações de escrita no mesmo repositório SHALL ser executadas uma por vez, mesmo com dois painéis abertos. Se outro programa estiver usando o repositório, o painel SHALL informar e MUST NOT remover o bloqueio.

#### Scenario: Repositório bloqueado
- **GIVEN** o índice do repositório bloqueado por outro programa
- **WHEN** o usuário prepara um arquivo
- **THEN** o painel informa que o repositório está em uso e o arquivo de bloqueio continua no lugar

### Requirement: Preparar e descartar por trecho
Cada trecho do diff SHALL poder ser preparado, ter o preparo desfeito ou ser descartado, este com confirmação, preservando a codificação e os fins de linha do arquivo. Se o arquivo mudou desde que o diff foi mostrado, a operação MUST NOT ser aplicada, e o diff SHALL ser recarregado.

#### Scenario: Preparar um de dois trechos
- **GIVEN** um arquivo com dois trechos alterados
- **WHEN** o usuário prepara o primeiro
- **THEN** só ele fica preparado e o segundo continua não preparado

#### Scenario: Diff desatualizado
- **GIVEN** o diff de um arquivo na tela
- **WHEN** o arquivo muda em disco e o usuário prepara um trecho antes da atualização
- **THEN** nada é preparado e o painel mostra o diff novo com um aviso

#### Scenario: Arquivo que não é UTF-8
- **GIVEN** um arquivo em Windows-1252 com CRLF e dois trechos alterados
- **WHEN** o usuário prepara um trecho
- **THEN** os bytes preparados são iguais aos do arquivo nesse trecho

### Requirement: Corrigir o último commit
O painel SHALL permitir refazer o último commit com o que está preparado, a mensagem editada ou os dois, com confirmação. Se o commit já estiver no remoto, SHALL avisar que será preciso forçar o push.

#### Scenario: Mudar só a mensagem
- **GIVEN** nada preparado
- **WHEN** o usuário edita a mensagem do último commit e confirma
- **THEN** o commit passa a ter a nova mensagem e o mesmo conteúdo

### Requirement: Gerenciar branches, tags e remotos
O painel SHALL permitir renomear e excluir branches locais, excluir branches remotas, criar, enviar e excluir tags e adicionar, renomear, alterar e remover remotos. Excluir uma branch com commits que não estão em nenhuma outra SHALL dizer quantos seriam perdidos.

#### Scenario: Branch não incorporada
- **GIVEN** uma branch com 2 commits que não estão em outra
- **WHEN** o usuário pede para excluí-la
- **THEN** a confirmação informa os 2 commits, e cancelar mantém a branch

### Requirement: Juntar branches arrastando
Soltar a etiqueta de uma branch sobre outra SHALL abrir uma confirmação com as opções merge e rebase, qual branch será alterada, um desenho do antes e depois e o comando. Soltar MUST NOT executar nada por si só. A mesma ação SHALL existir no menu da branch.

#### Scenario: Merge pelo grafo
- **GIVEN** a branch atual `main` e a branch `feat` com um commit a mais
- **WHEN** o usuário arrasta `feat` sobre `main` e confirma o merge
- **THEN** `main` passa a conter o commit de `feat`, `feat` não muda e o grafo mostra o resultado

#### Scenario: Arraste acidental
- **WHEN** o usuário solta uma branch sobre outra e tecla Esc
- **THEN** nenhuma branch é alterada

### Requirement: Levar a branch a outro commit
O menu de um commit SHALL permitir levar a branch atual até ele, escolhendo entre manter o conteúdo preparado, manter nos arquivos (padrão) ou descartar. A confirmação SHALL mostrar o antes e o depois. Ao descartar, SHALL listar as alterações não commitadas que serão perdidas e oferecer guardá-las em um stash. Se commits já enviados forem afetados, SHALL avisar e sugerir revert.

#### Scenario: Reset mantendo nos arquivos
- **GIVEN** a branch `main` com dois commits após "Cria cupom"
- **WHEN** o usuário volta a branch para "Cria cupom" mantendo nos arquivos
- **THEN** a branch aponta para "Cria cupom" e o conteúdo dos dois commits aparece como não preparado

#### Scenario: Descartar com alterações locais
- **GIVEN** um arquivo alterado e não commitado
- **WHEN** o usuário escolhe descartar
- **THEN** a confirmação lista o arquivo e oferece guardá-lo antes

### Requirement: Reverter e copiar commits
O painel SHALL permitir reverter um ou mais commits, criando commits que os desfazem, e copiar commits para a branch atual. Em um commit de merge, SHALL perguntar em relação a qual dos pais.

#### Scenario: Reverter um commit enviado
- **WHEN** o usuário reverte um commit que já está no remoto
- **THEN** um commit novo desfaz o conteúdo, e os commits existentes não mudam

### Requirement: Desfazer a última operação
Depois de merge, rebase, reset, revert, cherry-pick ou correção de commit feitos pelo painel, SHALL ser possível desfazer a última, devolvendo a branch ao commit anterior. Desfazer MUST NOT sobrescrever alterações locais nem valer se a branch tiver mudado depois. O painel SHALL informar que alterações nunca commitadas e já descartadas não voltam.

#### Scenario: Desfazer um rebase
- **GIVEN** um rebase concluído pelo painel
- **WHEN** o usuário escolhe Desfazer
- **THEN** a branch volta ao commit em que estava antes do rebase

#### Scenario: Branch mudou depois
- **GIVEN** um reset feito pelo painel e um commit novo feito em seguida
- **WHEN** o usuário olha o painel
- **THEN** Desfazer não está disponível

### Requirement: Push forçado seguro
Quando o histórico local tiver sido reescrito, o painel SHALL oferecer forçar o push, com confirmação que lista os commits que sairão do remoto. Se o remoto tiver mudado desde a última busca, o envio MUST NOT acontecer.

#### Scenario: Alguém enviou antes
- **GIVEN** uma branch reescrita e um commit novo de outra pessoa no remoto, ainda não buscado
- **WHEN** o usuário confirma o push forçado
- **THEN** o remoto não muda e o painel pede para buscar antes

### Requirement: Stash
O painel SHALL guardar alterações com mensagem opcional e a opção de incluir arquivos novos, listar os stashes com seu conteúdo, mostrá-los no grafo e permitir aplicar, retirar e excluir. Se retirar um stash gerar conflito, ele SHALL ser mantido. As ações SHALL valer para o stash escolhido, mesmo que a lista tenha mudado por fora.

#### Scenario: Guardar e retirar
- **GIVEN** alterações em um arquivo versionado
- **WHEN** o usuário guarda e depois retira o stash
- **THEN** as alterações voltam e o stash sai da lista

#### Scenario: Lista mudou por fora
- **GIVEN** a lista de stashes na tela
- **WHEN** outro stash é criado pelo terminal e o usuário confirma a exclusão do que tinha escolhido
- **THEN** só o escolhido é excluído, ou nada é excluído e a lista é recarregada

### Requirement: Resolver conflitos
Durante um merge, rebase, cherry-pick ou revert interrompido, o painel SHALL indicar a operação e os arquivos com conflito. Para cada um SHALL permitir ficar com um dos lados, identificado pela branch ou pelo commit, abrir no editor configurado e marcar como resolvido, avisando se restarem marcadores. SHALL permitir abortar e, sem conflitos pendentes, continuar.

#### Scenario: Continuar bloqueado
- **GIVEN** um merge com dois arquivos em conflito e um deles resolvido
- **WHEN** o usuário olha o painel
- **THEN** Continuar está desabilitado e o painel informa que falta um arquivo

#### Scenario: Lados em um rebase
- **GIVEN** um rebase da branch `feat` sobre `main` com conflito
- **WHEN** o usuário escolhe a versão de `feat`
- **THEN** o arquivo fica com o conteúdo do commit de `feat`, e não com o de `main`

#### Scenario: Marcadores restantes
- **WHEN** o usuário marca como resolvido um arquivo que ainda contém marcadores de conflito
- **THEN** o painel avisa e só marca após confirmação

#### Scenario: Abortar
- **WHEN** o usuário confirma abortar um merge com conflitos
- **THEN** a branch volta ao commit em que estava antes do merge

### Requirement: Rebase interativo visual
O painel SHALL mostrar os commits escolhidos como cartões que podem ser reordenados, juntados, renomeados e removidos, pelo mouse ou pelo teclado, com o resultado desenhado antes da confirmação. Nada SHALL mudar até confirmar.

#### Scenario: Juntar dois commits
- **GIVEN** três commits que não estão no remoto
- **WHEN** o usuário solta o terceiro cartão sobre o segundo e confirma
- **THEN** a branch passa a ter dois commits com o mesmo conteúdo final

### Requirement: Investigar o histórico
O painel SHALL mostrar o histórico de um arquivo, inclusive antes de renomeações, a autoria por linha, a busca por mensagem, autor, arquivo e conteúdo, e o reflog, a partir do qual SHALL ser possível criar uma branch.

#### Scenario: Recuperar um commit perdido
- **GIVEN** um commit que não está mais em nenhuma branch, mas está no reflog
- **WHEN** o usuário cria uma branch a partir dele
- **THEN** o commit volta a aparecer no grafo

### Requirement: Iniciar e clonar
O painel SHALL permitir iniciar um repositório na pasta atual, com confirmação, e clonar um endereço para uma pasta escolhida, com andamento e cancelamento.

#### Scenario: Pasta de destino ocupada
- **WHEN** o usuário tenta clonar para uma pasta com arquivos
- **THEN** o clone não começa e os arquivos continuam intactos

### Requirement: Worktrees e submódulos
O painel SHALL listar, criar, abrir e remover worktrees e listar, iniciar e atualizar submódulos. Remover uma worktree com alterações SHALL avisar o que será perdido.

#### Scenario: Abrir uma worktree
- **WHEN** o usuário escolhe abrir uma worktree da lista
- **THEN** um novo painel Git abre na pasta dela

### Requirement: Bisect guiado
O painel SHALL conduzir a busca pelo commit que introduziu um problema: marcar um commit bom e um ruim, mostrar no grafo o intervalo restante, marcar cada etapa e encerrar voltando à branch original.

#### Scenario: Encontrar o commit
- **GIVEN** um bisect com um commit bom e um ruim
- **WHEN** o usuário marca cada commit sugerido até restar um
- **THEN** o painel destaca o primeiro commit ruim e oferece voltar à branch original

### Requirement: Limpar arquivos novos
O painel SHALL mostrar os arquivos novos e, se pedido, os ignorados, para escolher quais remover, com o tamanho de cada um. Os arquivos ignorados MUST NOT vir marcados.

#### Scenario: Ignorados fora da seleção
- **GIVEN** um arquivo `.env` ignorado
- **WHEN** o usuário abre a limpeza e mostra os ignorados
- **THEN** `.env` aparece desmarcado e só é removido se for escolhido
