# Gunslinger

Terminal desktop para Windows 10/11 feito para quem trabalha com .NET e Node.js: abas com PowerShell, CMD, Git Bash, WSL e servidores SSH (hosts, keychain e verificação de fingerprint), comandos salvos com variáveis, comandos prontos de EF Core (`dotnet ef`) e dos scripts do `package.json`, e uma barra de status com branch do Git e versões do Node e do .NET.

## Instalação

Baixe e execute `Gunslinger-Setup.exe` (site e manual em [`site/`](site/README.md)). A instalação é por usuário (não pede administrador), cria o atalho no Menu Iniciar e mantém suas configurações ao desinstalar.

Para gerar o instalador a partir do código:

```bash
npm install
npm run dist        # instalador em dist/
```

Requisitos de desenvolvimento: Node.js 22.12+, npm e, para recompilar `@vscode/windows-process-tree` no `postinstall`, o Python 3 e o Visual Studio Build Tools com C++. O `node-pty` usa binários pré-compilados, e o cliente SSH (`ssh2`) é JavaScript puro: o módulo nativo opcional `cpu-features` dele não é compilado nem empacotado.

## Uso rápido

| Ação | Atalho padrão |
|---|---|
| Nova aba (perfil padrão) | Ctrl+T |
| Fechar aba | Ctrl+W |
| Próxima / anterior | Ctrl+Tab / Ctrl+Shift+Tab |
| Paleta de comandos | Ctrl+P |
| Buscar na saída | Ctrl+F |
| Painel lateral | Ctrl+B |
| Copiar / colar | Ctrl+Shift+C / Ctrl+Shift+V (Ctrl+C com seleção também copia) |
| Configurações | Ctrl+, (ou a engrenagem à direita das abas) |
| Buscar no histórico de comandos | Ctrl+Shift+H |
| Dividir painel à direita / abaixo | Alt+Shift+= / Alt+Shift+- |
| Próximo / anterior painel | Alt+→ / Alt+← |
| Sugestões para o que está digitado | Ctrl+Space |
| Transmitir a digitação para todos os painéis | Ctrl+Shift+I |
| Painel Git do repositório atual | Ctrl+Shift+G |
| Ampliar o painel ativo / voltar | Alt+Shift+Enter |

Ctrl+W fecha o painel ativo (a aba fecha junto com o último painel); as divisórias entre painéis podem ser arrastadas. A seta ao lado do + abre uma aba com qualquer perfil. Ctrl+clique abre URLs no navegador e caminhos como `Program.cs(42,13)` ou `src/App.tsx:10:5` numa aba do app, já na linha.

## Repositórios recentes

O botão da casa, à esquerda das abas, mostra os repositórios por onde você passou, com a branch e se há alterações sem commit. Um clique abre a pasta com terminal e painel Git. Em **Configurações > Terminal e editor** você escolhe se o app começa pela última sessão, por essa tela ou por um terminal.

## Arquivos

Arquivos de texto abrem numa aba, com cores, busca e substituição (Ctrl+F) e salvar (Ctrl+S): por um caminho no terminal, pelo painel Git (duplo clique no arquivo ou **Abrir** no diff) ou por **Abrir arquivo…** na paleta. Codificação e fim de linha são mantidos, e o app avisa se outro programa mudou o arquivo. **Abrir no seu editor** leva à mesma linha no VS Code ou no editor que você configurou; quem prefere sempre ele pode mudar em **Configurações > Terminal e editor**.

> **Atenção, usuários de Bash/WSL:** Ctrl+W, Ctrl+T, Ctrl+P, Ctrl+F e Ctrl+B também são atalhos do readline (apagar palavra, trocar letras, histórico, mover o cursor). Por padrão o Gunslinger os usa para as ações acima. Para devolvê-los ao shell, troque-os em **Configurações → Atalhos** (por exemplo, Ctrl+Shift+W). A tela avisa quando uma combinação conflita com o readline.

## Sugestões ao digitar

Enquanto você digita, o app sugere o resto da linha a partir do histórico, dos comandos salvos, dos scripts do projeto, dos branches do Git e das pastas. A sugestão aparece esmaecida depois do cursor: **→** aceita tudo e **Ctrl+→** aceita uma palavra. **Ctrl+Space** abre a lista; Enter nela só escreve o texto, sem executar. Em **Configurações > Terminal e editor** dá para desligar por shell (no PowerShell o texto esmaecido vem desligado, porque o PSReadLine já tem o dele) e escolher as fontes. Precisa da integração com o shell.

## Painel Git

**Ctrl+Shift+G**, ou um clique na branch da barra de status, abre o repositório ao lado do terminal ou numa aba própria, como você escolher em **Configurações > Git** (Ctrl+clique faz o contrário). Precisa do Git 2.25 ou mais novo.

- **Grafo:** commits de todas as branches, com as alterações locais no topo. Um clique só mostra: mensagem, arquivos e diff. Duplo clique na etiqueta de uma branch troca para ela; o botão direito (ou Enter) cria uma branch ou tag naquele commit, leva a branch atual até ele, reverte ou copia para a branch atual. Ctrl+clique e Shift+clique marcam vários commits.
- **Alterações locais:** prepare arquivos pelos botões, com Espaço ou arrastando entre os grupos, escreva a mensagem e faça o commit (Ctrl+Enter). Os hooks sempre rodam. Cada trecho do diff também pode ser preparado (**+ trecho**) ou descartado (seta de desfazer) sozinho. **Corrigir o último** refaz o último commit com outra mensagem ou com o que faltou, e avisa se ele já estiver no remoto. Descartar pede confirmação; arquivos novos vão para a Lixeira.
- **Linhas soltas:** no diff, clique no número de uma linha (Shift+clique para várias) e prepare, desfaça ou descarte só elas.
- **Diff:** pode ficar lado a lado e esconder as mudanças de espaço. As palavras alteradas aparecem em destaque, e imagens mostram o antes e o depois.
- **Ajuda no commit:** tipo (`feat`, `fix`…), coautor e modelos de mensagem, que ficam em **Configurações > Git**. Um arquivo novo pode ir para o `.gitignore` sozinho, pela extensão ou pela pasta.
- **Comparar branches:** em **Mais** ou no botão direito de uma branch. Mostra os arquivos diferentes e os commits que só existem de cada lado.
- **Pull requests:** em **Mais**, lista os abertos do GitHub ou do Azure DevOps, com a revisão e os testes, e abre um novo (também pelo botão direito da branch). Usa o [GitHub CLI](https://cli.github.com) (`gh`) ou o [Azure CLI](https://learn.microsoft.com/cli/azure) (`az`, com a extensão `azure-devops`), já conectado à sua conta. Aprovar e juntar continuam na página do serviço.
- **Testes do GitHub:** em **Mais**, mostra as execuções da branch, acompanha a que está rodando, abre o log do que falhou e roda de novo. Usa o `gh`.
- **Branches, tags e remotos:** o primeiro botão da barra mostra a lista. O botão direito renomeia, exclui, cria e envia tags; em **Remotos** você adiciona, renomeia, muda o endereço ou remove. Antes de excluir, o painel diz quantos commits só existem ali.
- **Nome dos comandos:** os menus e as confirmações mostram, ao lado de cada opção, o comando do Git que ela usa (`reset --mixed`, `rebase -i`, `cherry-pick`…).
- **Juntar branches:** arraste a etiqueta de uma branch sobre outra (ou use **Juntar com…** no botão direito). Soltar só abre a confirmação, com merge e rebase, qual branch muda e o desenho do antes e depois. Se for dar conflito, ela já diz em quais arquivos, sem mexer em nada (Git 2.38 ou mais novo); o Pull com os dois lados diferentes e a Nova release também avisam.
- **Conflitos:** o painel mostra a operação, os arquivos que faltam e de quem é cada lado, pelo nome da branch ou do commit. **Resolver** abre os dois lados e o resultado: em cada conflito, aceite um lado, o outro ou os dois, ignore ou edite à mão. F8 e Shift+F8 vão ao próximo e ao anterior, e o arquivo só muda em **Concluir**; havendo outro arquivo em conflito, dá para concluir e ir direto a ele. **Mostrar antes** traz o texto original, e **Refazer…** devolve o conflito de um arquivo já resolvido enquanto a operação está aberta. O que você não concluiu fica guardado na pasta de dados do app (com o texto do arquivo) e volta quando você reabrir. Também dá para ficar com um lado inteiro, editar no seu editor ou marcar como resolvido; depois, **Continuar**, **Pular** ou **Abortar**.
- **Atalhos nos conflitos:** marque vários arquivos para ficar com o mesmo lado de uma vez (bom para arquivos gerados, como o `package-lock.json`). No editor, um botão resolve os conflitos em que um dos lados só mudou espaços, e outro repete o que você escolheu quando o mesmo conflito apareceu antes. Nada é aplicado sozinho: o resultado aparece para conferir, dá para desfazer, e o arquivo só muda em **Concluir**. As soluções ficam na pasta de dados do app, com o texto dos trechos, por até 90 dias.
- **Reorganizar commits** (rebase interativo): botão direito num commit, **Reorganizar daqui até…**. Cada commit é um cartão: arraste para entre outros dois para mudar a ordem, ou sobre outro para juntar; mude a mensagem ou remova. O resultado aparece ao lado, e nada muda até confirmar. Com merges no meio, use a linha de comando.
- **Investigar:** pesquisa por mensagem, autor, arquivo ou conteúdo em todas as branches, e o reflog, que mostra commits que saíram das branches e permite recuperá-los com uma branch nova. No diff de um arquivo, **Histórico** segue as renomeações e **Autoria** diz quem escreveu cada linha.
- **Iniciar e clonar:** numa pasta sem repositório, o painel oferece **Iniciar repositório aqui**. Para clonar, use **Mais** ou a paleta (`Ctrl+P`); o clone mostra o andamento, pode ser cancelado e nunca usa uma pasta com arquivos.
- **Worktrees e submódulos:** na lista de branches. Uma worktree é outra pasta com outra branch do mesmo repositório; remover avisa o que será perdido. Submódulos podem ser baixados, abertos e levados ao commit registrado.
- **Procurar o commit que quebrou** (bisect): escolha um commit que funcionava e um que não funciona. O painel diz qual testar e, a cada resposta, reduz os suspeitos até achar o culpado.
- **Limpar arquivos:** em **Mais**, lista os arquivos novos e, se pedido, os ignorados, com o tamanho. Nada vem marcado, e o que você escolher vai para a Lixeira (no WSL, a exclusão é definitiva).
- **Desfazer:** volta a última operação que mudou o histórico (merge, rebase, reset, revert, cópia, correção ou pull), enquanto a branch não mudar de novo e o painel estiver aberto. Não passa por cima de alterações locais, e o que nunca foi commitado e já foi descartado não volta.
- **Stashes:** **Guardar…** tira as alterações da pasta; elas aparecem no grafo e na lista de branches, onde o botão direito retira, aplica ou exclui.
- **Remoto:** Pull e Push só acontecem quando você pede. A busca também, a não ser que você ligue a busca automática em **Configurações > Git**: ela só traz as novidades do remoto e avisa. Se as branches divergiram, o painel pergunta entre merge e rebase. Depois de reescrever commits já enviados, o Push oferece forçar: lista o que sai do remoto e não envia nada se alguém tiver enviado algo depois da última busca. Senhas ficam com o gerenciador de credenciais do Git; o painel não pede nem guarda.
- **Comandos:** digite um comando do Git (`reset --mixed HEAD~1`) e veja a saída ali mesmo. Se ele puder apagar trabalho, o painel diz o que se perde e pergunta antes. O que precisa de editor ou de respostas vai para o terminal, escrito e sem executar.
- **Linha de comando:** abre um terminal na raiz do repositório para qualquer outro comando do Git, e o grafo acompanha. O botão direito num botão do painel mostra o comando que ele executa e permite só escrevê-lo no prompt.

Em pastas do WSL e, no Linux, para arquivos salvos por outros programas, ele se atualiza ao voltar para a janela, ao fim de um comando ao lado ou em **Atualizar**.

## Nova release

No painel Git, **Mais > Nova release…** (ou **Nova release do repositório atual** na paleta) monta uma versão em quatro partes:

1. **Commits:** os que ainda não foram lançados, todos marcados. Desmarcar algum faz uma **release parcial**: o código dela é o da última versão mais os commits marcados. Um merge vale por um item e pode ser aberto. O app avisa quando um commit marcado mexe nos mesmos arquivos de um que ficou de fora.
2. **Versão:** sugerida pelos commits. Pode ser gravada em `package.json`, `package-lock.json`, `.csproj` e `Directory.Build.props`.
3. **Notas:** arraste, reescreva ou tire itens. Os commits não mudam.
4. **Conferir:** só preparar, criar a tag (com ou sem envio a um remoto) ou abrir um pull request. As etapas aparecem com os comandos antes de qualquer mudança.

Em **Commits**, a busca acha por mensagem, autor ou hash, e um botão marca os achados. Depois que a tag é enviada ao GitHub, a janela oferece publicar a página da versão com as notas, se quiser como rascunho.

**Branch da release:** começa na que está aberta e pode ser qualquer outra branch local. Escolher outra não troca a sua: se a release precisar mudar arquivos dela (o merge ou o número da versão), isso é feito em uma pasta ao lado da sua, que você remove ao concluir.

**Commits de outra branch:** em **Trazer commits de**, escolha por exemplo a `develop` para lançar pela `main` o que ainda não chegou nela. Na branch principal, o app avisa quando a `develop` (ou outra branch de integração conhecida) tem commits faltando. Com tudo marcado, a release começa juntando essa branch na da release com um merge; se você cancelar antes do envio, o merge é desfeito, a não ser que já haja outros commits depois dele. Com só alguns marcados, é uma release parcial, e nenhuma das duas branches muda.

**Por pull request:** a versão é montada na branch `release/<versão>`, enviada e aberta como pull request para a branch que você escolher, com as notas na descrição. Depois do merge, volte à janela e continue: a tag é criada no commit que ficou na branch de destino, mesmo com squash. Se um envio direto for recusado porque a branch é protegida, a janela oferece esse caminho com o que já foi montado.

A release parcial é montada na branch `release/<versão>`, em uma pasta ao lado da sua, então seu trabalho atual não muda. Ela para depois de montada, para você testar antes da tag. Conflitos são resolvidos no painel Git, e **Cancelar a release** apaga só o que ela criou. A montagem fica salva se você fechar o app.

## Digitar em vários painéis

Numa aba dividida, **Ctrl+Shift+I** (ou o botão direito na aba) faz tudo o que você digita ou cola num painel chegar a todos. Os painéis que recebem ficam com borda e o selo **Transmitindo**; um clique no selo tira ou devolve o painel. Colar várias linhas pede confirmação. A transmissão nunca volta ligada ao reabrir o app.

**Executar em…** (botão direito no comando salvo, ou na paleta) manda um comando a vários painéis abertos e a hosts SSH, que abrem numa aba dividida. A janela mostra o texto que cada alvo vai receber e só envia depois de **Executar em N alvos**; no fim, avisa em quais não foi possível.

## Docker e portas

**Docker e portas** (paleta) lista as portas TCP em escuta com o processo dono e, quando o processo nasceu de uma aba do Gunslinger, a aba (clique para ir até ela). **Encerrar processo** pede confirmação e encerra a árvore do processo. A seção de containers usa o CLI do Docker (`docker ps -a`): iniciar, parar, reiniciar, remover, e **Logs**/**Shell** abrem uma aba nova com `docker logs -f` ou `docker exec -it ... sh`. Sem Docker instalado ou com o daemon parado, o painel mostra o motivo. A lista se atualiza a cada 5 s.

## Executor de testes

Com um projeto aberto, **Executor de testes** (paleta) lista os projetos de teste .NET (xUnit, NUnit, MSTest) e os pacotes Node com Vitest ou Jest. Os testes rodam fora do terminal e o painel mostra aprovados, falhas e ignorados, com mensagem e stack trace (caminhos clicáveis), **Rodar só este**, **Rodar só as falhas**, cancelamento e a saída bruta. No Node, o app usa o script `test` do pacote com o reporter JSON do framework.

## Perfis de ambiente

Em **Configurações > Ambientes**, crie conjuntos de variáveis (por exemplo Dev, Homologação, Produção, com `ASPNETCORE_ENVIRONMENT` e connection strings). Na paleta:

- **Nova aba com ambiente: <nome>**: as variáveis entram no processo do shell (não aparecem no histórico).
- **Aplicar ambiente: <nome>**: digita `set`/`$env:`/`export` na aba ativa, com pré-visualização. Ambientes marcados como sensíveis pedem confirmação explícita.

A aba mostra o ambiente ativo com a cor dele, e a barra de status mostra o nome. Variáveis marcadas como **secretas** (senhas, tokens, connection strings) ficam cifradas pelo cofre do sistema em `environment-secrets.json`, e só o nome delas vai para o `settings.json`. As outras ficam em texto puro. **Aplicar ambiente** escreve os valores no terminal; para um ambiente com segredos, o app oferece abrir uma aba nova.

## Destaque de logs

Erros (vermelho), avisos (amarelo) e sucesso (verde) são destacados na saída: mensagens do MSBuild, níveis `fail:`/`warn:` do ASP.NET Core, `npm WARN`, resultados de testes. O destaque é só visual (copiar e buscar veem o texto original) e não age em programas de tela cheia. Ligue e desligue com **Alternar destaque de logs** na paleta, ou personalize em `settings.json`:

```jsonc
"logHighlight": {
  "enabled": true,
  "rules": [{ "pattern": "PEDIDO-\\d+", "ignoreCase": false, "foreground": "#58a6ff" }]
}
```

## Workspaces

Monte as abas e painéis do dia (por exemplo API + front + shell livre) e use **Salvar abas como workspace** na paleta. Depois, **Abrir workspace: <nome>** recria tudo, com perfis, pastas e projetos. Em **Gerenciar workspaces**, defina um comando inicial por painel (como `dotnet watch run` ou `npm run dev`); ao abrir, o app lista os comandos e só os executa depois da sua confirmação. Os workspaces ficam em `%APPDATA%\Gunslinger\workspaces.json`.

Um painel de workspace também pode ser um host SSH ("SSH: <host>" no lugar do perfil): com comando inicial, ele conecta depois da confirmação e só envia o comando quando a conexão estiver pronta; sem comando, abre como "Desconectado".

## Hosts SSH

A seção **Hosts** do painel lateral guarda os servidores. A conexão é feita pelo próprio app (biblioteca `ssh2`, sem depender do `ssh.exe`), e cada conexão é uma aba de terminal como as outras.

- **Hosts e grupos:** **+** cadastra um host (nome, endereço DNS/IPv4/IPv6, porta, usuário, identidade ou chave, host de salto, keepalive, cor e tags); **Novo grupo** cria um grupo. Grupos podem ficar dentro de grupos, e cada campo vazio do host herda do grupo mais próximo que o define (o formulário mostra a origem: "ops (herdado de Produção)").
- **Conectar:** Enter ou clique duplo na linha, o botão **Conectar**, ou **Conectar: <host>** na paleta. Os dois botões seguintes conectam dividindo o painel ativo. Dividir um painel SSH abre outro painel no mesmo servidor.
- **Conexão rápida:** digite `usuário@endereço:porta` na busca de hosts. **Salvar host** cadastra depois.
- **Autenticação:** chave configurada → agente SSH → senha salva → perguntas do servidor (keyboard-interactive, inclusive 2FA). O que faltar é pedido num diálogo; "Salvar no keychain" vem desmarcado e não aparece para códigos 2FA. Abas do mesmo host compartilham a conexão, então senha e código são pedidos uma vez.
- **Host de salto (ProxyJump):** até 5 saltos, cada um verificado e autenticado com as próprias credenciais; ciclos são recusados ao salvar.
- **Queda:** a aba mantém a saída e mostra "Conexão encerrada" com o motivo; **Reconectar** (ou Enter) abre uma sessão nova no mesmo painel. O app nunca reconecta sozinho.
- **Importar do OpenSSH:** o botão de importar na seção Hosts lê o `~/.ssh/config` (`Host`, `HostName`, `User`, `Port`, `IdentityFile`, `ProxyJump`, `ServerAliveInterval`, `ForwardAgent`) e mostra a prévia; `Host *` vira padrão do grupo "Importados do OpenSSH" e o que não é suportado aparece como ignorado.

**Keychain** (chave na seção Hosts): chaves Ed25519, ECDSA e RSA (OpenSSH ou PEM) importadas como cópia cifrada, como referência ao arquivo ou coladas, ou **geradas** no app (Ed25519 ou RSA 4096, com frase-senha opcional), com **Copiar pública** e exportação; e **identidades** (usuário + senha e/ou chave) compartilhadas entre hosts. Senhas, frases-senha e chaves guardadas ficam cifradas pelo cofre do Windows (DPAPI) em `secrets.json` e nunca chegam à interface: o formulário mostra só "Senha salva", com Substituir e Apagar. Excluir uma chave ou identidade em uso lista quem a usa.

**Túneis** (setas na seção Hosts): encaminham portas pela conexão SSH, sem precisar de uma aba aberta. **Local** abre uma porta desta máquina para um serviço visto pelo servidor (um banco interno, por exemplo), **Remoto** faz o caminho contrário e **SOCKS** abre um proxy. Cada regra pode ligar junto com a aba do host. Por padrão só esta máquina alcança a porta; expor na rede pede confirmação. Porta ocupada mostra qual processo a usa.

**Arquivos (SFTP):** botão direito no host > **Abrir SFTP**, **SFTP: <host>** na paleta ou **Abrir SFTP** na barra de status de uma aba SSH, que usa a mesma conexão sem pedir a senha de novo. O painel tem uma coluna para cada lado. Arraste entre elas ou do Explorer para enviar. As transferências vão para uma fila (3 por vez), com cancelar e **Tentar de novo**, que retoma de onde parou. Nada é substituído sem perguntar. **Editar** abre o arquivo no seu editor e, a cada vez que você salva, pergunta antes de enviar. Exclusões locais vão para a Lixeira; as do servidor são definitivas.

**Hosts conhecidos:** toda conexão, inclusive de saltos, confere a chave do servidor antes de enviar credenciais. Servidor novo mostra o fingerprint SHA256 com **Confiar e conectar**, **Conectar só desta vez** ou **Cancelar**; chave alterada bloqueia com os dois fingerprints e só segue por **Substituir a chave gravada…** (com segunda confirmação); chave `@revoked` bloqueia sem opção. Em **Configurações > SSH e hosts conhecidos** ficam a lista, a importação do `~/.ssh/known_hosts`, o agente (OpenSSH do Windows, Pageant ou nenhum), o keepalive padrão (30 s) e o tempo limite de conexão (20 s).

## Abas como administrador

No menu da seta de nova aba, o botão **Admin** ao lado de PowerShell, CMD e Git Bash abre o shell elevado (também na paleta: "Nova aba como administrador"). A confirmação é sempre o UAC do Windows.

- Com o **sudo do Windows em modo inline** (Windows 11 24H2+: Configurações > Sistema > Para desenvolvedores > Habilitar sudo, ou `sudo config --enable normal` como administrador) ou com o **gsudo** instalado, a aba elevada fica dentro do Gunslinger, marcada com um escudo.
- Sem nenhum dos dois, o shell elevado abre numa janela separada do Windows.

## Plugins

Plugins são **só dados**: uma pasta em `%APPDATA%\Gunslinger\plugins\` com um `plugin.json` (aceita comentários). Nenhum código de plugin é executado. Contribuições de plugins aparecem junto com as suas, marcadas com o nome do plugin e sem editar/excluir; comandos seguem as mesmas regras de execução dos comandos salvos.

```jsonc
{
  "id": "kit-loja",            // minúsculas, números, "." e "-"
  "name": "Kit Loja",
  "version": "1.0.0",
  "description": "Atalhos do time",
  "contributes": {
    "commands": [{ "id": "db", "name": "Subir banco", "command": "docker compose up -d db" }],
    "workspaces": [{ "id": "full", "name": "Loja", "tabs": [{ "type": "pane", "pane": { "command": "npm run dev" } }] }],
    "profiles": [{ "id": "node", "name": "Node REPL", "executable": "node.exe" }],   // id final: plugin.kit-loja.node
    "themes": [{ "id": "escuro", "name": "Loja Escuro", "theme": { "background": "#101010", "foreground": "#e0e0e0", "cursor": "#ffffff", "selection": "#333333", "ansi": ["#000000", "..."] } }],
    "logHighlight": [{ "pattern": "PEDIDO-\\d+", "foreground": "#ff79c6" }]
  }
}
```

Em **Configurações > Plugins** ficam a lista, os erros de validação (chave desconhecida, `id` repetido, JSON inválido), ativar/desativar (`plugins.disabled` no `settings.json`), abrir a pasta e recarregar. Mudanças na pasta entram sem reiniciar. Temas de plugins aparecem em **Aparência > Aplicar tema** e são copiados para as suas cores.

## Cores

Em **Configurações > Aparência** dá para mudar as cores da interface (fundo, painéis, realce, borda, texto, texto secundário, destaque, erro, aviso e sucesso) e as do terminal (fundo, texto, cursor, seleção e as 16 cores ANSI). As cores de perfis e ambientes usam o mesmo seletor.

Clicar numa cor abre o seletor:

- campo **hexadecimal**, que aceita `#rrggbb`, `#rgb`, `rgb(18, 52, 86)` ou `18, 52, 86`;
- controles **R, G e B** (barra e número, de 0 a 255) e a prévia da cor atual ao lado da nova;
- a **paleta**: **+ Salvar cor** guarda a cor, o botão direito remove, um clique duplo aplica e **Restaurar paleta** volta às sugeridas.

A cor só é gravada em **Aplicar** (ou Enter no campo hexadecimal); Esc ou clicar fora descarta. As cores ficam em `appearance.ui`, `appearance.theme` e `appearance.palette` no `settings.json`, e **Restaurar cores padrão** volta a interface ao original.

## Configuração

Os arquivos ficam em `%APPDATA%\Gunslinger`:

| Arquivo | Conteúdo |
|---|---|
| `settings.json` | tema, fonte, atalhos, editor, perfil padrão, notificações e perfis de shell (aceita comentários) |
| `commands.json` | comandos salvos |
| `projects.json` | perfis de projeto |
| `workspaces.json` | workspaces |
| `hosts.json` | hosts, grupos e túneis SSH |
| `keychain.json` | chaves e identidades (só metadados, nenhum segredo) |
| `secrets.json` | senhas, frases-senha e chaves guardadas, cifradas pelo cofre do Windows (não editar) |
| `environment-secrets.json` | valores das variáveis secretas dos ambientes, cifrados pelo cofre do sistema (não editar) |
| `known_hosts.json` | chaves dos servidores confiáveis |
| `logs/` | erros do app, só nesta máquina |
| `history/` | snapshots do histórico de dados |
| `state.json` | estado interno (painel, recentes, cache de detecção), não editar |

Mudanças feitas direto nos arquivos são aplicadas sem reiniciar. Se um arquivo ficar inválido, o app continua abrindo com os valores padrão, mostra um aviso com a linha do erro e não grava nada nesse arquivo até você corrigi-lo (a versão anterior fica em `<arquivo>.bak`).

### Histórico de dados

A cada mudança em configurações, comandos, projetos, workspaces ou hosts (pela interface ou editando os arquivos), o Gunslinger guarda uma versão em `history/`, sem repetir estados iguais. O keychain e os hosts conhecidos ficam de fora: restaurar uma versão antiga não deve trazer de volta como confiável uma chave de servidor que você substituiu. Em **Configurações > Histórico** (ou **Histórico de dados** na paleta) dá para criar um ponto de restauração com nome, restaurar qualquer versão (o estado atual fica salvo como "Antes de restaurar") e excluir versões. Ficam as 50 versões automáticas mais recentes; pontos com nome só saem se você excluir. O histórico é local: nada é enviado para fora da máquina.

Editor padrão: VS Code (`code -g {file}:{line}:{column}`). Para outro editor:

```jsonc
"editor": { "command": "notepad++", "args": ["-n{line}", "{file}"] }
```

## Comandos salvos e projetos

- Variáveis no formato `{nome}` são pedidas antes de executar, com pré-visualização do comando final. `{{` e `}}` geram chaves literais, e trechos como `{ $_.Name }` do PowerShell não viram variáveis.
- **Executar** envia o comando com Enter; **Inserir** só digita o texto no prompt. Nada é executado sem uma dessas ações.
- Projetos (botão **Projetos** no painel) podem ser .NET, Node.js ou os dois. Para .NET, o app sugere `--project` e `--startup-project` e oferece os comandos de migrations; para Node, lista os scripts de cada `package.json` (inclusive em subpastas) usando o gerenciador detectado pelo campo `packageManager` ou pelo arquivo de lock (npm, yarn, pnpm ou bun).
- Perfis customizados aceitam um ícone embutido ou uma imagem `.png`, `.ico` ou `.svg` (até 256 KB), escolhida em **Escolher imagem…**.
- Projetos .NET com `Properties/launchSettings.json` ganham o grupo **Perfis de execução**: cada perfil do tipo Project vira `dotnet run` e `dotnet watch run` com `--launch-profile` (URLs e variáveis na descrição).
- **Importar/Exportar** (paleta) troca comandos, perfis customizados, projetos e hosts SSH em JSON, com prévia e resolução de conflitos. Hosts levam junto grupos, saltos e identidades, mas nunca senhas, frases-senha nem chaves guardadas no keychain (chaves por arquivo vão como referência ao caminho).

## Integração com o shell

Para saber a pasta atual de cada aba e quando um comando começa e termina (usado pela barra de status, pelos links relativos e pelas notificações), o Gunslinger injeta um trecho no prompt **sem alterar seus arquivos de perfil**:

- **PowerShell:** script enviado via `-EncodedCommand` depois do seu `$PROFILE`. Funciona com a política de execução `Restricted` e envolve o seu `prompt` (oh-my-posh e starship continuam funcionando).
- **Git Bash / WSL:** `bash --rcfile`, que carrega `/etc/profile` e o seu `~/.bash_profile`/`~/.profile`/`~/.bashrc` como num login.
- **CMD:** variável `PROMPT`.

Para desligar em um perfil, use `"shellIntegration": false` em `profiles.overrides.<id>` (perfis detectados) ou no perfil customizado. Sem integração, a aba usa a pasta inicial e não gera notificações de comando demorado.

## Recarregar ambiente

Quando um instalador ou o `setx` muda as variáveis de ambiente, o Windows avisa os programas abertos e o Gunslinger relê as variáveis do usuário e do sistema no Registro sozinho (só cria um ambiente novo se algo mudou de fato). Para mudanças que não avisam (como `reg add` ou nvm-windows), use **Recarregar ambiente** na paleta. Abas novas usam o ambiente novo; abas abertas mostram "ambiente desatualizado" na barra de status, com a opção de reiniciar.

Com o `fnm` por sessão (`fnm env --use-on-cd`), o PowerShell e o Bash informam a versão do Node ativa na aba, e a barra de status mostra essa versão.

## Sessão, histórico de comandos e processos

- **Última sessão:** ao abrir, o app reabre as abas e painéis que estavam abertos (perfil, pasta e projeto; nenhum comando é executado). Abas SSH voltam como "Desconectado" e só conectam quando você pedir; conexões rápidas não são reabertas. Desligue em **Configurações > Terminal e editor**.
- **Histórico de comandos:** **Ctrl+Shift+H** busca nos comandos digitados em todas as abas. Enter escreve o comando no terminal ativo sem executar; Ctrl+Enter executa. Ficam os 500 mais recentes, sem repetição, no `state.json`. Comandos começados por espaço não são guardados; dá para desligar e limpar o histórico em **Configurações > Terminal e editor**.
- **Processos que saem da aba:** cada aba acompanha tudo o que o shell iniciou, inclusive processos que saem da árvore dela (`start`, servidores em segundo plano). Ao fechar a aba ou o app, os que continuam rodando são listados com **Encerrar** ou **Manter rodando**. A opção **Ao fechar uma aba…** troca para encerrar sempre ou manter sempre. Sair com `exit` mantém os processos.

## Atualizações

O app instalado procura versões novas nas releases do GitHub ao abrir e a cada 4 horas, baixa em segundo plano e mostra **Versão X pronta · Reiniciar** na barra de status. A instalação acontece ao reiniciar pelo botão ou na próxima vez que o app fechar. Em **Configurações > Sobre e atualizações** ficam a versão, **Procurar atualizações** e a opção de desligar a verificação automática.

Para publicar uma versão, com o código já no `main`: no GitHub, **Actions > Release > Run workflow** e escolha o tipo: `correcao` (1.2.0 → 1.2.1), `recursos` (→ 1.3.0) ou `grande` (→ 2.0.0). Pelo terminal: `gh workflow run release.yml -f tipo=recursos`. Windows, Linux e macOS são testados e empacotados ao mesmo tempo; só se todos passarem o número é gravado no `main` e a release sai, com os instaladores e o `latest.yml` que a atualização automática lê. Se algo falhar, nada é publicado: **Re-run failed jobs** repete só o que falhou.

## Se algo der errado

Erros do app são gravados em `logs/`, só na sua máquina. Em **Configurações > Sobre e atualizações**, **Copiar diagnóstico** junta versões e os últimos erros para colar num relato. Confira o texto antes de enviar. Se uma parte da tela falhar, só ela mostra o erro, e os terminais continuam abertos.

## Limitações conhecidas

- **fnm no CMD:** o CMD não tem como informar a versão do Node da sessão; a barra de status mostra a do ambiente do app.
- **WSL:** em pastas internas da distribuição, a barra de status mostra o Git (consultado pelo `git` do Linux), mas não mostra as versões de Node e .NET. Distribuições cujo shell padrão não é bash abrem sem integração.
- **Git Bash e emoji:** o console do MSYS não repassa caracteres fora do plano básico do Unicode (como emoji). Acentos e CJK funcionam; no CMD, PowerShell e WSL o emoji aparece normalmente.
- **ConPTY:** o app usa o ConPTY do sistema. O ConPTY embutido no node-pty descarta as sequências da integração com o shell.
- **Serviços e abas elevadas:** serviços do Windows não são filhos do shell, e o Gunslinger não acompanha os processos de abas como administrador; esses não entram na pergunta ao fechar a aba.
- **Assinatura:** o instalador não é assinado; o SmartScreen avisa no primeiro download ("Mais informações > Executar assim mesmo").
- Notificações do Windows dependem do atalho no Menu Iniciar criado pelo instalador; rodando via `npm run dev`, podem não aparecer.
- **Abas SSH:** sem integração com o shell do servidor, a pasta atual e o comando em execução não são rastreados (a aba não entra na pergunta de "comandos rodando" ao fechar). Comandos salvos executados com uma aba SSH ativa abrem uma aba local.
- **Algoritmos SSH:** assinatura `ssh-rsa` (SHA-1), cifras CBC e `diffie-hellman-group1-sha1` não são oferecidos; servidores que só tenham esses mostram "Nenhum algoritmo em comum com o servidor". Certificados SSH, chaves FIDO (`sk-*`) e Kerberos não são suportados.

## Desenvolvimento

Veja [CLAUDE.md](CLAUDE.md) para a estrutura e as regras do código, e [openspec/changes/add-gunslinger-mvp](openspec/changes/add-gunslinger-mvp) para a especificação do MVP. As especificações dos recursos prontos ficam em [openspec/specs](openspec/specs). Trabalho futuro em [docs/BACKLOG.md](docs/BACKLOG.md).

```bash
npm run dev        # app com HMR
npm test           # unitários (Vitest)
npm run test:e2e   # build + Playwright
npm run lint && npm run typecheck
```

O VS Code define `ELECTRON_RUN_AS_NODE=1` no terminal integrado; remova a variável para rodar o Electron fora dos scripts de teste.
