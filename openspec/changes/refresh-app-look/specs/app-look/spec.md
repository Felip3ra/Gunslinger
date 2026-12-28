## ADDED Requirements

### Requirement: Controles com a mesma aparência
Botões, campos, listas de escolha e caixas de marcar SHALL ter o mesmo desenho em todas as telas. O elemento com foco do teclado SHALL ter um anel visível na cor de destaque.

#### Scenario: Foco pelo teclado
- **WHEN** o usuário chega a um botão com Tab
- **THEN** o botão mostra o anel de foco, que não aparece num clique do mouse

### Requirement: Destaque legível
O texto sobre a cor de destaque SHALL ser claro ou escuro conforme o que der mais contraste.

#### Scenario: Destaque claro
- **WHEN** o usuário escolhe um amarelo claro como destaque
- **THEN** o texto do botão principal fica escuro

### Requirement: Terminal preservado
A aparência da interface MUST NOT mudar as cores, a fonte nem o tamanho do terminal.

#### Scenario: Atualizar o app
- **WHEN** o usuário abre a versão nova com um tema de terminal próprio
- **THEN** o terminal fica igual
