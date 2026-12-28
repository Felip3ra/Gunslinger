import { CircleAlert, Info, TriangleAlert, X } from 'lucide-react';
import type { ReactNode } from 'react';
import { cn } from 'cn';

const ICONS = { info: Info, warning: TriangleAlert, error: CircleAlert };
const COLORS = { info: 'text-primary', warning: 'text-[var(--warning)]', error: 'text-[var(--danger)]' };

/** Por cima das janelas, e clicável com uma aberta. */
export function ToastList({ children }: { children: ReactNode }): JSX.Element {
  return (
    <div aria-live="polite" className="pointer-events-auto fixed right-3 bottom-9 z-60 flex max-w-[420px] flex-col gap-2 empty:hidden">
      {children}
    </div>
  );
}

export function Toast({ kind, children, onDismiss }: { kind: keyof typeof ICONS; children: ReactNode; onDismiss: () => void }): JSX.Element {
  const Icon = ICONS[kind];
  return (
    <div data-testid="notice" className="flex items-start gap-2.5 rounded-lg border border-border bg-popover p-3 text-foreground shadow-xl">
      <Icon size={16} aria-hidden className={cn('mt-px flex-none', COLORS[kind])} />
      <span className="min-w-0 flex-1 break-words">{children}</span>
      <button type="button" aria-label="Dispensar" onClick={onDismiss} className="flex size-5 flex-none items-center justify-center border-transparent bg-transparent p-0 text-muted-foreground hover:text-foreground">
        <X size={14} aria-hidden />
      </button>
    </div>
  );
}
