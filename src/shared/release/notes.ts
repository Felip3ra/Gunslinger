import type { NoteItem, NoteSection, ReleaseCommit } from './types';

const PREFIX = /^(feat|feature|fix|chore|docs|refactor|test|tests|perf|build|ci|style|revert)(?:\([^)]*\))?!?:\s*/i;

export const SECTION_TITLES: Record<NoteSection, string> = { features: 'Novidades', fixes: 'Correções', other: 'Outras mudanças' };

export function sectionOf(subject: string): NoteSection {
  const type = PREFIX.exec(subject)?.[1]?.toLowerCase();
  return type?.startsWith('feat') ? 'features' : type === 'fix' ? 'fixes' : 'other';
}

/** A mensagem sem o prefixo, com inicial maiúscula. */
export function noteText(subject: string): string {
  const text = subject.replace(PREFIX, '').trim() || subject;
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/** Mantém o que já foi arrumado, tira o que saiu da release e põe os novos no fim da seção deles. */
export function syncNotes(notes: readonly NoteItem[], included: readonly ReleaseCommit[]): NoteItem[] {
  const here = new Set(included.map((c) => c.hash));
  const known = new Set(notes.map((n) => n.hash));
  return [...notes.filter((n) => here.has(n.hash)), ...included.filter((c) => !known.has(c.hash)).map((c): NoteItem => ({ hash: c.hash, section: sectionOf(c.subject), text: null, hidden: false }))];
}

/** Leva o item para a seção, antes de `before` (null: no fim). */
export function moveNote(notes: readonly NoteItem[], hash: string, section: NoteSection, before: string | null): NoteItem[] {
  const item = notes.find((n) => n.hash === hash);
  if (!item || before === hash) return [...notes];
  const rest = notes.filter((n) => n.hash !== hash);
  const at = before === null ? rest.length : rest.findIndex((n) => n.hash === before);
  return [...rest.slice(0, at), { ...item, section }, ...rest.slice(at)];
}

/** Sobe ou desce um item; na ponta de uma seção, ele passa para a vizinha. */
export function nudgeNote(notes: readonly NoteItem[], hash: string, up: boolean): NoteItem[] {
  const order: NoteSection[] = ['features', 'fixes', 'other'];
  const item = notes.find((n) => n.hash === hash);
  if (!item) return [...notes];
  const same = notes.filter((n) => n.section === item.section);
  const at = same.indexOf(item);
  if (up ? at > 0 : at < same.length - 1) return moveNote(notes, hash, item.section, up ? same[at - 1]!.hash : (same[at + 2]?.hash ?? null));
  const next = order[order.indexOf(item.section) + (up ? -1 : 1)];
  if (!next) return [...notes];
  return moveNote(notes, hash, next, up ? null : (notes.find((n) => n.section === next)?.hash ?? null));
}

/** Texto final, em Markdown. */
export function renderNotes(intro: string, notes: readonly NoteItem[], commits: readonly ReleaseCommit[]): string {
  const subjects = new Map(commits.map((c) => [c.hash, c.subject]));
  const line = (n: NoteItem): string => (n.text ?? noteText(subjects.get(n.hash) ?? '')).replace(/\s*\r?\n\s*/g, ' ').trim();
  const blocks = (['features', 'fixes', 'other'] as const).flatMap((section) => {
    const lines = notes.filter((n) => n.section === section && !n.hidden).map(line).filter(Boolean);
    return lines.length > 0 ? [`### ${SECTION_TITLES[section]}\n\n${lines.map((l) => `- ${l}`).join('\n')}`] : [];
  });
  return [intro.trim(), ...blocks].filter(Boolean).join('\n\n');
}
