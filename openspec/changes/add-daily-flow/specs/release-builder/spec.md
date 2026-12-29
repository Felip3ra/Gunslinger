## ADDED Requirements

### Requirement: Busca nos commits
A Nova release SHALL ter uma busca nos commits por mensagem, autor e hash, e marcar de uma vez os achados.

#### Scenario: Só os commits de um assunto
- **WHEN** o usuário busca `pix` e marca os achados
- **THEN** só eles entram na seleção, e os que já estavam marcados continuam

### Requirement: Página da release no GitHub
Depois de enviar a tag, o app SHALL oferecer a criação da página da versão com as notas da release, como rascunho ou pré-lançamento se o usuário quiser. Nada SHALL ser publicado sem o clique dele.

#### Scenario: Tag ainda não enviada
- **WHEN** a release só existe no computador
- **THEN** o app não publica a página
