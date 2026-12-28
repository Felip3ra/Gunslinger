import { ArrowDown, ArrowUp } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { moveNote, noteText, nudgeNote } from '@shared/release/notes';
import { noteSections, type NoteItem, type NoteSection } from '@shared/release/types';
import { changeDraft } from '../../release';
import type { PageProps } from './CommitsPage';

const DRAG_TYPE = 'application/x-gunslinger-release-note';
const TITLES: Record<NoteSection, string> = { features: 'Novidades', fixes: 'Correções', other: 'A classificar' };

export function NotesPage({ draft, assembly: { notes, text, selection } }: PageProps): JSX.Element {
  const [editing, setEditing] = useState<string | null>(null);
  const [over, setOver] = useState<string | null>(null);
  const root = useRef<HTMLDivElement>(null);
  const refocus = useRef<string | null>(null);
  useEffect(() => {
    if (refocus.current) root.current?.querySelector<HTMLElement>(`[data-note="${refocus.current}"]`)?.focus();
    refocus.current = null;
  }, [notes, editing]);
  const subject = (hash: string): string => selection.included.find((c) => c.hash === hash)?.subject ?? '';
  const set = (next: NoteItem[], focus?: string): void => {
    refocus.current = focus ?? null;
    changeDraft({ ...draft, notes: next });
  };
  const patch = (hash: string, part: Partial<NoteItem>, focus?: string): void => set(notes.map((n) => (n.hash === hash ? { ...n, ...part } : n)), focus);
  const stopEditing = (hash: string): void => {
    refocus.current = hash;
    setEditing(null);
  };
  const drop = (e: React.DragEvent, section: NoteSection, before: string | null): void => {
    const hash = e.dataTransfer.getData(DRAG_TYPE);
    if (!hash) return;
    e.preventDefault();
    e.stopPropagation();
    setOver(null);
    set(moveNote(notes, hash, section, before), hash);
  };
  const allow = (e: React.DragEvent, target: string): void => {
    if (!e.dataTransfer.types.includes(DRAG_TYPE)) return;
    e.preventDefault();
    e.stopPropagation();
    if (over !== target) setOver(target);
  };
  const onKeyDown = (e: React.KeyboardEvent, n: NoteItem): void => {
    if (e.target !== e.currentTarget) return;
    if (e.altKey && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) set(nudgeNote(notes, n.hash, e.key === 'ArrowUp'), n.hash);
    else if (e.key === 'Enter' || e.key === 'F2') setEditing(n.hash);
    else if (e.key === 'Delete') patch(n.hash, { hidden: !n.hidden }, n.hash);
    else return;
    e.preventDefault();
  };
  return (
    <>
      <p>
        Arraste para mudar a ordem ou a seção. Isso só muda as notas, nunca os commits.
        <small> Teclado: Alt+↑ e Alt+↓ movem, Enter reescreve, Delete tira das notas.</small>
      </p>
      <label className="field">
        <span>Introdução (opcional)</span>
        <textarea rows={2} value={draft.intro} data-testid="release-intro" onChange={(e) => changeDraft({ ...draft, intro: e.target.value })} />
      </label>
      <div className="release-columns" ref={root}>
        <div className="release-notes">
          {noteSections.map((section) => (
            <section key={section} aria-label={TITLES[section]} data-testid={`release-section-${section}`} className={over === section ? 'over' : ''} onDragOver={(e) => allow(e, section)} onDrop={(e) => drop(e, section, null)}>
              <h3>{TITLES[section]}</h3>
              <ul>
                {notes
                  .filter((n) => n.section === section)
                  .map((n) => (
                    <li
                      key={n.hash}
                      data-note={n.hash}
                      data-testid="release-note"
                      tabIndex={0}
                      className={`${n.hidden ? 'hidden-note' : ''} ${over === n.hash ? 'over' : ''}`}
                      draggable={editing === null}
                      onDragStart={(e) => {
                        e.dataTransfer.effectAllowed = 'move';
                        e.dataTransfer.setData(DRAG_TYPE, n.hash);
                      }}
                      onDragEnd={() => setOver(null)}
                      onDragOver={(e) => allow(e, n.hash)}
                      onDrop={(e) => drop(e, section, n.hash)}
                      onKeyDown={(e) => onKeyDown(e, n)}
                    >
                      {editing === n.hash ? (
                        <input
                          autoFocus
                          aria-label="Texto nas notas"
                          defaultValue={n.text ?? noteText(subject(n.hash))}
                          onChange={(e) => patch(n.hash, { text: e.target.value.trim() && e.target.value !== noteText(subject(n.hash)) ? e.target.value : null })}
                          onKeyDown={(e) => e.key === 'Enter' && stopEditing(n.hash)}
                          onBlur={() => setEditing(null)}
                        />
                      ) : (
                        <span title={subject(n.hash)}>{n.text ?? noteText(subject(n.hash))}</span>
                      )}
                      <div className="git-card-actions">
                        <button className="icon" aria-label="Mover para cima" title="Mover para cima" onClick={() => set(nudgeNote(notes, n.hash, true), n.hash)}>
                          <ArrowUp />
                        </button>
                        <button className="icon" aria-label="Mover para baixo" title="Mover para baixo" onClick={() => set(nudgeNote(notes, n.hash, false), n.hash)}>
                          <ArrowDown />
                        </button>
                        <button className="small" onClick={() => setEditing(n.hash)}>
                          Reescrever
                        </button>
                        <button className="small" title="O commit continua na release" onClick={() => patch(n.hash, { hidden: !n.hidden }, n.hash)}>
                          {n.hidden ? 'Pôr nas notas' : 'Tirar das notas'}
                        </button>
                      </div>
                    </li>
                  ))}
              </ul>
            </section>
          ))}
        </div>
        <section aria-label="Prévia">
          <h3>Prévia</h3>
          <pre className="dialog-detail release-preview" data-testid="release-preview">
            {text || '(sem notas)'}
          </pre>
        </section>
      </div>
    </>
  );
}
