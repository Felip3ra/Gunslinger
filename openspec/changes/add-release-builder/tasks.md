## 1. Etapa 1: domínio

- [ ] 1.1 `src/shared/release/version.ts`: tags de versão, maior versão, próximas e sugestão, com testes (com e sem `v`, pré-lançamento, sem tags)
- [ ] 1.2 `src/shared/release/notes.ts`: agrupar por prefixo, ordem, texto trocado, fora das notas e introdução; testes do texto final
- [ ] 1.3 `src/shared/release/selection.ts`: total ou parcial, merges abertos e commits relacionados por arquivo, com testes
- [ ] 1.4 `src/shared/release/steps.ts`: etapas e comandos por destino, com testes; schemas e canais `release:*`

## 2. Etapa 1: main

- [ ] 2.1 Leitura dos commits não lançados; testes em repositório temporário com release parcial anterior, cópia ajustada em conflito e merge
- [ ] 2.2 Montagem em worktree com `cherry-pick -x`, continuar e cancelar; testes com alterações locais, conflito, branch existente e merge
- [ ] 2.3 Atualização da versão em `package.json`, `package-lock.json`, `.csproj` e `Directory.Build.props`; testes que comparam os bytes (CRLF, BOM, recuo)
- [ ] 2.4 Execução das etapas com conferência dos hashes, parada na falha e continuação; testes com remoto local que recusa o envio
- [ ] 2.5 `releases.json` com gravação atômica e commits que sumiram, com testes
- [ ] 2.6 Handlers, `composition.ts` e pergunta ao sair com etapas em andamento

## 3. Etapa 1: renderer

- [ ] 3.1 Fatia `release`, entrada no menu Mais e na paleta, com motivo quando indisponível
- [ ] 3.2 Seleção: o que entra e o que fica, merges abertos, avisos com "Incluir também", por mouse e teclado
- [ ] 3.3 Versão e notas com arrastar, reescrever, introdução e prévia
- [ ] 3.4 Destino, conferência, andamento das etapas, conflito levando ao painel e terminal na pasta da release
- [ ] 3.5 e2e: release completa com tag, parcial sem o commit desmarcado e com alterações locais intactas, conflito resolvido, cancelar, fechar e continuar
- [ ] 3.6 README, manual do site, lint, tipos e suítes no CI dos três sistemas

## 4. Etapa 2: GitHub

- [ ] 4.1 `gh`: disponibilidade, login e repositório do remoto (HTTPS e SSH), com testes por um `gh` falso
- [ ] 4.2 Rascunho e publicação com notas pela entrada padrão, tag antes ou pelo GitHub, e nova tentativa sem duplicar
- [ ] 4.3 Anexos pelo diálogo do sistema, com conferência de tamanho e existência
- [ ] 4.4 Interface e e2e com o `gh` falso
- [ ] 4.5 Conferir com um rascunho real em um repositório de teste, com autorização

## 5. Etapa 3: workflows

- [ ] 5.1 Leitura dos workflows por botão e por tag, campos e escolha salva, com testes
- [ ] 5.2 Acionar, achar a execução e acompanhar jobs e falhas; testes com o `gh` falso
- [ ] 5.3 Interface do andamento e aviso ao terminar; e2e
- [ ] 5.4 `release.yml` aceita `release/*`, com a versão gravada na branch e "mais recente" só para o maior número; teste das etapas em repositório temporário
- [ ] 5.5 README, `docs/BACKLOG.md` e suítes no CI
