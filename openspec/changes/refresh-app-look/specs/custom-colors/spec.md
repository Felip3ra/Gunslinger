## ADDED Requirements

### Requirement: Troca das cores padrão
Quando uma versão muda as cores padrão da interface, cada cor igual ao padrão anterior SHALL passar para o novo uma única vez. As cores escolhidas pelo usuário MUST NOT mudar.

#### Scenario: Só o destaque foi personalizado
- **GIVEN** um `settings.json` com as cores padrão antigas e o destaque `#ff8800`
- **WHEN** o app abre
- **THEN** as outras cores passam para as novas, o destaque continua `#ff8800` e o arquivo anterior fica em `.bak`

#### Scenario: Escolher de volta uma cor antiga
- **WHEN** o usuário escolhe depois o fundo antigo e reabre o app
- **THEN** o fundo continua o que ele escolheu
