## Decisions
### 1. Comando digitado
O texto vira argumentos em `typed.ts` e o Git roda sem shell, então `;`, `&&`, `|` e `$()` não executam nada. O que pode apagar trabalho mostra o risco e pede confirmação. O que precisa de uma pessoa no terminal (editor, `add -p`) é levado para lá, escrito e sem Enter.

### 2. Testes e release pelo `gh`
Mesma regra dos pull requests: repositório por extenso e login da própria ferramenta. No Azure DevOps, o painel diz que ainda não há suporte. A página da release só é criada depois que a tag foi enviada, com as notas já conferidas.

### 3. Editor simples
CodeMirror, já usado nos conflitos e carregado só quando um arquivo abre. Sem sugestões nem depuração: para isso, **Abrir no seu editor** leva à mesma linha. Quem prefere o editor de fora sempre muda uma configuração.

### 4. O renderer não escolhe onde gravar
`files:save` recebe o id de um arquivo já aberto, e não um caminho. O main guarda o resumo do conteúdo lido e recusa a gravação se outro programa mudou o arquivo, até a pessoa confirmar.

### 5. O arquivo continua como era
BOM, codificação e fim de linha são mantidos, e a gravação é no próprio arquivo, para não perder permissões nem atalhos. Um caractere que o Windows-1252 não tem gera uma pergunta, nunca um `?` no lugar. Binários, UTF-16 e arquivos acima de 5 MB ficam para o editor de fora.

### 6. Arquivos de um servidor
Continuam só no editor configurado, que o SFTP acompanha para enviar as mudanças.

### 7. Repositórios recentes
O main registra a raiz quando um terminal ou o painel Git entra num repositório. A tela mostra a lista na hora e consulta três repositórios por vez. Quem reabre a última sessão continua com ela; a tela aparece quando não há sessão e, a qualquer momento, pelo botão da casa.

## Risks
- Publicar e rodar testes de novo dependem do GitHub: os testes automáticos usam um `gh` de mentira.
