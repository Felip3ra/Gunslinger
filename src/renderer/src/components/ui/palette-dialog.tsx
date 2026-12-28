import { Search } from 'lucide-react';
import { forwardRef, type ComponentPropsWithoutRef, type ReactNode } from 'react';
import { Dialog, DialogBackdrop, DialogContent } from './dialog';

/**
 * Janela de busca (paletas). Sem prender o foco: a ação escolhida leva o foco ao terminal antes de a janela
 * sair da tela. Clicar fora fecha.
 */
export function PaletteDialog({ label, testId, onClose, children }: { label: string; testId: string; onClose: () => void; children: ReactNode }): JSX.Element {
  return (
    <Dialog open modal={false}>
      <DialogBackdrop className="pt-[8vh]" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
        <DialogContent
          aria-label={label}
          aria-labelledby={undefined}
          data-testid={testId}
          className="w-[min(680px,94vw)] overflow-hidden p-0"
          onEscapeKeyDown={(e) => {
            e.preventDefault();
            e.stopPropagation();
            onClose();
          }}
          onInteractOutside={(e) => e.preventDefault()}
        >
          {children}
        </DialogContent>
      </DialogBackdrop>
    </Dialog>
  );
}

export const PaletteInput = forwardRef<HTMLInputElement, ComponentPropsWithoutRef<'input'>>(function PaletteInput(props, ref) {
  return (
    <div className="flex items-center gap-2.5 border-b border-border px-3.5">
      <Search size={16} aria-hidden className="flex-none text-muted-foreground" />
      <input ref={ref} className="palette-input" {...props} />
    </div>
  );
});
