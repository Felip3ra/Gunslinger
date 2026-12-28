## ADDED Requirements

### Requirement: Pull requests
O painel SHALL listar os pull requests abertos do remoto, no GitHub ou no Azure DevOps, com branches, autor, revisão e testes, e SHALL abrir um novo a partir de uma branch, com destino, título, descrição e rascunho editáveis. O app MUST NOT aprovar, juntar, fechar nem ligar a conclusão automática. O login SHALL ser o da ferramenta do serviço (`gh` ou `az`), e o app MUST NOT pedir nem ler a credencial. A branch SHALL ser enviada só quando o botão disser que ela vai junto.

#### Scenario: Branch ainda não enviada
- **GIVEN** uma branch com commits que o remoto não tem
- **WHEN** o usuário abre um pull request dela
- **THEN** o botão diz que a branch será enviada, e o pull request só é pedido depois de o envio dar certo

#### Scenario: Ferramenta, login ou extensão faltando
- **WHEN** a ferramenta do serviço não está instalada, não está conectada ou não tem a extensão necessária
- **THEN** o painel diz o que falta e o comando que resolve

#### Scenario: Já existe
- **GIVEN** um pull request aberto da mesma origem para o mesmo destino
- **WHEN** o usuário tenta abrir outro
- **THEN** o painel mostra o que já existe, sem criar um repetido

### Requirement: Linhas soltas
O usuário SHALL poder escolher linhas de um trecho, por mouse ou teclado, e preparar, desfazer ou descartar só elas. Se o arquivo mudou desde a leitura do diff, nada SHALL ser aplicado.

#### Scenario: Preparar uma de duas linhas
- **GIVEN** um trecho com duas linhas adicionadas
- **WHEN** o usuário escolhe uma e a prepara
- **THEN** só ela entra na preparação, e a outra continua nas alterações locais

### Requirement: Comparar
O painel SHALL comparar duas branches, tags ou commits, mostrando os arquivos diferentes e os commits que só existem de cada lado, sem mudar o repositório.

#### Scenario: O que uma branch mudou
- **WHEN** o usuário compara `main` com `feat/frete`
- **THEN** vê o que `feat/frete` mudou desde que se separou de `main`, e pode pedir a diferença inteira

### Requirement: Leitura do diff
O diff SHALL poder ser mostrado lado a lado e sem as mudanças de espaço, SHALL destacar as palavras alteradas de uma linha e SHALL mostrar as imagens de antes e depois. As escolhas SHALL continuar ao reabrir o app.

#### Scenario: Sem mudanças de espaço
- **GIVEN** o diff sem as mudanças de espaço
- **WHEN** o usuário olha um trecho
- **THEN** ele não oferece preparar nem descartar, porque o que está na tela não é tudo o que mudou

### Requirement: Busca automática
A busca automática SHALL começar desligada e, ligada, SHALL buscar no intervalo escolhido os remotos dos painéis abertos, sem pedir senha e sem atrapalhar uma operação do usuário. SHALL avisar quando chegarem commits novos. MUST NOT mudar branches nem arquivos.

#### Scenario: Operação do usuário durante a busca
- **WHEN** o usuário pede uma operação enquanto a busca automática roda
- **THEN** a busca é interrompida e a operação segue

### Requirement: Ajuda no commit
O campo da mensagem SHALL oferecer tipos, modelos salvos e coautores já presentes no histórico, sem apagar o que foi escrito. Um arquivo novo SHALL poder ser ignorado, sozinho, pela extensão ou pela pasta, com a regra acrescentada ao `.gitignore`.

#### Scenario: Ignorar pela extensão
- **WHEN** o usuário ignora os arquivos `.log`
- **THEN** a regra entra no fim do `.gitignore`, sem mudar as outras linhas
