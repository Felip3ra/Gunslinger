import type { ReactNode } from 'react';
import { DropdownMenu, DropdownMenuContent, DropdownMenuTrigger } from './ui/dropdown-menu';

export interface MenuAt {
  left: number;
  top: number;
}

export const menuAt = (e: { clientX: number; clientY: number }): MenuAt => ({ left: e.clientX, top: e.clientY });

/** Menu aberto num ponto da janela (botão direito): setas, Esc e clique fora; não passa das bordas. */
export function ContextMenu({ at, onClose, testId, children }: { at: MenuAt; onClose: () => void; testId: string; children: ReactNode }): JSX.Element {
  return (
    <DropdownMenu open modal={false} onOpenChange={(open) => !open && onClose()}>
      <DropdownMenuTrigger asChild>
        <span aria-hidden style={{ position: 'fixed', ...at }} />
      </DropdownMenuTrigger>
      <DropdownMenuContent focusFirst data-testid={testId}>{children}</DropdownMenuContent>
    </DropdownMenu>
  );
}
