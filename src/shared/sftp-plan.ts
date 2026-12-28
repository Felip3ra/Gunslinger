import { isSafeName, type ConflictChoice, type PathStyle } from './sftp';

/** Item da origem; `rel`: segmentos a partir do que foi escolhido (a pasta escolhida é o primeiro). */
export interface SourceItem {
  path: string;
  rel: string[];
  type: 'file' | 'dir';
  size: number;
  mtime: number;
}

export interface ExistingItem {
  type: 'file' | 'dir';
  size: number;
  mtime: number;
}

export type PlanOp =
  | { kind: 'mkdir'; rel: string[] }
  | { kind: 'copy'; item: SourceItem; rel: string[]; conflict: ExistingItem | null; replace: boolean };

export interface TransferPlan {
  ops: PlanOp[];
  skipped: { name: string; reason: string }[];
}

/** Chave de um caminho relativo no destino (o Windows não diferencia maiúsculas). */
export function relKey(style: PathStyle, rel: readonly string[]): string {
  const key = rel.join('/');
  return style === 'win32' ? key.toLowerCase() : key;
}

/** Operações para levar os itens (pais antes dos filhos) ao destino. Pastas que já existem são mescladas. */
export function planTransfer(items: readonly SourceItem[], existing: ReadonlyMap<string, ExistingItem>, style: PathStyle): TransferPlan {
  const plan: TransferPlan = { ops: [], skipped: [] };
  const taken = new Map(existing);
  const blocked: string[] = [];
  for (const item of items) {
    const name = item.rel.join('/');
    const key = relKey(style, item.rel);
    // Dentro de uma pasta que ficou de fora: já foi avisado.
    if (blocked.some((b) => key.startsWith(`${b}/`))) continue;
    const skip = (reason: string): void => {
      plan.skipped.push({ name, reason });
      if (item.type === 'dir') blocked.push(key);
    };
    if (!isSafeName(style, item.rel[item.rel.length - 1]!)) {
      skip('Nome não permitido no destino');
      continue;
    }
    const there = taken.get(key);
    if (there && there.type !== item.type) {
      skip(item.type === 'dir' ? 'Já existe um arquivo com o nome da pasta' : 'Já existe uma pasta com o nome do arquivo');
      continue;
    }
    if (item.type === 'dir') {
      if (!there) plan.ops.push({ kind: 'mkdir', rel: item.rel });
    } else {
      plan.ops.push({ kind: 'copy', item, rel: item.rel, conflict: there ?? null, replace: false });
    }
    if (!there) taken.set(key, { type: item.type, size: item.size, mtime: item.mtime });
  }
  return plan;
}

/** "relatorio.pdf" → "relatorio (1).pdf", pulando os nomes já usados. */
export function keepBothName(name: string, isTaken: (candidate: string) => boolean): string {
  const dot = name.lastIndexOf('.');
  const [stem, ext] = dot > 0 ? [name.slice(0, dot), name.slice(dot)] : [name, ''];
  for (let n = 1; ; n++) {
    const candidate = `${stem} (${n})${ext}`;
    if (!isTaken(candidate)) return candidate;
  }
}

/**
 * Pergunta o que fazer com cada conflito, na ordem; "aplicar aos próximos" vale daí em diante.
 * null: o usuário cancelou a transferência inteira.
 */
export async function resolveConflicts(
  plan: TransferPlan,
  existing: ReadonlyMap<string, ExistingItem>,
  style: PathStyle,
  ask: (item: SourceItem, target: ExistingItem, remaining: number) => Promise<{ choice: ConflictChoice; applyToAll: boolean } | null>,
): Promise<PlanOp[] | null> {
  const taken = new Set(existing.keys());
  for (const op of plan.ops) taken.add(relKey(style, op.rel));
  let remaining = plan.ops.filter((o) => o.kind === 'copy' && o.conflict).length;
  let forAll: ConflictChoice | null = null;
  const out: PlanOp[] = [];
  for (const op of plan.ops) {
    if (op.kind === 'mkdir' || !op.conflict) {
      out.push(op);
      continue;
    }
    remaining--;
    let choice: ConflictChoice | null = forAll;
    if (!choice) {
      const answer = await ask(op.item, op.conflict, remaining);
      if (!answer) return null;
      choice = answer.choice;
      if (answer.applyToAll) forAll = choice;
    }
    if (choice === 'skip') continue;
    if (choice === 'replace') {
      out.push({ ...op, replace: true });
      continue;
    }
    const dir = op.rel.slice(0, -1);
    const name = keepBothName(op.rel[op.rel.length - 1]!, (c) => taken.has(relKey(style, [...dir, c])));
    taken.add(relKey(style, [...dir, name]));
    out.push({ ...op, rel: [...dir, name], conflict: null });
  }
  return out;
}
