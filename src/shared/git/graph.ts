import type { GitCommit } from './types';

/** Cor da linha das alterações locais (as demais são índices da paleta, a partir de 0). */
export const LOCAL_COLOR = -1;
/** Id da linha das alterações locais. */
export const LOCAL_ROW = 'local';

export interface GraphLine {
  lane: number;
  color: number;
}

export interface GraphRow {
  /** Hash do commit ou `LOCAL_ROW`. */
  id: string;
  lane: number;
  color: number;
  /** Trilhas que chegam de cima e terminam neste ponto. */
  up: GraphLine[];
  /** Trilhas que saem deste ponto para baixo (uma por pai). */
  down: GraphLine[];
  /** Trilhas que só passam pela linha. */
  through: GraphLine[];
}

interface Lane {
  /** Commit que a trilha espera encontrar. */
  next: string;
  color: number;
}

/**
 * Distribui os commits (dos mais novos para os mais antigos) em trilhas. Cada trilha fica na mesma
 * coluna do começo ao fim, então acrescentar commits antigos nunca muda as linhas já desenhadas.
 */
export function layoutGraph(commits: readonly Pick<GitCommit, 'hash' | 'parents'>[], localParent?: string | null): GraphRow[] {
  const lanes: (Lane | null)[] = [];
  let colors = 0;
  const free = (): number => {
    const i = lanes.indexOf(null);
    return i < 0 ? lanes.length : i;
  };
  const rows: GraphRow[] = [];

  if (localParent !== undefined) {
    if (localParent) lanes[0] = { next: localParent, color: LOCAL_COLOR };
    rows.push({ id: LOCAL_ROW, lane: 0, color: LOCAL_COLOR, up: [], down: localParent ? [{ lane: 0, color: LOCAL_COLOR }] : [], through: [] });
  }

  for (const { hash, parents } of commits) {
    const up: GraphLine[] = [];
    lanes.forEach((l, lane) => {
      if (l?.next === hash) up.push({ lane, color: l.color });
    });
    const lane = up[0]?.lane ?? free();
    const color = up.find((l) => l.color !== LOCAL_COLOR)?.color ?? colors++;
    for (const l of up) lanes[l.lane] = null;
    const through: GraphLine[] = [];
    lanes.forEach((l, i) => {
      if (l) through.push({ lane: i, color: l.color });
    });

    const down: GraphLine[] = [];
    parents.forEach((parent, i) => {
      if (i === 0) {
        lanes[lane] = { next: parent, color };
        down.push({ lane, color });
        return;
      }
      // O pai de um merge pode já ter trilha: liga a ela em vez de abrir outra.
      const existing = lanes.findIndex((l) => l?.next === parent);
      if (existing >= 0) down.push({ lane: existing, color: lanes[existing]!.color });
      else {
        const at = free();
        lanes[at] = { next: parent, color: colors++ };
        down.push({ lane: at, color: lanes[at]!.color });
      }
    });
    while (lanes.length > 0 && !lanes[lanes.length - 1]) lanes.pop();
    rows.push({ id: hash, lane, color, up, down, through });
  }
  return rows;
}

/** Quantas colunas o desenho ocupa. */
export const graphWidth = (rows: readonly GraphRow[]): number =>
  rows.reduce((max, r) => Math.max(max, r.lane + 1, ...[...r.up, ...r.down, ...r.through].map((l) => l.lane + 1)), 0);
