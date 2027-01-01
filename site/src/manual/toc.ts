/** Sumário do manual. O build falha se uma seção de content.html ficar de fora. */
export const TOC: { title: string; links: [id: string, label: string][] }[] = [
  { title: 'Começar', links: [['instalacao', 'Instalação'], ['primeiros-passos', 'Primeiros passos'], ['inicio', 'Repositórios recentes'], ['tela', 'A tela'], ['atalhos', 'Atalhos']] },
  { title: 'Terminal', links: [['abas', 'Abas e painéis'], ['transmitir', 'Digitar em vários painéis'], ['busca', 'Buscar na saída'], ['sugestoes', 'Sugestões ao digitar'], ['admin', 'Administrador'], ['status', 'Barra de status'], ['sessao', 'Sessão e processos'], ['logs', 'Destaque e links'], ['arquivos', 'Abrir e editar arquivos']] },
  { title: 'Git', links: [['git', 'Painel Git'], ['conflitos', 'Resolver conflitos'], ['release', 'Nova release']] },
  { title: 'Comandos e projetos', links: [['comandos', 'Comandos salvos'], ['paleta', 'Paleta'], ['projetos', 'Projetos .NET e Node'], ['testes', 'Executor de testes'], ['docker', 'Docker e portas'], ['ambientes', 'Perfis de ambiente'], ['workspaces', 'Workspaces']] },
  { title: 'Servidores', links: [['ssh', 'Hosts SSH'], ['keychain', 'Keychain'], ['tuneis', 'Túneis'], ['sftp', 'Arquivos (SFTP)'], ['hosts-conhecidos', 'Hosts conhecidos']] },
  { title: 'Personalizar', links: [['cores', 'Cores'], ['plugins', 'Plugins'], ['historico', 'Histórico de dados'], ['configuracao', 'Configuração'], ['atualizacoes', 'Atualizações']] },
  { title: 'Mais', links: [['receitas', 'Receitas'], ['plataformas', 'Linux e macOS'], ['limitacoes', 'Limitações']] },
];
