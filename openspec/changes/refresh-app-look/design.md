## Context
São 71 componentes com uma folha de estilos (`styles.css`) e dez cores vindas das configurações, aplicadas como variáveis CSS.

## Decisions
### 1. Etapa 1 nos elementos, sem Tailwind
O desenho do shadcn é aplicado a `button`, `input`, `select` e `textarea`, então as 71 telas mudam juntas sem reescrever nenhuma. Tailwind e Radix entram na etapa 2, com o primeiro componente que precisa deles.

### 2. As cores continuam vindo das configurações
Tudo deriva das dez cores com `color-mix`. O texto sobre o destaque (`--accent-text`) é claro ou escuro conforme a cor escolhida, para um destaque personalizado continuar legível.

### 3. Destaque azul
O âmbar do logo seria confundido com os avisos.

### 4. Quem já usa o app
O `settings.json` é criado com as cores padrão por extenso, então trocar só o padrão não mudaria nada para quem já usa. Ao abrir, cada cor igual ao padrão antigo passa para o novo, uma vez: `appearance.uiDefaults` registra que isso já foi feito, e escolher depois uma cor antiga vale. As outras cores não mudam. O texto do arquivo é editado no lugar, com os comentários, e o anterior fica em `.bak`. Aumentar `version` foi descartado: a versão anterior do app abriria todos os arquivos somente para leitura.

### 5. Terminal
As cores do terminal são outra configuração e não mudam. A margem do painel usa o fundo do terminal, para não aparecer uma moldura de outra cor.

### 6. Tailwind isolado (etapa 2)
Entra sem o reset e gera classes só do que está em `components/ui`; o resto do app continua com `styles.css`. Assim, uma palavra comum do código (`table`, `filter`) não vira uma classe que muda uma tela antiga. As utilidades ficam fora de camadas e depois do `styles.css`, para valer sobre as regras de elemento.

### 7. `Modal` e `ContextMenu` como únicas portas
Foco preso, Esc só na janela de cima e devolução do foco ficam em `components/ui`, e não em cada janela. A devolução é própria: o Radix volta para quem abriu, que pode ser um item de menu que já não existe; nesse caso o foco vai para antes do menu ou para o terminal.

### 8. O que não veio do shadcn
A paleta usa a janela do shadcn com a busca que já existia (o `cmdk` traria outra ordenação), e as listas de escolha dos formulários continuam nativas.

### 9. Ícones (etapa 3)
Os símbolos de texto (✎, ▦, 📁…) mudavam de desenho e cor conforme a fonte. Viraram ícones do lucide, com o tamanho definido uma vez no `LucideProvider`. Botão só com ícone usa a classe `icon` e tem `aria-label` e `title`. No painel Git estreito, os botões da barra ficam só com o ícone.

### 10. Mouse parado na paleta
O Chromium emite `mouseenter` com o mouse parado quando a lista muda por baixo dele. A marca chegava entre a digitação e a volta ao primeiro item, apontava para fora da lista nova e o Enter não fazia nada. A seleção agora segue só o movimento real, e volta ao início junto com o texto.

## Risks
- Seletores de estado (`.on`, `.selected`) sobre botões sem fundo: conferidos por captura de tela das telas principais.
