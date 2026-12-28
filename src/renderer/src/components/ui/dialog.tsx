import { X } from 'lucide-react';
import { Dialog as DialogPrimitive } from 'radix-ui';
import { forwardRef, type ComponentPropsWithoutRef } from 'react';
import { createPortal } from 'react-dom';
import { cn } from 'cn';
import { useFocusReturn } from './focus-return';

/** Fundo escurecido, na ordem de abertura: a janela mais nova fica por cima. */
export function DialogBackdrop({ className, ...props }: ComponentPropsWithoutRef<'div'>): JSX.Element {
  // Portal do React, e não o do Radix: ele só monta o conteúdo depois dos efeitos de quem abre a janela.
  return createPortal(<div className={cn('fixed inset-0 z-40 flex items-start justify-center bg-black/60 pt-[9vh]', className)} {...props} />, document.body);
}

export const DialogContent = forwardRef<HTMLDivElement, ComponentPropsWithoutRef<typeof DialogPrimitive.Content>>(function DialogContent({ className, ...props }, ref) {
  const { layer, onCloseAutoFocus } = useFocusReturn();
  return (
    <DialogPrimitive.Content
      ref={(el) => {
        layer(el);
        if (typeof ref === 'function') ref(el);
        else if (ref) ref.current = el;
      }}
      data-layer=""
      aria-describedby={undefined}
      onCloseAutoFocus={onCloseAutoFocus}
      className={cn('relative max-h-[82vh] overflow-auto rounded-xl border border-border bg-popover p-5 text-foreground shadow-2xl outline-none', className)}
      {...props}
    />
  );
});

export function DialogTitle({ className, ...props }: ComponentPropsWithoutRef<typeof DialogPrimitive.Title>): JSX.Element {
  return <DialogPrimitive.Title className={cn('m-0 min-w-0 text-base leading-snug font-semibold tracking-tight', className)} {...props} />;
}

export function DialogClose({ label, title, onClose }: { label: string; title?: string | undefined; onClose: () => void }): JSX.Element {
  return (
    <button
      type="button"
      aria-label={label}
      title={title}
      onClick={onClose}
      className="flex size-7 flex-none items-center justify-center border-transparent bg-transparent p-0 text-muted-foreground hover:text-foreground"
    >
      <X size={16} aria-hidden />
    </button>
  );
}

export const Dialog = DialogPrimitive.Root;
