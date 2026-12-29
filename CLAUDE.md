# Gunslinger

Terminal desktop para Windows, com versões para Linux e macOS (Electron + TypeScript + React + xterm.js + node-pty), com foco em .NET e Node.js. Planejamento em `openspec/`: especificações dos recursos prontos em `openspec/specs`, changes abertas em `openspec/changes` e concluídas em `openspec/changes/archive`.

## Comandos

- `npm run dev`: app em modo dev (HMR no renderer). Requer Node 22.12+
- `npm run build`: build de main, preload e renderer em `out/`
- `npm test`: testes unitários (Vitest, `src/**/*.test.ts`)
- `npm run test:e2e`: build + Playwright (`tests/e2e`), um worker. `GS_WINDOW=1024x768` repete o tamanho de tela do CI; as janelas ficam fora da tela, sem tomar o foco, e `GS_SHOW=1` as mostra
- `npm run lint` / `npm run typecheck`
- `npm run dist`: instalador NSIS em `dist/`
- `npm run dist:linux` / `npm run dist:mac`: AppImage e .deb / .dmg. Só funcionam no próprio sistema (módulos nativos); no Windows, gere o Linux num contêiner (`mcr.microsoft.com/playwright:v1.48.2-jammy`) e o macOS pelo workflow de release.
- Linux e macOS: `xvfb-run -a npx playwright test smoke posix packaged` (os demais e2e usam CMD e PowerShell).

O VS Code define `ELECTRON_RUN_AS_NODE=1` no terminal integrado. Para rodar o app ou os testes e2e fora do helper `tests/e2e/helpers.ts`, remova essa variável.

## Estrutura (camadas)

Regra de dependência: de fora para dentro. `shared` não depende de nada; serviços não importam `electron` (lint).

- `src/shared`: **domínio**. Schemas zod (`model/*.ts`, reexportados por `model.ts`), contrato de IPC e regras puras (variáveis, comandos de EF/Node, `cd` por shell, importação, busca). Sem Electron nem Node.
- `src/main`: processo principal. Único dono de PTY, sistema de arquivos, ambiente e configuração.
  - `services/` e módulos de recurso (`pty/`, `env/`, `shells/`, `config/`, `projects/`, `status/`, `transfer/`, `tools/`, `editor/`, `elevation/`, `tests/`, `history/`, `plugins/`, `update/`, `session/`, `ssh/`, `tunnels/`, `sftp/`, `git/`, `pulls/`, `release/`, `completion/`, `log/`, `files/`): **aplicação**. Dependem de `ports.ts`, nunca do Electron.
  - `ports.ts`: interfaces de diálogo, notificação, área de transferência, desktop e janela. `adapters/`: implementações Electron.
  - `platform/`: `PlatformAdapter` (`win32.ts`; `posix.ts` para Linux e macOS: shells em `shells/detect-posix.ts`, ambiente do shell de login, portas pelo `lsof`/`ss`). Só aqui é permitido testar `process.platform` (lint). `job-tracker.ts` + `win32-job-helper.ts`: grupo de processos por aba (Job Object via auxiliar em PowerShell).
  - `ipc/handlers/*.ts`: **entrada**, um arquivo por recurso; validam (zod, em `ipc/registry.ts`) e delegam a serviços, sem regra de negócio.
  - `composition.ts`: raiz de composição (instancia serviços e registra handlers). `index.ts`: ciclo de vida do app. `quit-flow.ts`: saída.
- `src/preload`: expõe `window.gunslinger` via `contextBridge`, com lista branca de canais. Roda em sandbox.
- `src/renderer`: React.
  - `store.ts` compõe fatias (`store/*-slice.ts`); um recurso novo ganha a sua fatia.
  - `terminal/`: `TerminalRegistry` (instâncias do xterm fora do React), `shell-integration.ts` (rastreador puro das marcas OSC), `keyboard.ts`, `file-links.ts`, `autocomplete.ts`. A transmissão entre painéis (`broadcast.ts`) é repassada pelo registro; envios que devem ficar num painel só usam `terminals.localOnly`.
  - `git.ts` + `components/git/`: painel Git. O renderer só pede operações nomeadas (`GitAction`); os argumentos são montados em `src/shared/git/actions.ts`, a mesma função usada na prévia e na execução. `git-history.ts`: stash, conflitos e o que muda o histórico; confirmações com antes e depois usam `gitChoice`. O comando digitado (`components/git/CommandLog.tsx`) passa por `src/shared/git/typed.ts`, que o separa em argumentos (sem shell) e diz o que ele pode apagar. Leituras de investigação (pesquisa, blame, reflog) ficam em `git-inquiry.ts` no main; iniciar e clonar, que não têm painel, em `git-setup.ts`.
  - `git-merge.ts` + `merge/` + `components/git/MergeEditor.tsx`: editor de conflitos (CodeMirror, carregado sob demanda; fora daqui, só `components/file/` o importa). Abre numa aba própria (`MergePane.tsx`, aba `merge`), que usa os dados do painel Git de onde veio e fecha com ele. Os trechos saem de `src/shared/git/merge.ts`; as escolhas e o desfazer ficam em `merge/merge-state.ts`, sem tela. No main, `git/git-merge.ts` lê as três versões e só grava se nada mudou desde a leitura; `merge-drafts.ts` guarda o que não foi concluído (`merge-drafts/`, um arquivo por conflito, apagado ao concluir ou depois de 30 dias). `merge-memory.ts` guarda como cada conflito foi resolvido (`merge-memory/`, 90 dias), e `merge-forecast.ts` prevê os conflitos com `merge-tree`. As sugestões (`src/shared/git/assist.ts`) nunca são aplicadas sem um clique. Uma linguagem nova com cores entra em `merge/languages.ts`.
  - `files.ts` + `components/file/`: arquivo aberto numa aba (`file`). O texto fica no estado do editor, fora do React. No main, `files/file-service.ts` só grava em arquivos abertos por ele, pelo id, e recusa se outro programa mudou o arquivo. `openFileLink` respeita `editor.openIn`; `openExternally` vai sempre ao editor configurado. Arquivos de um servidor (SFTP) não passam por aqui.
  - `home.ts` + `components/HomePane.tsx`: tela inicial (aba `home`). A lista é do main (`session/recent-repos.ts`), registrada quando um terminal ou o painel Git entra num repositório.
  - `pulls.ts` + `components/git/Pulls.tsx`: pull requests. No main, `pulls/pull-service.ts` escolhe entre `github.ts` (`gh`) e `azure.ts` (`az`), com o repositório sempre por extenso e o login da própria ferramenta; nunca aprova, junta nem fecha. A release usa o mesmo serviço, também para a página no GitHub (`components/release/Publish.tsx`). Execuções dos testes: `components/git/Runs.tsx` e `src/shared/pulls/runs.ts`, só no GitHub.
  - `release.ts` + `components/release/`: janela Nova release. As etapas saem de `src/shared/release/steps.ts` e são as mesmas na conferência e na execução; o main confere tudo de novo e guarda o andamento em `releases.json`.
  - `run-plan.ts` (decisões puras) + `run-command.ts` (orquestra diálogos e envio).
  - `styles.css`: aparência no estilo do shadcn, aplicada aos elementos (`button`, `input`, `select`…). As cores derivam das dez variáveis de `appearance.ui`; texto sobre o destaque usa `--accent-text`. Ao mudar `defaultUiColors`, passe as antigas para `PREVIOUS_UI_COLORS` e aumente `UI_DEFAULTS`, senão quem já usa o app não recebe as novas.
  - `components/ui/`: componentes do shadcn (Radix + Tailwind). Classes do Tailwind só funcionam aqui (ver `tailwind.css`). Janela nova usa `ui/modal.tsx`; menu, `ContextMenu` com `DropdownMenuItem`. Foco, Esc e empilhamento já vêm deles: não crie tratador de Esc na janela.
  - Ícones: `lucide-react`, sem `size` (o padrão vem do `LucideProvider`), nunca símbolos de texto ou emoji. Botão só com ícone: classe `icon`, com `aria-label` e `title`.
  - `components/`: uma tela por arquivo (`settings/*` para as seções das configurações).
- `resources/shell-integration`: scripts injetados nos shells.

### Adicionar um recurso

1. Regras puras e schemas em `src/shared` (com teste).
2. Serviço em `src/main/<recurso>/` dependendo de portas (com teste).
3. Canais em `ipc-contract.ts` + `ipc-channels.ts` + `ipc-schemas.ts`; handlers em `ipc/handlers/<recurso>.ts`; uma linha em `composition.ts`.
4. No renderer: fatia do store, componentes e ações (`actions.ts` entra na paleta e nos atalhos).

## Regras

- Toda operação privilegiada passa por um canal declarado em `src/shared/ipc-contract.ts` e validado no main. O renderer nunca envia executáveis ou ambiente para rodar.
- Nenhum comando salvo é enviado a um terminal sem ação explícita do usuário.
- Ferramentas externas (`git`, `node`, `dotnet`) rodam com o ambiente do `EnvironmentService`, nunca com `process.env` direto, e sempre com timeout.
- Segredos (SSH e variáveis secretas de ambiente) só em `SecretStore`, cifrados pelo cofre do sistema; nunca em `settings.json`, no log ou de volta ao renderer.
- Arquivos vindos de um servidor só abrem no editor configurado, nunca pelo programa padrão do sistema (executaria um `.bat`).
- Gravação de configuração é atômica (tmp + rename + `.bak`). Arquivo inválido nunca é sobrescrito.
- Idioma: identificadores e código em inglês; textos da UI, mensagens ao usuário e comentários em português.
- Lógica pura vai para `src/shared` ou módulos do main com dependências injetadas, com teste Vitest ao lado (`*.test.ts`).
