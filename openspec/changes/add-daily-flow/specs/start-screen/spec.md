## ADDED Requirements

### Requirement: Repositórios recentes
O app SHALL guardar os repositórios em que o usuário entrou, pelo terminal ou pelo painel Git, e mostrá-los com a branch e se há alterações sem commit. Um clique SHALL abrir a pasta com terminal e painel Git.

#### Scenario: Voltar ao projeto de ontem
- **WHEN** o usuário clica em um repositório da lista
- **THEN** o terminal abre na pasta dele, com o painel Git no lugar que a configuração manda

#### Scenario: Pasta que sumiu
- **WHEN** a pasta de um repositório não existe mais
- **THEN** a lista diz isso, e tirá-lo dela não mexe em nenhum arquivo

### Requirement: O que aparece ao iniciar
O usuário SHALL escolher entre reabrir a última sessão, ver os repositórios recentes ou abrir um terminal.

#### Scenario: Primeira vez
- **WHEN** ainda não há sessão nem repositórios
- **THEN** o app abre um terminal
