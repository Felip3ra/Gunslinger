# Backlog

Itens fora do escopo do MVP (`openspec/changes/add-gunslinger-mvp/proposal.md`), para changes futuras.

## Fora do escopo do MVP

Implementados em changes próprias (`openspec/changes/archive`): divisão de tela, workspaces, perfis de ambiente, `launchSettings.json`, Docker e portas, executor de testes, destaque de logs, histórico de dados (no lugar da sincronização na nuvem), plugins declarativos, atualização automática, ciclo de vida dos processos (Job Objects, fnm por sessão, `WM_SETTINGCHANGE`) e melhorias do dia a dia (última sessão, histórico de comandos, bun, ícones por arquivo), sugestões ao digitar, túneis SSH, SFTP e transmissão entre painéis.

- **Painel Git** (`openspec/changes/add-git-panel`): as cinco etapas estão prontas. Falta conferir no Linux, no WSL e com remotos HTTPS e SSH reais; depois disso, a proposta pode ser arquivada.
- **Extras do Git** (`openspec/changes/add-git-extras`): pull requests, linhas soltas, comparação, opções do diff, busca automática, ajuda no commit e as ajudas nos conflitos (aviso antes de juntar, soluções anteriores, só de espaço e vários arquivos) estão prontos. Falta conferir os pull requests com um rascunho real no GitHub e com um projeto do Azure DevOps.
- **Sincronização entre máquinas** (serviço remoto ou pasta sincronizada); hoje o histórico é só local.
- **Plugins com código** (APIs de extensão); hoje plugins são só dados.
- **Assistente de IA**.

## Itens levantados durante a implementação

- Versões de Node/.NET em pastas internas do WSL (consultar as ferramentas do Linux).
- Assinatura de código (certificado; hoje o SmartScreen avisa no primeiro download).
- Versão do Node por sessão no CMD (sem hook de prompt) e processos de abas elevadas no rastreamento.
