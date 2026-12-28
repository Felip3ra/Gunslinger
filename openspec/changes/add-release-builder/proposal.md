## Why

Lançar uma versão exige escolher o número, escrever as notas, criar a tag e publicar, em lugares diferentes. Quando algo do `main` ainda não está pronto, lançar só uma parte pede uma sequência de comandos fácil de errar. Uma janela no painel Git permite escolher os commits que entram no código da release, montar as notas e publicar, vendo antes tudo o que será feito.

## What Changes

A janela **Nova release** abre pelo painel Git e pela paleta e serve para qualquer repositório local. Entregue em três etapas, cada uma publicável sozinha.

**Etapa 1: escolher e montar**
- Lista dos commits que ainda não foram lançados, com caixa de seleção. **A seleção decide o que entra no código**, não só nas notas.
- Com todos marcados, a release usa a branch atual. Com parte deles, o app monta uma branch `release/<versão>` a partir da última versão, copiando só os marcados, em uma pasta separada: a branch e os arquivos em que a pessoa trabalha não mudam.
- Aviso quando um commit marcado mexe nos mesmos arquivos de um anterior desmarcado. Conflitos usam a tela do painel Git.
- Número sugerido (correção, recursos ou mudança grande) e notas agrupadas em Novidades e Correções, editáveis e reordenáveis, sem mudar os commits. Um commit pode entrar no código e ficar fora das notas.
- Destinos **Só preparar** (sem tag) e **Só a tag**.
- A montagem fica salva ao fechar.

**Etapa 2: GitHub**
- Destinos **Rascunho no GitHub** (padrão quando disponível) e **Publicar no GitHub**, com arquivos anexados, usando o `gh` já autenticado.
- Envio por **pull request**, no GitHub e no Azure DevOps, com a tag criada depois do merge.

**Etapa 3: projetos que geram os instaladores no GitHub ou no Azure DevOps**
- Roda a pipeline escolhida do Azure DevOps na branch ou na tag, usando o `az` já autenticado.
- Reconhece workflows acionados por botão ou por tag, aciona o botão quando for o caso e mostra o andamento e a etapa que falhou.
- O workflow de release do Gunslinger passa a aceitar branches `release/*`.

Fora desta change: GitLab e GitHub Enterprise (neles, só preparar ou só a tag), repositórios em servidores SSH, publicar pacotes em NuGet ou npm e assinar instaladores.

## Capabilities

### New Capabilities
- `release-builder`: montar uma release a partir dos commits escolhidos, com versão, notas, tag opcional, pull request, publicação no GitHub, pipelines do Azure DevOps e acompanhamento.

### Modified Capabilities
_Nenhuma._

## Impact

- **Shared**: `src/shared/release/` (próxima versão, agrupamento, notas, dependências entre commits, plano das etapas), schemas e canais `release:*`.
- **Main**: `src/main/release/` (serviço, montagem da branch, versão do projeto, `gh`), usando a fila e o executor de `src/main/git/`.
- **Renderer**: fatia `release`, janela, entrada no menu **Mais** e na paleta.
- **Dados**: montagens em `releases.json`, na pasta do app; nada é gravado no repositório.
- **Dependência nova**: `yaml`, na etapa 3, para ler os workflows. O `gh` é opcional e não vem com o app.
- **Repositório**: `.github/workflows/release.yml` (etapa 3).
