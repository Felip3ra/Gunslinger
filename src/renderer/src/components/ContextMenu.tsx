import { useEffect, useRef, type ReactNode } from 'react';

/** Largura mínima do menu (ver `.menu` no CSS), para ele não sair pela borda direita. */
const MIN_WIDTH = 280;

export interface MenuAt {
  left: number;
  top: number;
}

export const menuAt = (e: { clientX: number; clientY: number }): MenuAt => ({ left: Math.max(4, Math.min(e.clientX, window.innerWidth - MIN_WIDTH)), top: e.clientY });

/** Menu de contexto: fecha com Esc ou clique fora, e começa com o foco no primeiro item. */
export function ContextMenu({ at, onClose, testId, children }: { at: MenuAt; onClose: () => void; testId: string; children: ReactNode }): JSX.Element {
  const ref = useRef<HTMLDivElement>(null);
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    const onDown = (e: MouseEvent): void => {
      if (!ref.current?.contains(e.target as Node)) close.current();
    };
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') close.current();
    };
    window.addEventListener('mousedown', onDown);
    window.addEventListener('keydown', onKey);
    ref.current?.querySelector<HTMLElement>('button:not(:disabled)')?.focus();
    return () => {
      window.removeEventListener('mousedown', onDown);
      window.removeEventListener('keydown', onKey);
    };
  }, []);
  return (
    // Cliques e teclas do menu não são da linha em que ele abriu.
    <div className="menu" role="menu" ref={ref} style={at} data-testid={testId} onClick={(e) => e.stopPropagation()} onDoubleClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()}>
      {children}
    </div>
  );
}
