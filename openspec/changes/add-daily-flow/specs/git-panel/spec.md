## ADDED Requirements

### Requirement: Lugar do painel
O usuário SHALL escolher se o painel Git abre ao lado do terminal ou numa aba própria. Qualquer painel de uma aba dividida SHALL poder ocupar a aba inteira e voltar, sem encerrar os outros.

#### Scenario: Ampliar
- **WHEN** o usuário amplia o painel Git
- **THEN** só ele aparece, e o terminal ao lado continua rodando

### Requirement: Comando digitado
O painel SHALL aceitar um comando do Git digitado e mostrar a saída. Um comando que pode perder trabalho MUST pedir confirmação dizendo o que se perde. O texto MUST NOT passar por um shell.

#### Scenario: Reset que descarta alterações
- **WHEN** o usuário digita `git reset --hard HEAD~1` com alterações locais
- **THEN** o painel lista o que seria perdido e só executa depois da confirmação

### Requirement: Próximo conflito
Ao concluir um arquivo em conflito, o usuário SHALL poder ir direto ao próximo.

#### Scenario: Dois arquivos em conflito
- **WHEN** o usuário conclui o primeiro com **Concluir e ir ao próximo**
- **THEN** o segundo abre no editor de conflitos

### Requirement: Testes do GitHub
O painel SHALL mostrar as execuções dos testes da branch, o log do que falhou e a opção de rodar de novo, que só acontece por ação do usuário.

#### Scenario: Teste que falhou
- **WHEN** o usuário abre uma execução que falhou
- **THEN** vê qual etapa falhou e o final do log dela
