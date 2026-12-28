import { useEffect, useMemo, useRef, useState } from 'react';
import type { GitAction } from '@shared/git/actions';
import { joinCards, messageOf, moveCard, newCards, rewriteResult, type RewriteCard } from '@shared/git/rewrite';
import { insertCommand, runGit, shortHash } from '../../git';
import { PUSHED } from '../../git-history';
import { useStore } from '../../store';
import type { GitRewrite } from '../../store/git-slice';
import { useArmedAfterKeyup, useBlockUnarmedKeys } from '../use-armed';

const DRAG_TYPE = 'application/x-gunslinger-git-card';
type Drop = { card: number; where: 'above' | 'join' | 'below' };

/** Perto das bordas, o cartão entra entre dois; no meio, junta. */
function dropOf(e: React.DragEvent, card: number): Drop {
  const box = e.currentTarget.getBoundingClientRect();
  const y = (e.clientY - box.top) / box.height;
  return { card, where: y < 0.25 ? 'above' : y > 0.75 ? 'below' : 'join' };
}

function Body({ rewrite: { key, range } }: { rewrite: GitRewrite }): JSX.Element {
  const { commits, branch, head, base } = range;
  // Do mais antigo ao mais novo; na tela, como no grafo, o mais novo fica em cima.
  const [cards, setCards] = useState(() => newCards(commits));
  const [editing, setEditing] = useState<string | null>(null);
  const [drop, setDrop] = useState<Drop | null>(null);
  const dragged = useRef<number | null>(null);
  /** Cartão que recebe o foco depois da mudança. */
  const refocus = useRef<string | null>(null);
  const root = useRef<HTMLDivElement>(null);
  const armed = useArmedAfterKeyup(true);
  useBlockUnarmedKeys(true, armed);
  const close = (): void => useStore.setState({ gitRewrite: null });

  useEffect(() => {
    root.current?.querySelector<HTMLElement>('.git-card')?.focus();
  }, []);
  useEffect(() => {
    if (refocus.current) root.current?.querySelector<HTMLElement>(`[data-card="${refocus.current}"]`)?.focus();
    refocus.current = null;
  }, [cards, editing]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      e.stopPropagation();
      if (!editing) return useStore.setState({ gitRewrite: null });
      refocus.current = editing;
      setEditing(null);
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [editing]);

  const { result, changed, pushed } = useMemo(() => rewriteResult(cards, commits), [cards, commits]);
  const change = (next: RewriteCard[], focus?: string): void => {
    refocus.current = focus ?? null;
    setCards(next);
  };
  const patch = (i: number, part: Partial<RewriteCard>): RewriteCard[] => cards.map((c, at) => (at === i ? { ...c, ...part } : c));
  const move = (from: number, to: number): void => {
    if (to >= 0 && to <= cards.length) change(moveCard(cards, from, to), cards[from]!.commits[0]);
  };
  const join = (from: number, onto: number): void => {
    if (!cards[from] || !cards[onto] || from === onto) return;
    const next = joinCards(cards, from, onto, commits);
    change(next, next.find((c) => c.commits.includes(cards[onto]!.commits[0]!))?.commits[0]);
  };
  const rename = (i: number, text: string): void => {
    const card = cards[i]!;
    const original = commits.find((c) => c.hash === card.commits[0])!.message;
    setCards(patch(i, { message: card.commits.length === 1 && text === original ? null : text }));
  };
  const toggle = (i: number): void => change(patch(i, { dropped: !cards[i]!.dropped }), cards[i]!.commits[0]);
  const split = (i: number): void => change(cards.flatMap((c, at) => (at === i ? newCards(commits.filter((k) => c.commits.includes(k.hash))) : [c])), cards[i]!.commits[0]);

  const onKeyDown = (e: React.KeyboardEvent, i: number): void => {
    if (e.target !== e.currentTarget) return;
    if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
      const up = e.key === 'ArrowUp';
      if (e.altKey) move(i, up ? i + 2 : i - 1);
      else root.current?.querySelector<HTMLElement>(`[data-card="${cards[up ? i + 1 : i - 1]?.commits[0]}"]`)?.focus();
    } else if (e.key === 'j' || e.key === 'J') join(i, i - 1);
    else if (e.key === 'Enter' || e.key === 'F2') setEditing(cards[i]!.commits[0]!);
    else if (e.key === 'Delete') toggle(i);
    else return;
    e.preventDefault();
  };
  const onDrop = (e: React.DragEvent, i: number): void => {
    e.preventDefault();
    setDrop(null);
    const from = dragged.current;
    dragged.current = null;
    if (from === null || from === i) return;
    const { where } = dropOf(e, i);
    if (where === 'join') join(from, i);
    else move(from, where === 'above' ? i + 1 : i);
  };

  const empty = cards.some((c) => !c.dropped && c.message !== null && !c.message.trim());
  const problem = result.length === 0 ? 'Ao menos um commit precisa ficar. Para tirar todos, leve a branch até o commit anterior.' : empty ? 'Há um commit sem mensagem.' : null;
  const action: GitAction = {
    type: 'rewrite',
    branch,
    head,
    base,
    groups: cards.filter((c) => !c.dropped).map(({ commits: list, message }) => ({ commits: list, message })),
    drop: cards.filter((c) => c.dropped).flatMap((c) => c.commits),
  };
  return (
    <div className="modal-backdrop">
      <div ref={root} className="modal git-rewrite" role="dialog" aria-modal="true" aria-labelledby="git-rewrite-title" data-testid="git-rewrite">
        <h2 id="git-rewrite-title">Reorganizar commits de {branch}</h2>
        <p>
          Arraste um cartão para entre outros dois para mudar a ordem, ou sobre outro para juntar os dois. Nada muda até você confirmar.
          <small> Teclado: Alt+↑ e Alt+↓ movem, J junta ao de baixo, Enter muda a mensagem, Delete remove.</small>
        </p>
        <div className="git-rewrite-columns">
          <ol className="git-cards" aria-label="Commits, do mais novo ao mais antigo">
            {cards
              .map((card, i) => {
                const id = card.commits[0]!;
                const message = messageOf(card, commits);
                const mark = drop?.card === i ? `drop-${drop.where}` : '';
                return (
                  <li
                    key={id}
                    data-card={id}
                    data-testid="git-card"
                    tabIndex={0}
                    className={`git-card ${card.dropped ? 'dropped' : ''} ${mark}`}
                    draggable={editing === null}
                    onDragStart={(e) => {
                      dragged.current = i;
                      e.dataTransfer.effectAllowed = 'move';
                      e.dataTransfer.setData(DRAG_TYPE, id);
                    }}
                    onDragOver={(e) => {
                      if (dragged.current === null) return;
                      e.preventDefault();
                      const next = dropOf(e, i);
                      if (drop?.card !== next.card || drop.where !== next.where) setDrop(next);
                    }}
                    onDragLeave={(e) => !e.currentTarget.contains(e.relatedTarget as Node) && setDrop(null)}
                    onDragEnd={() => {
                      dragged.current = null;
                      setDrop(null);
                    }}
                    onDrop={(e) => onDrop(e, i)}
                    onKeyDown={(e) => onKeyDown(e, i)}
                  >
                    <strong>{message.split('\n')[0] || '(sem mensagem)'}</strong>
                    <small>
                      {card.commits.map(shortHash).join(' + ')}
                      {commits.some((c) => c.pushed && card.commits.includes(c.hash)) && ' · já enviado'}
                      {card.dropped && ' · será removido'}
                    </small>
                    {editing === id ? (
                      <textarea autoFocus rows={4} aria-label="Mensagem do commit" value={message} onChange={(e) => rename(i, e.target.value)} onBlur={() => setEditing(null)} />
                    ) : (
                      <div className="git-card-actions">
                        <button className="small" title="Mover para cima" aria-label="Mover para cima" disabled={i === cards.length - 1} onClick={() => move(i, i + 2)}>
                          ↑
                        </button>
                        <button className="small" title="Mover para baixo" aria-label="Mover para baixo" disabled={i === 0} onClick={() => move(i, i - 1)}>
                          ↓
                        </button>
                        <button className="small" disabled={i === 0 || card.dropped} onClick={() => join(i, i - 1)}>
                          Juntar ao de baixo
                        </button>
                        {card.commits.length > 1 && (
                          <button className="small" onClick={() => split(i)}>
                            Separar
                          </button>
                        )}
                        <button className="small" disabled={card.dropped} onClick={() => setEditing(id)}>
                          Mensagem
                        </button>
                        <button className="small" onClick={() => toggle(i)}>
                          {card.dropped ? 'Manter' : 'Remover'}
                        </button>
                      </div>
                    )}
                  </li>
                );
              })
              .reverse()}
          </ol>
          <section className="git-result" aria-label="Resultado" data-testid="git-rewrite-result">
            <h3>Como fica</h3>
            <ol>
              {result
                .map((r, i) => (
                  <li key={i} className={r.fresh ? 'fresh' : ''} title={r.fresh ? 'Refeito, com hash novo' : 'Não muda'}>
                    {r.subject || '(sem mensagem)'}
                    {r.count > 1 && <small> ({r.count} commits)</small>}
                  </li>
                ))
                .reverse()}
              <li className="base">{base ? shortHash(base) : 'início do histórico'}</li>
            </ol>
          </section>
        </div>
        {problem && (
          <p className="field-error" role="alert">
            {problem}
          </p>
        )}
        {changed && pushed && <p className="git-warning">⚠ {PUSHED}</p>}
        {changed && !problem && <small>Mudar a ordem ou remover pode gerar conflitos, que você resolve no painel. Depois, dá para voltar com Desfazer.</small>}
        <div className="modal-actions">
          <button onClick={close}>Cancelar</button>
          <button
            title={`git rebase -i ${base ? shortHash(base) : '--root'}: o Git abre a lista no seu editor, sem o que você montou aqui`}
            onClick={() => {
              close();
              void insertCommand(key, action);
            }}
          >
            Fazer pela linha de comando
          </button>
          <button
            className="danger"
            disabled={!changed || !!problem}
            onClick={() => {
              close();
              void runGit(key, action);
            }}
          >
            Reorganizar
          </button>
        </div>
      </div>
    </div>
  );
}

/** Rebase interativo: cada commit é um cartão. */
export function RewriteDialog(): JSX.Element | null {
  const rewrite = useStore((s) => s.gitRewrite);
  return rewrite && <Body rewrite={rewrite} />;
}
