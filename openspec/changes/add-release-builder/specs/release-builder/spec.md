## Purpose

Permite montar uma release dentro do app, escolhendo os commits que entram no código, com notas, versão e destino definidos antes de qualquer mudança no repositório ou no remoto.

## ADDED Requirements

### Requirement: Abrir a janela de release
A janela SHALL abrir pelo menu Mais do painel Git e pela paleta, para o repositório da aba ativa. Com uma operação do Git em andamento (merge, rebase, bisect) ou em um repositório sem commits, SHALL mostrar o motivo e não permitir montar.

#### Scenario: Abrir pelo painel
- **WHEN** o usuário escolhe "Nova release…" no painel Git
- **THEN** a janela mostra o repositório, a branch e a última versão lançada, e nada muda no repositório

### Requirement: Commits ainda não lançados
A janela SHALL listar os commits da branch atual que não fazem parte da última versão, todos marcados. A última versão SHALL ser a tag de maior número no formato `X.Y.Z`, com ou sem `v`, inclusive de uma release parcial. Um commit já levado por uma release parcial MUST NOT aparecer de novo, mesmo que a cópia tenha outro hash ou tenha sido ajustada em um conflito. Um merge SHALL aparecer como um item que pode ser aberto para escolher os commits dele. Sem nenhuma versão, o usuário SHALL escolher o commit inicial ou começar do primeiro.

#### Scenario: Depois de uma release parcial
- **GIVEN** uma versão 1.4.1 que levou só o commit "Corrige o frete"
- **WHEN** o usuário abre a janela de novo
- **THEN** "Corrige o frete" não aparece, e os commits que ficaram de fora aparecem

#### Scenario: Primeira versão
- **GIVEN** um repositório sem tags de versão
- **WHEN** o usuário abre a janela
- **THEN** a janela sugere 0.1.0, ou a versão do projeto, e pede o ponto de partida

### Requirement: Escolher a branch da release
A janela SHALL permitir escolher qual branch local será lançada, começando pela que está aberta. Trocar SHALL refazer a lista de commits, a sugestão e os arquivos de versão a partir da escolhida.

Lançar uma branch que não está aberta MUST NOT trocar a branch aberta nem mudar arquivos ou alterações locais: o merge e o commit da versão SHALL ser feitos em uma pasta separada, mostrada na conferência. Se ela já estiver aberta em outra pasta, a janela SHALL dizer qual e não começar. Cancelar SHALL remover a pasta sem apagar a branch.

#### Scenario: Lançar a main estando na develop
- **GIVEN** a `develop` aberta, com alterações locais
- **WHEN** o usuário escolhe a `main`, inclui a `develop` e cria a tag
- **THEN** a tag marca a `main`, a `develop` continua aberta e as alterações locais não mudam

#### Scenario: Só a tag
- **WHEN** a branch escolhida não precisa de merge nem de commit da versão
- **THEN** a tag é criada nela sem pasta separada

### Requirement: Trazer commits de outra branch
A janela SHALL permitir escolher outra branch, local ou remota, cujos commits ainda não lançados e fora da branch da release entram na lista, identificados com o nome dela. Nenhuma branch SHALL ser escolhida sozinha. Quando a da release é a principal, se uma branch de integração conhecida (como `develop`) tiver commits que faltam nela, a janela SHALL dizer quantos são e oferecer incluí-los.

Com tudo marcado, a montagem SHALL juntar a branch trazida na da release com um commit de merge, mostrado na conferência antes de ser feito. Com só uma parte marcada, SHALL valer a release parcial, sem mudar nenhuma das duas branches. Alterações locais em arquivos que o merge muda, ou já preparadas, SHALL impedir a montagem com o motivo.

Cancelar antes do envio SHALL desfazer o merge sem perder alterações locais. Se a branch tiver recebido outros commits, ou o merge já estiver em um remoto, ele MUST NOT ser desfeito, e a pergunta SHALL dizer isso.

#### Scenario: Release da main com o que está na develop
- **GIVEN** a `main` selecionada e dois commits que só existem na `develop`
- **WHEN** o usuário inclui a `develop`, mantém tudo marcado e cria a tag
- **THEN** a `develop` é juntada na `main`, e a tag marca o commit da versão feito depois do merge

#### Scenario: Só um dos commits da develop
- **WHEN** o usuário desmarca um dos commits trazidos
- **THEN** a release é montada em `release/<versão>`, e a `main` e a `develop` não mudam

#### Scenario: Conflito no merge
- **WHEN** o merge tem conflitos
- **THEN** a montagem para, abre a resolução do painel Git e continua depois de resolvida; cancelar volta a branch para onde estava

#### Scenario: Commit já copiado
- **GIVEN** um commit da `develop` que já foi copiado para a `main`
- **THEN** ele aparece uma vez só

### Requirement: A seleção define o código
A release SHALL conter somente os commits marcados, além da última versão. A janela SHALL mostrar, separados, o que entra e o que fica para depois. Com todos marcados, SHALL usar a branch da release sem criar outra (com o merge da branch trazida, se houver). Desmarcar ao menos um SHALL mudar para uma release parcial, e isso SHALL ficar visível.

#### Scenario: Lançar só uma correção
- **GIVEN** os commits "Pagamento por Pix" e "Corrige o frete" depois da v1.4.0
- **WHEN** o usuário deixa marcado só "Corrige o frete" e conclui como 1.4.1
- **THEN** o código da 1.4.1 é o da 1.4.0 mais a correção, sem o Pix

#### Scenario: Nada marcado
- **WHEN** o usuário desmarca todos os commits
- **THEN** a janela não permite continuar e diz por quê

### Requirement: Avisar sobre commits relacionados
Quando um commit marcado mudar arquivos também mudados por um anterior desmarcado, a janela SHALL avisar, dizer quais são e oferecer marcar os dois. O aviso MUST NOT impedir de continuar nem afirmar que a ausência de avisos garante que o código funciona.

#### Scenario: Correção sobre código que ficou de fora
- **GIVEN** um commit marcado e um anterior desmarcado que mudam `Total.cs`
- **WHEN** a janela mostra a seleção
- **THEN** aparece um aviso com os dois commits, o arquivo e a opção de incluir o anterior

### Requirement: Montar a release parcial sem mexer no trabalho atual
A release parcial SHALL ser montada em uma branch `release/<versão>` criada na última versão, em uma pasta separada, copiando os commits marcados na ordem do histórico. A branch atual, os arquivos, as alterações locais e o que está preparado MUST NOT mudar. Uma branch com o mesmo nome MUST NOT ser substituída.

#### Scenario: Com alterações locais
- **GIVEN** arquivos alterados e não commitados
- **WHEN** o usuário monta uma release parcial
- **THEN** a branch de release é criada, e os arquivos alterados continuam como estavam

#### Scenario: Conflito ao copiar
- **WHEN** um commit marcado conflita com a versão anterior
- **THEN** a janela mostra o commit e os arquivos, abre a resolução do painel Git naquela pasta e continua de onde parou depois de resolvido

#### Scenario: Cancelar no meio
- **WHEN** o usuário cancela durante um conflito
- **THEN** a pasta e a branch criadas pela montagem são removidas, e o repositório fica como antes

### Requirement: Testar antes de publicar
Em uma release parcial, a janela SHALL avisar que aquela combinação de commits ainda não foi testada junta e SHALL permitir abrir um terminal na pasta da release antes de concluir. O app MUST NOT executar testes ou comandos do projeto sozinho.

#### Scenario: Abrir a pasta da release
- **WHEN** a montagem parcial termina
- **THEN** o usuário pode abrir um terminal nela, fechar a janela e voltar depois para concluir

### Requirement: Escolher a versão
A janela SHALL oferecer as três próximas versões (correção, recursos, mudança grande) e um campo livre, e sugerir uma a partir dos commits marcados. Uma versão que já tenha tag, local ou no remoto conhecido, MUST NOT ser aceita. Se o projeto declarar a versão em `package.json`, `.csproj` ou `Directory.Build.props`, a janela SHALL oferecer atualizá-la, dizendo quais arquivos mudam e preservando a formatação deles.

#### Scenario: Sugestão
- **GIVEN** a última versão 1.4.0 e commits marcados que são só correções
- **THEN** a janela sugere 1.4.1

#### Scenario: Versão repetida
- **WHEN** o usuário digita uma versão que já existe
- **THEN** a janela recusa e mostra qual tag a usa

### Requirement: Montar as notas
As notas SHALL ser montadas com os commits marcados, em Novidades e Correções conforme os prefixos `feat` e `fix`; os demais SHALL ficar em "A classificar". O usuário SHALL poder arrastar, reordenar, reescrever o texto de um item, tirá-lo só das notas e escrever uma introdução, também pelo teclado. Isso MUST NOT mudar os commits. A prévia SHALL mostrar o texto final.

#### Scenario: Fora das notas, dentro do código
- **WHEN** o usuário tira "Ajusta os testes" das notas
- **THEN** o commit continua na release e não aparece no texto

#### Scenario: Reescrever um item
- **WHEN** o usuário troca "fix: arred. frete" por "O frete agora é arredondado corretamente"
- **THEN** a prévia usa o texto novo, e a mensagem do commit não muda

### Requirement: Escolher o destino, com tag opcional
A janela SHALL oferecer Só preparar e Só a tag em qualquer repositório; Rascunho no GitHub e Publicar no GitHub quando o remoto for do GitHub; e Pipeline do Azure DevOps quando for de lá. Só a tag SHALL poder ficar no computador ou ir para um remoto escolhido. Só preparar MUST NOT criar tag nem enviar nada. Em Publicar no GitHub, a janela SHALL informar que uma release publicada sempre tem uma tag e permitir escolher se ela é criada antes ou pelo GitHub. Destinos indisponíveis SHALL aparecer com o motivo.

#### Scenario: Só preparar
- **WHEN** o usuário conclui com Só preparar
- **THEN** a branch da release e a versão do projeto ficam prontas, as notas podem ser copiadas ou salvas, e não há tag nem envio

#### Scenario: Sem o gh
- **GIVEN** um computador sem o `gh`, ou com ele sem login
- **THEN** os destinos do GitHub aparecem desabilitados com o que falta, e Só preparar e Só a tag funcionam

### Requirement: Conferir antes de executar
Antes de qualquer mudança, a janela SHALL listar as etapas com o comando de cada uma e separar o que fica no computador do que será enviado. Ela SHALL avisar quando a branch estiver diferente do remoto ou houver alterações locais que ficarão de fora. Nada SHALL ser enviado sem a confirmação dessa lista. Se os commits ou as tags mudarem depois da conferência, nada SHALL ser executado e a lista SHALL ser refeita.

#### Scenario: Etapas visíveis
- **WHEN** o usuário chega à conferência de uma publicação
- **THEN** vê a branch, a versão, a tag, o que será enviado e para qual repositório

#### Scenario: Commit novo durante a conferência
- **GIVEN** a conferência aberta
- **WHEN** um commit novo entra na branch pelo terminal e o usuário confirma
- **THEN** nada é executado, e a janela mostra o que mudou

### Requirement: Falha no meio
Cada etapa SHALL mostrar se terminou, falhou ou não começou. Uma falha SHALL parar as seguintes, mostrar a saída e permitir continuar da que falhou, sem repetir as concluídas. O app MUST NOT apagar sozinho algo que já foi enviado ao remoto.

#### Scenario: Envio recusado
- **GIVEN** a tag criada localmente e um envio recusado pelo remoto
- **WHEN** o usuário resolve o problema e escolhe Continuar
- **THEN** o envio é refeito sem criar a tag de novo

### Requirement: Publicar no GitHub
O app SHALL usar o `gh` autenticado pelo usuário e MUST NOT pedir, ler ou guardar o token. O repositório de destino SHALL ser mostrado e confirmado. Uma release SHALL poder receber arquivos escolhidos pelo usuário, com nome e tamanho visíveis. Um rascunho MUST NOT ficar visível ao público.

#### Scenario: Rascunho com arquivo
- **WHEN** o usuário conclui com Rascunho no GitHub e um instalador anexado
- **THEN** o rascunho é criado com as notas e o arquivo, e a janela oferece abri-lo no navegador

#### Scenario: Arquivo que sumiu
- **WHEN** um arquivo anexado foi apagado ou mudou antes da confirmação
- **THEN** a janela avisa e não publica

### Requirement: Publicar pelo Azure DevOps
Com um remoto do Azure DevOps, o app SHALL usar o `az` autenticado pelo usuário, com a extensão `azure-devops`, e MUST NOT pedir, ler ou guardar o token. A janela SHALL listar as pipelines do projeto, mostrar organização, projeto e repositório de destino, e rodar a escolhida na branch ou na tag da release. Ela SHALL dizer que o Azure DevOps não tem uma página de release como a do GitHub: as notas ficam na tag. Sem o `az`, Só a tag SHALL continuar funcionando, inclusive para disparar pipelines que rodam com tags.

#### Scenario: Rodar a pipeline da release
- **GIVEN** um remoto do Azure DevOps e o `az` com login
- **WHEN** o usuário escolhe uma pipeline e confirma
- **THEN** a tag é enviada, a pipeline roda nela, e a janela mostra o andamento e o link

#### Scenario: Servidor sem envio conjunto
- **WHEN** o servidor não aceita branch e tag em um envio só
- **THEN** a branch é enviada antes, e a tag só é enviada se a branch for aceita

### Requirement: Enviar por pull request
Quando a release tiver commits que o destino não tem, a janela SHALL oferecer enviá-los por um pull request, no GitHub ou no Azure DevOps, em vez do envio direto. O usuário SHALL escolher a branch de destino e poder mudar título e descrição, que começam com a versão e as notas. A janela SHALL sugerir esse caminho quando a branch for protegida. O app MUST NOT aprovar, completar ou ligar a conclusão automática do pull request. A tag SHALL ser criada só depois do merge, no commit que ficou na branch de destino.

#### Scenario: Branch protegida
- **GIVEN** uma `main` que não aceita envio direto
- **WHEN** o envio é recusado por isso
- **THEN** a janela explica o motivo e oferece abrir um pull request com a versão e as notas

#### Scenario: Tag depois do merge
- **GIVEN** um pull request da release já com merge
- **WHEN** o usuário volta à janela e continua
- **THEN** a tag é criada no commit que está na branch de destino, mesmo que o merge tenha sido com squash

### Requirement: Projetos com workflow de release
A janela SHALL reconhecer os workflows que rodam por botão ou por uma tag de versão. O usuário SHALL escolher qual usar, e a escolha SHALL valer para as próximas vezes. Com um workflow por botão, a janela SHALL acioná-lo em vez de criar a tag e a release, mostrando os campos que ele pede. Se os arquivos só são gerados com uma tag e o destino não cria uma, a janela SHALL avisar antes de confirmar.

#### Scenario: Workflow por botão
- **GIVEN** um projeto cujo workflow de release roda por botão
- **WHEN** o usuário confirma a release
- **THEN** o app aciona o workflow na branch da release e não cria tag nem release por conta própria

#### Scenario: Rascunho sem instaladores
- **GIVEN** um projeto que gera instaladores ao receber uma tag
- **WHEN** o usuário escolhe Rascunho no GitHub
- **THEN** a janela avisa que os instaladores não serão gerados

### Requirement: Acompanhar a publicação
Depois de acionar ou disparar um workflow, a janela SHALL mostrar os jobs e o estado de cada um e, em caso de falha, a etapa, com um link para o registro. A consulta SHALL acontecer só com a janela aberta e o workflow em andamento. O app SHALL avisar quando terminar, se a janela continuar aberta em segundo plano.

#### Scenario: Job que falha
- **WHEN** o job do Windows falha
- **THEN** a janela mostra o job, a etapa que falhou e o link

### Requirement: Continuar depois
A seleção, a versão, as notas e o destino SHALL ser salvos por repositório e voltar ao reabrir a janela. Commits que deixaram de existir SHALL ser retirados com aviso, e os novos SHALL aparecer desmarcados se a release já era parcial. O usuário SHALL poder descartar a montagem.

#### Scenario: Fechar no meio
- **GIVEN** uma montagem com notas reescritas
- **WHEN** o usuário fecha o app e reabre a janela
- **THEN** a seleção e os textos voltam, e nada foi enviado
