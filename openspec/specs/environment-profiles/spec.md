# environment-profiles Specification

## Purpose
Permite trocar conjuntos de variáveis de ambiente (Dev, Homologação, Produção) por aba, com identificação visual e proteção contra o uso acidental de ambientes sensíveis.
## Requirements
### Requirement: Cadastro de perfis de ambiente
O usuário SHALL poder criar, editar e excluir perfis de ambiente com nome, cor, variáveis (nome e valor) e a opção "pedir confirmação". Os perfis SHALL ser gravados em `settings.json` (`environments`).

#### Scenario: Criar perfil
- **GIVEN** a tela Configurações → Ambientes está aberta
- **WHEN** o usuário cria "Homologação" com `ASPNETCORE_ENVIRONMENT=Staging`
- **THEN** o perfil aparece na lista e na paleta

### Requirement: Nova aba com ambiente
Abrir uma aba com um perfil de ambiente SHALL acrescentar as variáveis do perfil ao ambiente do processo do shell. O renderer MUST NOT enviar variáveis ao main: ele informa só o identificador do perfil.

#### Scenario: Variável no processo
- **GIVEN** o perfil "Dev" com `ASPNETCORE_ENVIRONMENT=Development`
- **WHEN** o usuário abre "Nova aba com ambiente: Dev" (CMD) e executa `echo %ASPNETCORE_ENVIRONMENT%`
- **THEN** a saída é `Development` e a aba mostra o ambiente "Dev"

### Requirement: Aplicar ambiente na aba atual
"Aplicar ambiente: <perfil>" SHALL digitar na aba ativa os comandos que definem as variáveis no shell dela (`set` no CMD, `$env:` no PowerShell, `export` no Git Bash e no WSL), depois de mostrar a pré-visualização. Perfis com "pedir confirmação" SHALL exigir confirmação explícita, destacando o nome do ambiente. Em perfis customizados (shell desconhecido) a ação SHALL ser recusada com aviso.

#### Scenario: Produção pede confirmação
- **GIVEN** o perfil "Produção" com "pedir confirmação" ligado
- **WHEN** o usuário aplica "Produção" na aba ativa e cancela
- **THEN** nenhum comando é enviado

#### Scenario: Aplicar no PowerShell
- **GIVEN** uma aba PowerShell ativa
- **WHEN** o usuário aplica "Dev" e confirma
- **THEN** a aba recebe `$env:ASPNETCORE_ENVIRONMENT = 'Development'` e passa a mostrar o ambiente "Dev"

### Requirement: Variáveis secretas
O usuário SHALL poder marcar variáveis do ambiente como secretas. O `settings.json` SHALL guardar só o nome delas, e o valor SHALL ficar cifrado pelo cofre do sistema. O valor MUST NOT voltar ao renderer nem ser digitado no terminal: ele entra só no processo de uma aba aberta com o ambiente.

#### Scenario: Senha cifrada
- **GIVEN** o ambiente "Produção" com a variável secreta `DB_PASSWORD`
- **WHEN** o usuário salva o ambiente e abre uma aba com ele
- **THEN** o valor não aparece no `settings.json` e a variável existe no processo do shell
