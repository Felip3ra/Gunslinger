## ADDED Requirements

### Requirement: Arquivo numa aba
O app SHALL abrir um arquivo de texto numa aba, com cores, busca, substituição e salvar, a partir de um caminho no terminal, do painel Git ou da paleta. Abrir de novo o mesmo arquivo SHALL ir para a aba que já existe. O usuário SHALL poder escolher que os arquivos abram sempre no editor configurado.

#### Scenario: Erro do compilador
- **WHEN** o usuário dá Ctrl+clique em `Pedido.cs(5,12)` no terminal
- **THEN** o arquivo abre numa aba, com o cursor na linha 5, coluna 12

#### Scenario: Arquivo que não é texto
- **WHEN** o arquivo é binário ou grande demais
- **THEN** a aba explica e oferece abrir no editor configurado

### Requirement: Formato preservado
Salvar SHALL manter codificação, BOM e fim de linha do arquivo. Se um caractere não couber na codificação, o app MUST NOT trocá-lo: SHALL perguntar antes de passar o arquivo para UTF-8.

#### Scenario: Arquivo do Windows
- **WHEN** o usuário muda uma linha de um arquivo com BOM e CRLF
- **THEN** só aquela linha muda no disco

### Requirement: Nada se perde sem aviso
O app MUST NOT gravar por cima do que outro programa mudou sem confirmação, nem fechar a aba ou sair com alterações não salvas sem perguntar.

#### Scenario: Mudou por fora
- **GIVEN** uma aba com alterações não salvas
- **WHEN** outro programa grava o arquivo e o usuário volta ao app
- **THEN** a aba avisa, e salvar pergunta se substitui

#### Scenario: Mudou por fora, sem alterações aqui
- **WHEN** outro programa grava o arquivo
- **THEN** a aba mostra o texto novo ao voltar a ela
