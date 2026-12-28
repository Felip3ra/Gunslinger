import type { GitAction, GitSource } from './actions';
import type { GitRef } from './types';

export interface JoinOption {
  id: 'merge' | 'rebase' | 'rebaseTarget';
  label: string;
  /** Branch que muda. */
  changes: string;
  /** A operação em si; a troca de branch, quando preciso, vem antes. */
  action: Extract<GitAction, { type: 'merge' | 'rebase' }>;
}

const sourceOf = (ref: GitRef): GitSource => ({ kind: ref.kind === 'remote' ? 'remote' : 'branch', name: ref.name });

/** O que dá para fazer ao soltar `dragged` sobre `target`. Só uma branch local pode mudar. */
export function joinOptions(dragged: GitRef, target: GitRef): JoinOption[] {
  if (dragged.kind === 'tag' || target.kind === 'tag' || (dragged.kind === target.kind && dragged.name === target.name)) return [];
  const rebase = (id: JoinOption['id'], moving: GitRef, onto: GitRef): JoinOption => ({
    id,
    label: `Rebase: refazer ${moving.name} por cima de ${onto.name}`,
    changes: moving.name,
    action: { type: 'rebase', branch: moving.name, branchHash: moving.hash, onto: sourceOf(onto), hash: onto.hash },
  });
  const options: JoinOption[] = [];
  if (target.kind === 'branch')
    options.push({ id: 'merge', label: `Merge: juntar ${dragged.name} em ${target.name}`, changes: target.name, action: { type: 'merge', into: target.name, intoHash: target.hash, source: sourceOf(dragged), hash: dragged.hash } });
  if (dragged.kind === 'branch') options.push(rebase('rebase', dragged, target));
  if (target.kind === 'branch') options.push(rebase('rebaseTarget', target, dragged));
  return options;
}

export interface PictureDot {
  x: number;
  /** 0: linha de cima; 1: a de baixo. */
  lane: 0 | 1;
  /** Criado pela operação. */
  fresh?: boolean;
  /** Deixa de fazer parte da branch. */
  faded?: boolean;
  labels: string[];
}
export interface Picture {
  dots: PictureDot[];
  /** Índices em `dots`. */
  lines: [number, number][];
}

/** Bolinhas desenhadas por lado: o desenho mostra a forma, não a quantidade. */
const MAX_DOTS = 3;

function builder(): { picture: Picture; dot: (from: number[], x: number, lane: 0 | 1, extra?: Partial<PictureDot>) => number } {
  const picture: Picture = { dots: [], lines: [] };
  return {
    picture,
    dot: (from, x, lane, extra = {}) => {
      const at = picture.dots.push({ x, lane, labels: [], ...extra }) - 1;
      for (const f of from) picture.lines.push([f, at]);
      return at;
    },
  };
}

/** `count` bolinhas seguidas a partir de `from`; devolve a última. */
function chain(b: ReturnType<typeof builder>, from: number, count: number, lane: 0 | 1, extra: Partial<PictureDot> = {}): number {
  let at = from;
  for (let i = 0; i < Math.min(count, MAX_DOTS); i++) at = b.dot([at], b.picture.dots[at]!.x + 1, lane, extra);
  return at;
}

/** Duas pontas a partir de uma base comum. */
function fork(top: string, topCount: number, bottom: string, bottomCount: number): Picture {
  const b = builder();
  const base = b.dot([], 0, 0);
  b.picture.dots[chain(b, base, topCount, 0)]!.labels.push(top);
  b.picture.dots[chain(b, base, bottomCount, topCount === 0 ? 0 : 1)]!.labels.push(bottom);
  return b.picture;
}

/** `own`: commits só da branch que muda; `other`: só da outra. */
export function joinPicture(kind: 'merge' | 'rebase', changes: string, own: number, otherName: string, other: number): { before: Picture; after: Picture } {
  const b = builder();
  const base = b.dot([], 0, 0);
  if (kind === 'merge') {
    const before = fork(changes, own, otherName, other);
    // Nada a trazer, ou basta avançar a branch.
    if (other === 0) return { before, after: before };
    if (own === 0) {
      b.picture.dots[chain(b, base, other, 0)]!.labels.push(changes, otherName);
      return { before, after: b.picture };
    }
    const mine = chain(b, base, own, 0);
    const theirs = chain(b, base, other, 1);
    b.picture.dots[theirs]!.labels.push(otherName);
    b.dot([mine, theirs], Math.max(b.picture.dots[mine]!.x, b.picture.dots[theirs]!.x) + 1, 0, { fresh: true, labels: [changes] });
    return { before, after: b.picture };
  }
  const before = fork(otherName, other, changes, own);
  if (other === 0) return { before, after: before };
  const onto = chain(b, base, other, 0);
  b.picture.dots[onto]!.labels.push(otherName);
  b.picture.dots[chain(b, onto, own, 0, { fresh: true })]!.labels.push(changes);
  return { before, after: b.picture };
}

/** Levar `branch` a um commit: `leaving` commits deixam de fazer parte dela, `gained` passam a fazer. */
export function resetPicture(branch: string, leaving: number, gained: number): { before: Picture; after: Picture } {
  const draw = (after: boolean): Picture => {
    const b = builder();
    const base = b.dot([], 0, 0);
    const old = chain(b, base, leaving, 0, after ? { faded: true } : {});
    const goal = chain(b, base, gained, leaving === 0 ? 0 : 1);
    b.picture.dots[after ? goal : old]!.labels.push(branch);
    return b.picture;
  };
  return { before: draw(false), after: draw(true) };
}
