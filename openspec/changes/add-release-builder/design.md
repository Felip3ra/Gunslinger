## Context

O painel Git já tem o necessário para mudar o repositório com segurança: operações nomeadas, fila de escrita por repositório, prévia do comando, cópia de commits, worktrees, tags, envio e resolução de conflitos. Falta juntar isso em uma sequência com estado próprio, que pode parar no meio e continuar.

Uma versão do Git é um commit, e um commit leva todo o histórico anterior. Escolher o que entra no código exige, portanto, um histórico novo com só esses commits.

## Goals / Non-Goals

**Goals:**
- Escolher commits que entram no código, com o trabalho atual intocado.
- Nada sai do computador antes de uma lista conferida.
- Funcionar em qualquer repositório; o GitHub é um acréscimo.

**Non-Goals:**
- Garantir que uma combinação de commits compila ou funciona.
- Guardar credenciais ou falar com a API do GitHub diretamente.
- Substituir o CI.

## Decisions

### 1. Release parcial em uma worktree
A branch `release/<versão>` nasce na tag da última versão, em uma worktree ao lado do repositório (`<pasta>-release-<versão>`), e recebe `git cherry-pick -x` dos commits marcados. Trocar de branch na pasta atual exigiria guardar as alterações locais e faria o editor e os servidores em execução recarregarem.

Os conflitos usam o painel Git aberto nessa worktree, sem tela nova. Cancelar remove a worktree e a branch só se foram criadas por esta montagem e a branch ainda não foi enviada. Ao concluir, a janela oferece remover a pasta; a branch fica.

A branch é criada na versão anterior, e não a partir do `main` com reversões: reverter deixaria no histórico da release o código que ficou de fora.

### 2. O que já foi lançado
A lista sai de `git log --cherry-pick --right-only <última>...HEAD`, que descarta cópias idênticas. Uma cópia ajustada em um conflito tem conteúdo diferente; ela é reconhecida pela linha `(cherry picked from commit …)` que o `-x` deixa nos commits da release. Assim a informação está no repositório e vale em outro computador, sem um registro próprio.

A última versão é a maior por número entre todas as tags, porque a tag de uma release parcial não está no histórico do `main`. Pré-lançamentos (`1.5.0-beta.1`) aparecem, mas não servem de base para a sugestão.

### 3. Merges
A lista segue o primeiro pai: um merge é um item, e marcá-lo copia o efeito dele inteiro (`cherry-pick -m 1`). Aberto, os commits da branch incorporada podem ser marcados um a um, e o merge deixa de ser copiado.

### 3a. Commits de outra branch
A lista da branch atual continua igual, e os da branch trazida vêm depois: `git log --cherry-mark --right-only HEAD...<origem>`, sem o que já está na última versão. O que vem de outra branch nunca é ancestral da atual, então essa ordem serve para copiar em uma release parcial.

Com tudo marcado, a etapa é `git merge --no-ff` na pasta atual: é onde a branch está selecionada, e o Git não deixa abri-la em outra worktree. Por isso as alterações locais são conferidas antes. O `--no-ff` mantém o merge como um item só na lista. Copiar os commits, em vez do merge, faria os mesmos commits voltarem a cada release.

Cancelar usa `git merge --abort` ou `git reset --keep`, que se recusam a apagar alterações locais, e só quando a branch está exatamente onde a release a deixou.

Um merge com squash feito fora do app perde a ligação com a origem: os commits dela continuam aparecendo como não lançados. Não há como reconhecê-los com segurança.

### 4. Relação entre commits
O aviso compara os arquivos de cada commit marcado com os dos anteriores desmarcados. É barato e explica o motivo. Uma dependência entre arquivos diferentes não aparece; por isso o texto fala em "podem depender", e a montagem parcial sempre recomenda testar.

### 5. Etapas como dados
Uma função pura recebe a montagem e o estado do repositório e devolve as etapas (id, comando mostrado, local ou remoto). A mesma lista serve à conferência e à execução. Cada etapa sabe verificar se já está feita, o que permite continuar após uma falha ou após reabrir o app sem um registro paralelo.

A confirmação leva os hashes vistos (branch, última tag). O main confere de novo antes da primeira etapa.

O envio de branch e tag juntas usa `git push --atomic`: ou as duas chegam, ou nenhuma. Nunca há push forçado.

### 6. Versão do projeto
Só arquivos conhecidos, alterando apenas o valor: `package.json` e a raiz do `package-lock.json`, `<Version>` em `.csproj` e `Directory.Build.props`. `npm version` não é usado porque executa scripts do projeto. A mudança vira um commit na branch da release; em uma parcial, o `main` não recebe esse commit, e a janela diz isso.

### 7. GitHub pelo `gh`
`gh` roda pelo `runTool`, com o ambiente do `EnvironmentService` e limite de tempo. O login fica com ele; o app só consulta `gh auth status`, sem a opção que mostra o token. As notas vão pela entrada padrão (`--notes-file -`), e não por argumento. O repositório é passado sempre em `--repo`, vindo do remoto escolhido.

Um rascunho não tem tag, mas aponta para um commit que precisa existir no remoto; por isso a branch da release é enviada também nesse caso, e a conferência mostra isso.

Os anexos são escolhidos pelo diálogo do sistema. O main guarda os caminhos e entrega ao renderer um identificador, o nome e o tamanho.

### 8. Azure DevOps pelo `az`
Mesma ideia do `gh`: o login fica com o `az`, e o app só consulta se ele existe e está conectado. O tipo do remoto sai do endereço (`dev.azure.com`, `*.visualstudio.com`, `ssh.dev.azure.com`), que também dá organização, projeto e repositório. `az pipelines run` aciona a pipeline e `az pipelines runs show` acompanha, sempre com `--output json`.

GitHub e Azure DevOps ficam atrás de uma porta só (`ReleaseHost`: disponível, abrir pull request, ver pull request, acionar, acompanhar). A publicação com página e anexos existe só no GitHub.

O envio não supõe `--atomic`: se o servidor não o aceita, a branch vai antes e a tag só depois de ela ser aceita. Isso já vale na etapa 1.

### 9. Pull request
`gh pr create` e `az repos pr create`, com a branch `release/<versão>` como origem. Numa release completa, ela é criada para isso, porque a `main` protegida não recebe o commit da versão. O corpo vai por arquivo ou entrada padrão.

A tag espera o merge: antes dele, o commit final pode mudar (squash, rebase). Depois, o app confere o estado do pull request, busca a branch de destino e marca o commit do merge.

### 10. Workflows
Os arquivos de `.github/workflows` são lidos com `yaml`, na versão do commit que será lançado. Interessam `on.workflow_dispatch` (com os `inputs`) e `on.push.tags`. O app não adivinha qual é o de release: sugere pelo nome, e a pessoa confirma na primeira vez.

`gh workflow run` só aceita um workflow que exista na branch padrão e na branch usada. Uma release parcial nasce na última versão, então o workflow de lá é o antigo: se ele não tiver o botão, a janela avisa e oferece os outros destinos.

O workflow do Gunslinger recusa hoje tudo que não é `main`. Ele passa a aceitar `release/*`: usa o número da branch, grava a versão nela e só marca a release como a mais recente se o número for o maior.

### 11. Andamento
`gh run view --json` a cada 10 s, só com a janela aberta e o workflow rodando. O workflow acionado é achado pela branch, pelo evento e pelo horário, já que `gh workflow run` pode não devolver o identificador.

### 12. Montagem salva
`releases.json` na pasta do app, com gravação atômica, uma montagem por repositório. Guarda hashes, textos e escolhas; nunca a saída do `gh`. Fica fora do repositório para não sujar o status.

## Risks / Trade-offs

- **A combinação nunca foi testada** → aviso fixo na release parcial, terminal na pasta e Rascunho como padrão.
- **Muitos conflitos em uma seleção espalhada** → o aviso de arquivos em comum aparece antes, e cancelar volta tudo.
- **Correção ajustada só na release** → o conflito resolvido ali não volta ao `main`; a janela lista esses commits ao concluir.
- **Pasta extra no disco** → remoção oferecida ao concluir, e a worktree aparece na lista do painel.
- **`gh` ou `az` mudam a saída** → só `--json`, com schema; falha vira mensagem, e a release continua pelo navegador.

## Migration Plan

Só acrescenta. `releases.json` ausente significa nenhuma montagem. Os workspaces e as configurações não mudam.

## Open Questions

Nenhuma que impeça a etapa 1.
