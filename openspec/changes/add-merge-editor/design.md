## Context

O painel já lista os arquivos em conflito, sabe de quem é cada lado (`RepoState.sides`, inclusive no rebase, em que o Git os inverte) e tem as ações "ficar com um lado" e "marcar como resolvido". Falta a tela para decidir por trecho.

O Git guarda no índice as três versões de um arquivo em conflito: a base (1), a sua (2) e a que chega (3). O arquivo na pasta tem o resultado do merge automático com as marcas.

## Goals / Non-Goals

**Goals:**
- Resolver sem sair do app e sem ver marcas do Git.
- Nada no disco muda antes de Concluir, e nada alterado por fora é perdido.
- Preservar codificação, fim de linha e BOM do arquivo.

**Non-Goals:**
- Ser um editor de código completo.
- Decidir sozinho qual lado está certo.

## Decisions

### 1. De onde vêm os trechos
O main lê as três versões do índice e roda `git merge-file -p --diff3` em uma pasta temporária (no WSL, dentro da pasta `.git`, que o Git de lá enxerga). A saída dá, em ordem, os trechos já juntados pelo Git e os conflitos com os três textos. Usa o mesmo algoritmo de comparação do merge (`histogram`), sem uma implementação própria. O `merge-file` só o aceita a partir do Git 2.44; antes disso, em arquivos com muitas linhas repetidas, a divisão pode sair diferente e a janela pode perguntar se o arquivo já foi alterado (decisão 2).

As marcas têm um tamanho maior que qualquer linha parecida do arquivo. Sem isso, um arquivo que já contém `<<<<<<<` (um teste, uma documentação do Git) seria confundido com um conflito.

Se não há base (o arquivo foi criado dos dois lados), ela é tratada como vazia.

### 2. Arquivo já mexido por fora
O arquivo é o que o Git deixou quando, trocando cada conflito por um dos lados, dá o mesmo texto que a leitura das versões, para os dois lados. Assim, o estilo das marcas (`merge`, `diff3`) não importa. Senão, alguém já começou a resolver. A janela pergunta: continuar do que está no arquivo (ele vira o resultado, e os trechos ainda com marcas continuam pendentes) ou recomeçar das duas versões. Escolher recomeçar ainda não grava nada.

### 3. Estado como dados
`merge.ts` guarda, por conflito, a escolha: pendente, um lado, o outro, os dois (e a ordem), ignorado ou editado à mão. O texto do resultado sai dessa lista e das edições. O CodeMirror mostra e edita; as faixas dos conflitos acompanham as edições pelo mapeamento de posições dele.

Um conflito está resolvido quando a pessoa escolheu ou editou algo nele. **Ignorar** significa "o que está no resultado serve". Digitar dentro da faixa também resolve. Desfazer devolve o texto e o estado juntos.

### 4. Aceitar os dois
Junta as linhas de um lado e depois as do outro. Não tenta combinar palavras da mesma linha: o resultado pareceria certo e poderia não ser. A janela avisa quando os dois lados mudaram a mesma linha, porque aí a junção costuma precisar de ajuste.

### 5. CodeMirror, e não Monaco
Monaco é o editor do VS Code, mas pesa vários megabytes, precisa de workers e pede exceções na política de segurança do renderer. O CodeMirror 6 é modular, aceita leitor de tela, faz edição, desfazer e decorações e pode ser carregado só quando o editor abre. Uma `textarea` não permite destacar trechos nem alinhar os lados.

O texto dos arquivos só entra como documento do editor, nunca como HTML.

### 6. Onde aparece
Ocupa o painel Git inteiro, abaixo da barra: os dois lados não cabem só na coluna do grafo. Uma barra entre os lados e o resultado repete as ações para o conflito atual, para o teclado e o painel estreito. Assim respeita divisões e abas. Em painel estreito, os dois lados viram um só com um seletor, e o resultado continua embaixo.

### 7. Gravação
Concluir manda o texto, o caminho e a identificação das versões lidas. Dentro da fila de escrita do repositório, o main confere se o arquivo continua em conflito, se as três versões e o arquivo na pasta são os mesmos, grava e roda `git add`. Se algo mudou, não grava e avisa.

O arquivo volta com a codificação, o BOM e o fim de linha que tinha. Se o texto novo tem um caractere que a codificação original não representa, a janela avisa e oferece gravar em UTF-8. A gravação segue o arquivo existente, sem trocar permissões nem um link simbólico por um arquivo comum.

### 8. O que não abre aqui
Binário, submódulo, link simbólico, arquivo excluído de um lado, mais de 2 MB ou mais de 20 mil linhas, fins de linha misturados ou diferentes entre os lados, codificações diferentes entre os lados e arquivos que o Git converte ao gravar (`filter`, `working-tree-encoding`). Nos últimos, não daria para devolver o arquivo sem mudar o resto dele. Nesses casos ficam os botões atuais, com o motivo.

### 9. Refazer (etapa 2)
`git checkout --merge -- <arquivo>` recria o conflito de um arquivo já concluído enquanto a operação está aberta. Apaga a solução, então pergunta antes.

O Git guarda as versões para refazer até depois do commit. Em um rebase de vários passos, o conflito de um passo anterior seria refeito com o conteúdo errado. Por isso o painel só oferece refazer quando os dois lados guardados são os da operação atual (`HEAD` e o commit que está sendo aplicado). Um conflito de stash não tem operação aberta e não pode ser refeito pelo painel.

### 10. Rascunho (etapa 2)
Um arquivo por conflito em `merge-drafts/`, na pasta de dados do app, gravado de forma atômica 300 ms depois da última mudança. Guarda o texto, as escolhas e a identificação da leitura; o histórico de desfazer não é guardado. Se a identificação não é a mesma na volta, o rascunho não é aplicado: a janela avisa e permite copiá-lo. É apagado ao concluir, ao ler de novo e depois de 30 dias. Se o disco recusar a gravação, fechar o painel ou o app avisa.

### 11. Cores (etapa 2)
Pacotes de linguagem do CodeMirror, cada um carregado só quando um arquivo dela é aberto. C# usa o modo antigo (`legacy-modes`), que é o que existe. Sem as cores, o editor funciona igual.

## Risks / Trade-offs

- **Dependência nova** → versões fixas, só os pacotes usados e carregamento sob demanda; o tempo de abertura do app é conferido pelo teste que já existe.
- **Resultado sem marcas, mas errado** → o app não afirma que o código funciona; Concluir só diz que não há conflito pendente.
- **Codificação adivinhada** (UTF-8 ou Windows-1252) → a mesma regra do diff, e bytes que não mudaram voltam iguais.
- **Atributos do Git** (`merge=`, `eol`, filtros) → drivers de merge próprios não são refeitos; se o arquivo tem um, vale o que está na pasta.

## Migration Plan

Só acrescenta. **Editar**, **Ficar com** e **✓ Resolvido** continuam.

## Open Questions

Nenhuma que impeça a etapa 1.
