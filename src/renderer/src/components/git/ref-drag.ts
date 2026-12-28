import type { GitRef } from '@shared/git/types';
import { askJoin } from '../../git-history';

/** O painel de origem vai no tipo: durante o arraste não dá para ler o conteúdo. */
const typeOf = (tabKey: string): string => `application/x-gunslinger-git-ref.${tabKey}`;

/** Arrastar uma branch sobre outra; soltar só abre a confirmação. */
export function refDrag(tabKey: string, ref: GitRef, disabled: boolean): React.HTMLAttributes<HTMLElement> & { draggable?: boolean } {
  if (ref.kind === 'tag' || disabled) return {};
  const type = typeOf(tabKey);
  const mark = (e: React.DragEvent<HTMLElement>, on: boolean): void => void e.currentTarget.classList.toggle('drop-target', on);
  return {
    draggable: true,
    onDragStart: (e) => {
      e.stopPropagation();
      e.dataTransfer.effectAllowed = 'move';
      e.dataTransfer.setData(type, JSON.stringify(ref));
    },
    onDragOver: (e) => {
      if (!e.dataTransfer.types.includes(type)) return;
      e.preventDefault();
      e.stopPropagation();
      mark(e, true);
    },
    onDragLeave: (e) => mark(e, false),
    onDrop: (e) => {
      mark(e, false);
      const data = e.dataTransfer.getData(type);
      if (!data) return;
      e.preventDefault();
      e.stopPropagation();
      const dragged = JSON.parse(data) as GitRef;
      if (dragged.kind !== ref.kind || dragged.name !== ref.name) askJoin(tabKey, dragged, ref);
    },
  };
}
