## Why
O app funciona, mas a aparência ficou desigual: cada tela tem o seu estilo, os controles são quase os do sistema e o contraste entre superfícies é baixo. O site passou a usar shadcn/ui, e o app deve ter a mesma cara.

## What Changes
Em três etapas, cada uma utilizável sozinha:
1. **Base:** cores padrão, fonte da interface, botões, campos, listas de escolha, caixas de marcar, foco, cantos, sombras e barras de rolagem no desenho do shadcn.
2. **Janelas:** diálogos, configurações, paleta, menus e avisos com os componentes do shadcn.
3. **Telas:** barra lateral, abas, painel Git, editor de conflitos, Nova release e SFTP.

O terminal não muda, a densidade continua de aplicativo e as cores personalizadas continuam valendo.

## Capabilities
### New Capabilities
- `app-look`: aparência dos controles e superfícies do app.
### Modified Capabilities
- `custom-colors`: novas cores padrão, sem mexer nas escolhidas pelo usuário.

## Impact
`src/renderer/src/styles.css`, cores padrão em `src/shared/model/settings.ts`, `config-store.ts` (troca única das cores padrão antigas) e a fonte Geist (OFL) no pacote. As etapas 2 e 3 acrescentam Tailwind e Radix.
