## 1. Etapa 1: domínio

- [x] 1.1 `src/shared/release/version.ts`: tags de versão, maior versão, próximas e sugestão, com testes (com e sem `v`, pré-lançamento, sem tags)
- [x] 1.2 `src/shared/release/notes.ts`: agrupar por prefixo, ordem, texto trocado, fora das notas e introdução; testes do texto final
- [x] 1.3 `src/shared/release/selection.ts`: total ou parcial, merges abertos e commits relacionados por arquivo, com testes
- [x] 1.4 `src/shared/release/steps.ts`: etapas e comandos por destino, com testes; schemas e canais `release:*`

## 2. Etapa 1: main

- [x] 2.1 Leitura dos commits não lançados; testes em repositório temporário com release parcial anterior, cópia ajustada em conflito e merge
- [x] 2.2 Montagem em worktree com `cherry-pick -x`, continuar e cancelar; testes com alterações locais, conflito, branch existente e merge
- [x] 2.3 Atualização da versão em `package.json`, `package-lock.json`, `.csproj` e `Directory.Build.props`; testes que comparam os bytes (CRLF, BOM, recuo)
- [x] 2.4 Execução das etapas com conferência dos hashes, parada na falha e continuação; testes com remoto local que recusa o envio
- [x] 2.5 `releases.json` com gravação atômica e commits que sumiram, com testes
- [x] 2.6 Handlers, `composition.ts` e pergunta ao sair com etapas em andamento

## 3. Etapa 1: renderer

- [x] 3.1 Fatia `release`, entrada no menu Mais e na paleta, com motivo quando indisponível
- [x] 3.2 Seleção: o que entra e o que fica, merges abertos, avisos com "Incluir também", por mouse e teclado
- [x] 3.3 Versão e notas com arrastar, reescrever, introdução e prévia
- [x] 3.4 Destino, conferência, andamento das etapas, conflito levando ao painel e terminal na pasta da release
- [x] 3.5 e2e: release completa com tag, parcial sem o commit desmarcado e com alterações locais intactas, conflito resolvido, cancelar, fechar e continuar
- [ ] 3.6 README, manual do site (só quando a versão sair), lint, tipos e suítes no CI dos três sistemas

## 3a. Commits de outra branch

- [x] 3a.1 Leitura dos commits da origem, sem repetir os já copiados ou lançados, e sugestão da branch de integração, com testes
- [x] 3a.2 Etapa de merge: conferência, conflito, continuar e cancelar, com testes em repositório temporário
- [x] 3a.3 Campo, sugestão e origem de cada commit na janela, com e2e
- [x] 3a.4 README e manual do site (quando a versão sair)

## 3b. Branch da release

- [x] 3b.1 Leitura e montagem a partir de uma branch que não está aberta, em pasta separada, com testes de conflito, cancelar, envio e branch aberta em outra pasta
- [x] 3b.2 Campo "Branch da release" na janela, com e2e
- [ ] 3b.3 Manual do site (quando a versão sair)

## 4. Etapa 2: GitHub

- [ ] 4.1 `gh`: disponibilidade, login e repositório do remoto (HTTPS e SSH), com testes por um `gh` falso
- [ ] 4.2 Rascunho e publicação com notas pela entrada padrão, tag antes ou pelo GitHub, e nova tentativa sem duplicar
- [ ] 4.3 Anexos pelo diálogo do sistema, com conferência de tamanho e existência
- [ ] 4.4 Interface e e2e com o `gh` falso
- [ ] 4.5 Conferir com um rascunho real em um repositório de teste, com autorização

## 5. Etapa 2: pull request e Azure DevOps

- [x] 5.1 Porta `PullHost` (`src/main/pulls`) e reconhecimento do remoto (GitHub e Azure DevOps, HTTPS e SSH), com testes
- [x] 5.2 Pull request com `gh` e `az`: destino, título e notas, sem aprovar nem completar; testes com ferramentas falsas
- [x] 5.3 Tag depois do merge, inclusive com squash, e volta à janela no mesmo ponto
- [x] 5.4 `az`: disponibilidade, login e extensão, com o que falta explicado na janela
- [x] 5.5 Interface e e2e com um `gh` falso; envio direto recusado passa a ir por pull request
- [ ] 5.6 Conferir com um projeto real do Azure DevOps, com autorização

## 6. Etapa 3: workflows e pipelines

- [ ] 6.1 Leitura dos workflows por botão e por tag, campos e escolha salva, com testes
- [ ] 6.2 Pipelines do Azure DevOps: listar, rodar na branch ou na tag e acompanhar
- [ ] 6.3 Acionar, achar a execução e acompanhar jobs e falhas; testes com o `gh` falso
- [ ] 6.4 Interface do andamento e aviso ao terminar; e2e
- [ ] 6.5 `release.yml` aceita `release/*`, com a versão gravada na branch e "mais recente" só para o maior número; teste das etapas em repositório temporário
- [ ] 6.6 README, `docs/BACKLOG.md` e suítes no CI
