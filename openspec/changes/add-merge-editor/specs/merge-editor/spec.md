## Purpose

Permite resolver conflitos do Git trecho por trecho dentro do app, vendo os dois lados e o resultado, sem mudar o arquivo antes de concluir.

## ADDED Requirements

### Requirement: Abrir um arquivo em conflito
O painel Git SHALL oferecer **Resolver** em cada arquivo de texto em conflito, em merge, rebase, cópia, reversão, stash e release parcial. O editor SHALL abrir numa aba própria, uma por arquivo, e mostrar os dois lados e o resultado, com cada lado identificado pela branch ou pelo commit de onde vem. Para arquivos que não podem ser abertos (binário, submódulo, link simbólico, excluído de um lado, acima do limite, com fins de linha ou codificações misturados, convertido por filtro), SHALL dizer o motivo e manter as ações atuais.

#### Scenario: Conflito em um merge
- **GIVEN** um merge de `pix` em `main` com conflito em `Total.cs`
- **WHEN** o usuário escolhe Resolver
- **THEN** aparecem o texto de `main`, o texto de `pix` e o resultado, e o arquivo não muda

#### Scenario: Aba própria
- **WHEN** o usuário escolhe Resolver, volta à aba do Git e escolhe Resolver no mesmo arquivo
- **THEN** a aba que já estava aberta é mostrada, sem abrir outra

#### Scenario: Fim do trabalho no arquivo
- **WHEN** o usuário conclui o arquivo ou fecha a aba dele
- **THEN** o painel Git de onde ele veio volta a ser mostrado

#### Scenario: Lados de um rebase
- **GIVEN** um rebase da branch `feat` sobre `main` com conflito
- **WHEN** o editor abre
- **THEN** o lado identificado como `feat` tem as alterações da `feat`, e não o contrário

#### Scenario: Arquivo que contém marcas como texto
- **GIVEN** um arquivo cujo conteúdo normal inclui uma linha `<<<<<<<`
- **WHEN** ele entra em conflito em outro trecho
- **THEN** só o conflito verdadeiro aparece como conflito

### Requirement: Decidir cada conflito
Em cada conflito o usuário SHALL poder aceitar um lado, aceitar o outro, aceitar os dois escolhendo qual vem primeiro, ou ignorar, mantendo o que está no resultado. A escolha SHALL aparecer no resultado na hora e SHALL poder ser trocada. O que o Git já juntou sem conflito SHALL vir pronto. O app MUST NOT escolher um lado sozinho.

#### Scenario: Aceitar os dois
- **WHEN** o usuário aceita os dois com o seu lado primeiro
- **THEN** o resultado tem as linhas do seu lado seguidas das do outro

#### Scenario: Mesma linha mudada pelos dois
- **WHEN** o usuário aceita os dois em um conflito em que ambos mudaram a mesma linha
- **THEN** o editor avisa que o trecho provavelmente precisa de ajuste

#### Scenario: Trocar a escolha
- **GIVEN** um conflito em que o usuário aceitou um lado
- **WHEN** ele aceita o outro
- **THEN** o trecho é substituído, e o resto do resultado não muda

### Requirement: Editar o resultado
O resultado SHALL ser editável, com desfazer e refazer que devolvem o texto e a escolha. Editar dentro de um conflito SHALL contar como resolvê-lo. Substituir por uma escolha um trecho editado à mão SHALL poder ser desfeito.

#### Scenario: Ajuste à mão
- **WHEN** o usuário digita dentro de um conflito pendente
- **THEN** ele passa a resolvido, e o contador diminui

### Requirement: Acompanhar o que falta
O editor SHALL mostrar quantos conflitos faltam e permitir ir ao próximo e ao anterior por botão e teclado. Os dois lados SHALL rolar juntos, alinhados pelo trecho. Todas as ações SHALL funcionar só com o teclado, e as diferenças MUST NOT ser indicadas apenas por cor.

#### Scenario: Próximo conflito
- **GIVEN** três conflitos, com o primeiro resolvido
- **WHEN** o usuário pede o próximo
- **THEN** os lados e o resultado vão para o próximo pendente, e o contador mostra 2

### Requirement: Concluir
**Concluir** SHALL ficar disponível só sem conflitos pendentes. SHALL gravar o resultado e marcar o arquivo como resolvido, preservando codificação, BOM e fim de linha. Antes disso, o arquivo MUST NOT mudar. Se o arquivo ou o conflito tiverem mudado por fora desde a abertura, nada SHALL ser gravado e o editor SHALL avisar, mantendo o que a pessoa fez. Concluir um arquivo MUST NOT continuar o merge sozinho.

#### Scenario: Fim de linha do Windows
- **GIVEN** um arquivo com CRLF e BOM
- **WHEN** o usuário conclui
- **THEN** o arquivo continua com CRLF e BOM, e só as linhas resolvidas mudam

#### Scenario: Alterado no VS Code ao mesmo tempo
- **GIVEN** o editor aberto e o mesmo arquivo salvo por outro programa
- **WHEN** o usuário conclui
- **THEN** nada é gravado, e o editor oferece ler de novo sem descartar o resultado atual antes de confirmar

#### Scenario: Último arquivo
- **WHEN** o usuário conclui o último arquivo em conflito
- **THEN** o painel mostra que não há conflitos pendentes, e Continuar fica disponível

### Requirement: Arquivo já começado em outro lugar
Se o arquivo na pasta já não for o que o Git deixou, o editor SHALL perguntar entre continuar dele e recomeçar das duas versões. Recomeçar MUST NOT mudar o arquivo antes de Concluir.

#### Scenario: Metade resolvida no VS Code
- **GIVEN** um arquivo com um conflito já resolvido e outro ainda com marcas
- **WHEN** o usuário escolhe continuar dele
- **THEN** o resultado mostra a parte resolvida, e só o outro conflito está pendente

### Requirement: Sair sem concluir
Fechar o editor, o painel ou o app com escolhas feitas SHALL manter o trabalho para quando o arquivo for reaberto. Se ele não puder ser guardado, SHALL avisar quais arquivos serão perdidos antes de fechar. Um rascunho de um conflito que mudou MUST NOT ser aplicado, e SHALL poder ser copiado. Sair MUST NOT mudar o arquivo.

#### Scenario: Voltar ao Git
- **GIVEN** duas escolhas feitas
- **WHEN** o usuário volta ao Git e abre o mesmo arquivo de novo
- **THEN** as duas escolhas continuam lá

#### Scenario: Fechar o app
- **GIVEN** uma escolha feita e um trecho editado à mão
- **WHEN** o usuário fecha o app, abre de novo e volta ao arquivo
- **THEN** a escolha e a edição estão lá, e o arquivo da pasta não mudou

#### Scenario: O conflito mudou enquanto o app estava fechado
- **WHEN** o usuário abre um arquivo cujo rascunho é de um conflito diferente
- **THEN** o editor começa sem o rascunho, avisa e permite copiá-lo

### Requirement: Cores por linguagem
O editor SHALL colorir C#, TypeScript, JavaScript, JSON, HTML, XML, CSS, SQL e YAML pela extensão do arquivo. Nos outros, SHALL funcionar sem cores.

#### Scenario: Arquivo C#
- **WHEN** o usuário resolve um `.cs`
- **THEN** palavras-chave, textos e comentários têm cores próprias nos dois lados e no resultado

### Requirement: Ver a base e refazer
O editor SHALL permitir mostrar o texto de antes dos dois lados. Enquanto a operação estiver aberta, o usuário SHALL poder refazer o conflito de um arquivo já concluído, com confirmação de que a solução atual será descartada.

#### Scenario: Refazer
- **GIVEN** um arquivo concluído durante um merge ainda aberto
- **WHEN** o usuário escolhe refazer e confirma
- **THEN** o arquivo volta à lista de conflitos com os dois lados

#### Scenario: Passo anterior de um rebase
- **GIVEN** um rebase parado no segundo passo, com um conflito resolvido no primeiro
- **WHEN** o usuário olha os arquivos que podem ser refeitos
- **THEN** o do primeiro passo não aparece
