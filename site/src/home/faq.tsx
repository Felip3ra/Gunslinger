import { ChevronDownIcon, ShieldIcon } from 'lucide-react';
import type { ReactNode } from 'react';

export const FAQ: [question: string, answer: ReactNode][] = [
  [
    'O Gunslinger é gratuito?',
    <>
      Sim. Baixe e use sem custo e sem cadastro.
    </>,
  ],
  [
    'Meus comandos e projetos vão para a internet?',
    <>
      Não. Tudo fica em arquivos JSON em <code>{'%APPDATA%\\Gunslinger'}</code>. O app não envia seus dados para servidor nenhum (só se conecta aos servidores SSH que você mandar); o histórico de versões também é local.
    </>,
  ],
  [
    'Onde ficam minhas senhas e chaves SSH?',
    <>
      No seu PC, cifradas pelo cofre do Windows (DPAPI) e ligadas à sua conta. Elas nunca aparecem na tela e nunca vão para arquivos exportados. Para usar o <code>ssh-agent</code> do Windows ou o Pageant, escolha o agente em Configurações → SSH e hosts conhecidos.
    </>,
  ],
  [
    'Preciso do OpenSSH instalado para usar SSH?',
    <>
      Não. A conexão é feita pelo próprio app. Se você já usa o OpenSSH, dá para importar os hosts do <code>~/.ssh/config</code> e as chaves conhecidas do <code>~/.ssh/known_hosts</code>.
    </>,
  ],
  [
    'O app executa comandos sozinho?',
    <>
      Não. Nenhum comando salvo, script ou comando inicial de workspace é enviado ao terminal sem uma ação sua (clique, Enter ou confirmação).
    </>,
  ],
  [
    'Funciona com meu prompt do oh-my-posh ou starship?',
    <>
      Sim. A integração com o shell envolve o seu prompt sem alterar o <code>$PROFILE</code>, o <code>.bashrc</code> nem nenhum outro arquivo seu.
    </>,
  ],
  [
    'Ctrl+W e Ctrl+T conflitam com o Bash?',
    <>
      Por padrão eles são atalhos do app (fechar e abrir aba). Em Configurações → Atalhos você troca qualquer combinação, e a tela avisa quando uma delas conflita com o readline.
    </>,
  ],
  [
    'Como abro um terminal como administrador?',
    <>
      No menu <ChevronDownIcon role="img" aria-hidden={false} aria-label="Escolher perfil" className="inline size-4 align-[-0.15em]" /> de nova aba, use <ShieldIcon role="img" aria-hidden={false} aria-label="Administrador" className="inline size-4 align-[-0.15em]" /> Admin. Com o sudo do Windows (modo inline) ou o gsudo, a aba elevada fica dentro do app; sem eles, abre numa janela separada. A confirmação é sempre o UAC do Windows.
    </>,
  ],
  [
    'Tem versão para macOS ou Linux?',
    <>
      Sim. No Linux há AppImage e <code>.deb</code> (64 bits); no macOS, <code>.dmg</code> para Apple Silicon e Intel. Os shells são os do sistema (zsh, bash, fish e o PowerShell, se instalado), com o mesmo rastreamento de pasta e de comandos no zsh e no bash. Ficam só no Windows: abas como administrador, CMD, Git Bash e WSL, a pergunta sobre processos que continuam rodando fora da aba e o recarregamento automático do ambiente. Veja as diferenças no <a href="/manual#plataformas">manual</a>.
    </>,
  ],
  [
    'Por que o Windows mostra um aviso ao instalar?',
    <>
      O instalador ainda não tem assinatura digital, então o SmartScreen alerta na primeira execução. Clique em “Mais informações” e depois em “Executar assim mesmo”.
    </>,
  ],
];
