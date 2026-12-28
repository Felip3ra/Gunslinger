import {
  ActivityIcon,
  AppleIcon,
  BoxesIcon,
  CheckIcon,
  ColumnsIcon,
  ContainerIcon,
  DatabaseIcon,
  DownloadIcon,
  FlaskConicalIcon,
  GitBranchIcon,
  LayersIcon,
  LayoutListIcon,
  MonitorIcon,
  PaletteIcon,
  PlayIcon,
  SearchIcon,
  ServerIcon,
  SquareTerminalIcon,
  TerminalIcon,
  type LucideIcon,
} from 'lucide-react';
import type { ReactNode } from 'react';
import { SiteShell } from '@/components/site-shell';
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from '@/components/ui/accordion';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from '@/components/ui/card';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { assetUrl, config, useRelease, useSystem, WINDOWS, type Release } from '@/release';
import { FAQ } from './faq';

const SCREENS = [
  ['paleta', 'Paleta', 'Paleta de comandos buscando migrations do EF Core', 'Ctrl+P: comandos salvos, EF Core, scripts, workspaces e ações do app numa busca só, sem acentos e sem ordem exata.'],
  ['painel-git', 'Git', 'Painel Git com branches, grafo de commits e o diff do commit escolhido', 'Painel Git: grafo, diff, commit, merge arrastando branches, conflitos, rebase com cartões e desfazer.'],
  ['conflitos', 'Conflitos', 'Editor de conflitos com os dois lados, o texto de antes e o resultado editável', 'Os dois lados com o nome da branch, escolha por trecho e resultado editável. O arquivo só muda em Concluir.'],
  ['nova-release', 'Nova release', 'Janela Nova release com os commits que entram na versão', 'Escolha os commits, a versão, as notas e, se quiser, a tag.'],
  ['testes', 'Testes', 'Executor de testes com dois testes aprovados e um com falha e o link para a linha', 'Vitest, Jest e dotnet test com resultado por teste, mensagem, link para a linha e “rodar só as falhas”.'],
  ['docker-portas', 'Docker e portas', 'Painel Docker e portas mostrando a porta 5270 aberta por um node.exe da aba 3', 'Quem está escutando em cada porta, de qual aba veio, e os containers com iniciar, parar, logs e shell.'],
  ['cores', 'Cores', 'Configurações de aparência com o seletor de cor aberto, mostrando hexadecimal, controles RGB e paleta', 'Cores da interface e do terminal com hexadecimal, RGB e uma paleta sua.'],
] as const;

const FEATURES: [LucideIcon, string, ReactNode][] = [
  [SquareTerminalIcon, 'Abas, perfis e administrador', 'PowerShell, CMD, Git Bash e WSL detectados sozinhos, perfis customizados e abas elevadas com o sudo do Windows ou gsudo.'],
  [SearchIcon, 'Paleta e sugestões', 'Ctrl+P busca comandos, scripts, projetos, workspaces e ações do app. Ao digitar, o app sugere o resto da linha. Nada roda sem você confirmar.'],
  [LayoutListIcon, 'Comandos salvos com variáveis', <>Guarde <code>{'git checkout {branch}'}</code> e preencha na hora, com lista de opções e padrão. Organize por categoria.</>],
  [DatabaseIcon, 'EF Core pronto', 'Nova migration, atualizar banco, remover, listar e gerar script com o projeto e o startup certos, e o aviso se faltar o dotnet-ef.'],
  [BoxesIcon, 'npm, pnpm e yarn', <>Os scripts de cada <code>package.json</code> (monorepos inclusos) com o gerenciador detectado pelo lockfile.</>],
  [PlayIcon, 'launchSettings.json', <>Cada perfil de execução do ASP.NET vira <code>dotnet run</code> e <code>dotnet watch</code> com as URLs na descrição.</>],
  [ColumnsIcon, 'Divisão de tela e workspaces', 'Painéis lado a lado e conjuntos de abas (API + front + shell livre) que abrem de uma vez, com comandos iniciais confirmados.'],
  [FlaskConicalIcon, 'Executor de testes', <><code>dotnet test</code>, Vitest e Jest com resultado por teste, stack clicável, “rodar só este” e “rodar só as falhas”.</>],
  [ContainerIcon, 'Docker e portas', 'Quem está ouvindo em cada porta e de qual aba veio, encerrar com confirmação, e containers com logs e shell em abas novas.'],
  [LayersIcon, 'Perfis de ambiente', 'Dev, Homologação e Produção com suas variáveis, cor na aba e confirmação obrigatória nos ambientes sensíveis.'],
  [ActivityIcon, 'Barra de status e logs', <>Branch e alterações do Git, Node e .NET da pasta atual, erros e avisos destacados, e <code>Program.cs(42,13)</code> clicável no editor.</>],
  [PaletteIcon, 'Cores, plugins e histórico', 'Interface e terminal com as suas cores, plugins só de dados (sem código) e um histórico local para desfazer qualquer mudança.'],
];

const STEPS: [string, ReactNode][] = [
  ['Instale', <>Baixe o <code>Gunslinger-Setup.exe</code>. A instalação é por usuário, sem pedir administrador.</>],
  ['Adicione um projeto', <>Aponte para a pasta do repositório: o app encontra .csproj, soluções, <code>package.json</code> e o gerenciador de pacotes.</>],
  ['Rode com um atalho', 'Ctrl+P, digite “migra” ou “dev” e Enter. O comando vai para o terminal certo, na pasta certa.'],
];

function Screenshot({ name, alt, eager, className = '' }: { name: string; alt: string; eager?: boolean; className?: string }): ReactNode {
  return <img src={`/img/${name}.webp`} width={1440} height={900} alt={alt} loading={eager ? 'eager' : 'lazy'} className={`h-auto w-full ${className}`} />;
}

function Section({ id, title, lead, children }: { id: string; title: ReactNode; lead: ReactNode; children: ReactNode }): ReactNode {
  return (
    <section id={id} className="mx-auto max-w-6xl px-4 py-16 sm:px-6 sm:py-18">
      <h2 className="text-3xl font-semibold tracking-tight text-balance sm:text-4xl">{title}</h2>
      <p className="mt-3 max-w-2xl text-muted-foreground sm:text-lg">{lead}</p>
      <div className="mt-10">{children}</div>
    </section>
  );
}

function Hero({ version }: Release): ReactNode {
  const system = useSystem();
  return (
    <div className="relative overflow-hidden border-b">
      <div aria-hidden className="absolute inset-x-0 top-0 h-[36rem] bg-[radial-gradient(50%_60%_at_50%_0%,var(--primary),transparent)] opacity-15" />
      <div className="relative mx-auto flex max-w-6xl flex-col items-center px-4 pt-16 text-center sm:px-6 sm:pt-24">
        <img src="/logo-256.png" alt="Logo do Gunslinger: um tambor de revólver com um prompt de terminal no centro" width={88} height={88} />
        <Badge asChild variant="outline" className="mt-6 px-3 py-1 text-muted-foreground">
          <a href="#download">
            Versão {version} para Windows, Linux e macOS
          </a>
        </Badge>
        <h1 className="mt-5 max-w-3xl text-4xl font-semibold tracking-tight text-balance sm:text-6xl">O terminal que fala .NET e Node.js</h1>
        <p className="mt-5 max-w-2xl text-pretty text-muted-foreground sm:text-lg">
          PowerShell, CMD, Git Bash, WSL e seus servidores SSH em abas. EF Core, scripts do <code>package.json</code>, testes, Docker e Git a um clique, na pasta em que você está.
        </p>
        <div className="mt-8 flex flex-wrap justify-center gap-3">
          <Button asChild size="lg">
            <a href={system === 'windows' ? config.installerUrl : '#download'}>
              <DownloadIcon />
              Baixar para {{ windows: 'Windows', linux: 'Linux', mac: 'macOS' }[system]}
            </a>
          </Button>
          <Button asChild size="lg" variant="outline">
            <a href="/manual">Ler o manual</a>
          </Button>
        </div>
        <ul className="mt-6 flex flex-wrap justify-center gap-x-5 gap-y-1 text-sm text-muted-foreground">
          {['Gratuito', 'Sem cadastro', 'Seus dados ficam no seu PC'].map((text) => (
            <li key={text} className="flex items-center gap-1.5">
              <CheckIcon className="size-4 text-primary" aria-hidden />
              {text}
            </li>
          ))}
        </ul>
        <div className="mt-14 w-full overflow-hidden rounded-t-xl border border-b-0 bg-card shadow-2xl shadow-black/60">
          <Screenshot
            eager
            name="principal"
            alt="Gunslinger com um projeto aberto: comandos de EF Core e perfis de execução no painel, log de uma API com aviso e erro destacados, e o Git num painel ao lado"
          />
        </div>
      </div>
    </div>
  );
}

function Screens(): ReactNode {
  return (
    <Section id="interface" title="Veja o Gunslinger em ação" lead="Prints reais do app, com um projeto de demonstração.">
      <Tabs defaultValue={SCREENS[0][0]} className="gap-4">
        <div className="-mx-4 overflow-x-auto px-4 pb-1 sm:mx-0 sm:px-0">
          <TabsList aria-label="Telas do Gunslinger">
            {SCREENS.map(([name, label]) => (
              <TabsTrigger key={name} value={name} className="px-3">
                {label}
              </TabsTrigger>
            ))}
          </TabsList>
        </div>
        {SCREENS.map(([name, , alt, caption]) => (
          <TabsContent key={name} value={name}>
            <figure className="overflow-hidden rounded-xl border bg-card">
              <Screenshot name={name} alt={alt} />
              <figcaption className="border-t px-4 py-3 text-sm text-muted-foreground sm:px-5">{caption}</figcaption>
            </figure>
          </TabsContent>
        ))}
      </Tabs>
    </Section>
  );
}

function Highlight({ icon: Icon, title, image, alt, focus, children }: { icon: LucideIcon; title: string; image: string; alt: string; /** Parte do print que aparece ampliada. */ focus: string; children: ReactNode }): ReactNode {
  return (
    <Card className="gap-0 overflow-hidden pb-0">
      <CardHeader className="pb-6">
        <CardTitle className="flex items-center gap-2.5 text-xl tracking-tight">
          <Icon className="size-5 text-primary" aria-hidden />
          {title}
          <Badge variant="secondary">Novo</Badge>
        </CardTitle>
        <CardDescription className="mt-1 text-base">{children}</CardDescription>
      </CardHeader>
      <CardContent className="mt-auto pr-0">
        <div className="overflow-hidden rounded-tl-lg border-t border-l">
          <Screenshot name={image} alt={alt} className={`aspect-[16/9] scale-[1.75] object-cover ${focus}`} />
        </div>
      </CardContent>
    </Card>
  );
}

function Features(): ReactNode {
  return (
    <Section id="recursos" title="Tudo o que você digita todo dia, a um atalho" lead="Feito para quem alterna entre API .NET, front em Node, banco no Docker e terminal de Git o dia inteiro.">
      <div className="grid gap-4 lg:grid-cols-2">
        <Highlight icon={GitBranchIcon} title="Painel Git visual" image="painel-git" alt="Painel Git com o grafo de commits" focus="origin-[42%_0%]">
          Grafo, diff e commit por trecho. Arraste uma branch sobre outra para juntar, resolva conflitos vendo os dois lados, monte uma release escolhendo os commits e desfaça a última operação.
        </Highlight>
        <Highlight icon={ServerIcon} title="Hosts SSH, SFTP e túneis" image="host" alt="Cadastro de um host SSH" focus="origin-[50%_12%]">
          Servidores em grupos, chaves e senhas cifradas pelo cofre do Windows, host de salto e importação do <code>~/.ssh/config</code>. Arquivos em duas colunas e túneis locais, remotos e SOCKS.
        </Highlight>
      </div>
      <ul className="mt-4 grid gap-px overflow-hidden rounded-xl border bg-border sm:grid-cols-2 lg:grid-cols-3">
        {FEATURES.map(([Icon, title, text]) => (
          <li key={title} className="bg-background p-6">
            <Icon className="size-5 text-primary" aria-hidden />
            <h3 className="mt-4 font-medium">{title}</h3>
            <p className="mt-1.5 text-sm leading-6 text-muted-foreground">{text}</p>
          </li>
        ))}
      </ul>
    </Section>
  );
}

function Steps(): ReactNode {
  return (
    <Section
      id="como-funciona"
      title="Do download ao primeiro dotnet ef em 1 minuto"
      lead="Sem cadastro e sem servidor: comandos, projetos e configurações ficam em arquivos JSON na sua máquina."
    >
      <ol className="grid gap-8 md:grid-cols-3">
        {STEPS.map(([title, text], i) => (
          <li key={title} className="border-t pt-5">
            <span className="font-mono text-sm text-primary">{i + 1}</span>
            <h3 className="mt-2 text-lg font-medium">{title}</h3>
            <p className="mt-1.5 text-sm leading-6 text-muted-foreground">{text}</p>
          </li>
        ))}
      </ol>
    </Section>
  );
}

function Platform({ icon: Icon, name, files, sizes, children }: { icon: LucideIcon; name: string; files: [label: string, file: string][]; sizes: Release['sizes']; children: ReactNode }): ReactNode {
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2.5 text-lg">
          <Icon className="size-5" aria-hidden />
          {name}
        </CardTitle>
      </CardHeader>
      <CardContent className="grid gap-2">
        {files.map(([label, file], i) => (
          <Button key={file} asChild variant={i === 0 ? 'default' : 'outline'} className="justify-between">
            <a href={assetUrl(file)}>
              <span className="flex items-center gap-2">
                <DownloadIcon aria-hidden />
                {label}
              </span>
              <span className="text-xs font-normal opacity-80">{sizes[file]}</span>
            </a>
          </Button>
        ))}
      </CardContent>
      <CardFooter className="mt-auto block text-sm leading-6 text-muted-foreground">{children}</CardFooter>
    </Card>
  );
}

function Download({ version, sizes }: Release): ReactNode {
  return (
    <Section
      id="download"
      title="Baixe o Gunslinger"
      lead={
        <>
          Versão {version}, 64 bits. Veja também{' '}
          <a href={config.releasesPage} className="text-foreground underline underline-offset-4">
            todas as versões
          </a>
          .
        </>
      }
    >
      <div className="grid gap-4 lg:grid-cols-3">
        <Platform icon={MonitorIcon} name="Windows" sizes={sizes} files={[['Baixar instalador', WINDOWS]]}>
          Windows 10 (1809 ou mais novo) e 11. Se o SmartScreen avisar, clique em “Mais informações” e “Executar assim mesmo”: o instalador ainda não tem assinatura digital.
        </Platform>
        <Platform icon={TerminalIcon} name="Linux" sizes={sizes} files={[['AppImage', 'Gunslinger-linux-x86_64.AppImage'], ['Pacote .deb', 'Gunslinger-linux-amd64.deb']]}>
          Torne o AppImage executável com <code>chmod +x</code>; ele se atualiza sozinho. O .deb (Debian, Ubuntu e derivados) é atualizado baixando a versão nova.
        </Platform>
        <Platform icon={AppleIcon} name="macOS" sizes={sizes} files={[['Apple Silicon', 'Gunslinger-mac-arm64.dmg'], ['Intel', 'Gunslinger-mac-x64.dmg']]}>
          Ainda sem assinatura da Apple: na primeira abertura, vá em Ajustes do Sistema → Privacidade e Segurança → “Abrir Mesmo Assim”. As atualizações são manuais.
        </Platform>
      </div>
      <p className="mt-4 text-sm text-muted-foreground">Os recursos de .NET precisam do SDK do .NET; os de Node, do Node.js.</p>
    </Section>
  );
}

export function Home(): ReactNode {
  const release = useRelease();
  return (
    <SiteShell>
      <main>
        <Hero {...release} />
        <Screens />
        <Features />
        <Steps />
        <Download {...release} />
        <Section id="faq" title="Perguntas frequentes" lead="Dados, SSH, atalhos e instalação.">
          {/* As respostas fechadas continuam no HTML, para buscadores. */}
          <Accordion type="multiple" className="max-w-3xl [&_[role=region][data-state=closed]]:hidden">
            {FAQ.map(([question, answer]) => (
              <AccordionItem key={question} value={question}>
                <AccordionTrigger className="text-base">{question}</AccordionTrigger>
                <AccordionContent forceMount className="text-base leading-7 text-muted-foreground [&_a]:text-foreground [&_a]:underline">
                  {answer}
                </AccordionContent>
              </AccordionItem>
            ))}
          </Accordion>
        </Section>
      </main>
    </SiteShell>
  );
}
