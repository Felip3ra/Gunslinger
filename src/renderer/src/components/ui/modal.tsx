import { forwardRef, type ReactNode } from 'react';
import { cn } from 'cn';
import { Dialog, DialogBackdrop, DialogClose, DialogContent, DialogTitle } from './dialog';

const SIZES = {
  md: 'w-[min(560px,92vw)]',
  wide: 'w-[min(720px,94vw)]',
  panel: 'w-[min(860px,96vw)]',
  large: 'w-[min(960px,94vw)]',
  /** Altura fixa: trocar de seção não muda o tamanho da janela. */
  settings: 'flex h-[82vh] w-[min(960px,96vw)] flex-col overflow-hidden',
};

/** Onde o foco começa: na aba atual ou no primeiro controle do conteúdo, e não nos botões do cabeçalho. */
function firstFocus(root: HTMLElement): HTMLElement | null {
  const control = ':is(button, input, select, textarea, a[href], [tabindex="0"]):not(:disabled)';
  return root.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]') ?? root.querySelector<HTMLElement>(`header ~ ${control}, header ~ * ${control}`);
}

export interface ModalProps {
  testId?: string;
  /** Variante, quando a mesma janela mostra coisas diferentes. */
  kind?: string;
  size?: keyof typeof SIZES;
  className?: string;
  title: ReactNode;
  /** O título já aparece no conteúdo: fica só para leitores de tela. */
  hideTitle?: boolean;
  /** Ao lado do título, em texto menor. */
  subtitle?: ReactNode;
  /** Botões do cabeçalho. */
  actions?: ReactNode;
  /** Esc e botão X. */
  onClose: () => void;
  /** Mostra o X com este nome. */
  closeLabel?: string;
  closeTitle?: string;
  /** Vira um formulário. */
  onSubmit?: () => void;
  children: ReactNode;
}

/**
 * Janela do app: prende o foco, fecha com Esc (só a de cima) e devolve o foco ao fechar. Montada só enquanto
 * está aberta. Clicar fora não fecha, para não perder o que foi preenchido.
 */
export const Modal = forwardRef<HTMLDivElement, ModalProps>(function Modal({ testId, kind, size = 'md', className, title, hideTitle, subtitle, actions, onClose, closeLabel, closeTitle, onSubmit, children }, ref) {
  const body = (
    <>
      <header className={cn('mb-3 flex items-baseline gap-3', hideTitle && 'sr-only')}>
        <DialogTitle>{title}</DialogTitle>
        {subtitle}
        {(actions || closeLabel) && (
          <div className="ml-auto flex flex-none items-center gap-1.5 self-center">
            {actions}
            {closeLabel && <DialogClose label={closeLabel} title={closeTitle} onClose={onClose} />}
          </div>
        )}
      </header>
      {children}
    </>
  );
  return (
    <Dialog open>
      <DialogBackdrop>
        <DialogContent
          ref={ref}
          asChild={!!onSubmit}
          data-testid={testId}
          data-kind={kind}
          className={cn(SIZES[size], className)}
          onOpenAutoFocus={(e) => {
            const target = firstFocus(e.currentTarget as HTMLElement);
            if (!target) return;
            e.preventDefault();
            target.focus();
          }}
          onEscapeKeyDown={(e) => {
            // A tecla é só desta janela: nem do terminal, nem de quem está atrás.
            e.preventDefault();
            e.stopPropagation();
            onClose();
          }}
          onInteractOutside={(e) => e.preventDefault()}
        >
          {onSubmit ? (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                // Um portal repassa o envio ao formulário de fora, se houver.
                e.stopPropagation();
                onSubmit();
              }}
            >
              {body}
            </form>
          ) : (
            body
          )}
        </DialogContent>
      </DialogBackdrop>
    </Dialog>
  );
});
