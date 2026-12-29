import { Check, Play, SquareTerminal, X } from 'lucide-react';
import { useState, type KeyboardEvent } from 'react';
import { copyText, runTyped, typeInTerminal } from '../../git';
import type { GitPanel } from '../../store/git-slice';

const time = new Intl.DateTimeFormat('pt-BR', { timeStyle: 'medium' });

/** Campo para digitar um comando do Git e tudo o que o painel executou, do mais novo ao mais antigo. */
export function CommandLog({ tabKey, panel }: { tabKey: string; panel: GitPanel }): JSX.Element {
  const [text, setText] = useState('');
  const [problem, setProblem] = useState<{ message: string; terminal: boolean } | null>(null);
  /** Posição no que já foi digitado; -1: o texto novo. */
  const [at, setAt] = useState(-1);
  const typed = [...new Set(panel.log.flatMap((e) => (e.typed ? [e.typed] : [])))];
  const change = (next: string, position = -1): void => {
    setText(next);
    setAt(position);
    setProblem(null);
  };
  const submit = async (): Promise<void> => {
    if (panel.running) return;
    const r = await runTyped(tabKey, text.trim());
    if (r === 'done') change('');
    else if (r) setProblem(r);
  };
  const onKey = (e: KeyboardEvent): void => {
    if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return;
    const next = at + (e.key === 'ArrowUp' ? 1 : -1);
    if (next < -1 || next >= typed.length) return;
    e.preventDefault();
    change(typed[next] ?? '', next);
  };
  return (
    <section className="git-log" aria-label="Comandos do Git" data-testid="git-log">
      <form
        className="git-typed"
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <code>git</code>
        <input
          autoFocus
          value={text}
          spellCheck={false}
          autoComplete="off"
          placeholder="reset --mixed HEAD~1"
          aria-label="Comando do Git"
          title="Enter executa; seta para cima traz os anteriores"
          data-testid="git-typed"
          onChange={(e) => change(e.target.value)}
          onKeyDown={onKey}
        />
        <button type="submit" className="primary small" disabled={!text.trim() || !!panel.running}>
          <Play /> Executar
        </button>
      </form>
      {problem && (
        <p className="git-typed-problem" role="alert">
          {problem.message}
          {problem.terminal && (
            <button className="small" onClick={() => void typeInTerminal(tabKey, text.trim())}>
              <SquareTerminal /> Levar para o terminal
            </button>
          )}
        </p>
      )}
      {panel.log.length === 0 && <p className="git-empty">O resultado aparece aqui, junto com os comandos dos botões do painel. Você é avisado antes se algo puder se perder.</p>}
      {panel.log.map((e, i) => (
        <details key={e.id} open={i === 0 && !!e.typed}>
          <summary>
            {e.ok ? <Check className="inline-icon git-ok" role="img" aria-label="Deu certo" /> : <X className="inline-icon field-error" role="img" aria-label="Falhou" />} <time>{time.format(e.at)}</time> <code>{e.command}</code>
            <button
              className="small"
              onClick={(ev) => {
                ev.preventDefault();
                copyText(e.command);
              }}
            >
              Copiar
            </button>
          </summary>
          <pre>{e.output || (e.ok ? 'Concluído, sem mensagens.' : 'Sem mensagens.')}</pre>
        </details>
      ))}
    </section>
  );
}
