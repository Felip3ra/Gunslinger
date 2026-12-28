import { useState, type ReactNode } from 'react';
import type { GitAction } from '@shared/git/actions';
import { api } from '../../api';
import { copyText, insertCommand } from '../../git';
import { useStore } from '../../store';
import { ContextMenu, menuAt, type MenuAt } from '../ContextMenu';

interface Props {
  tabKey: string;
  /** Operação que o botão faz, para ver ou inserir o comando (null: sem comando agora). */
  action: () => GitAction | null | Promise<GitAction | null>;
  onRun: () => void;
  disabled?: boolean;
  title: string;
  className?: string;
  testId?: string;
  ariaLabel?: string;
  children: ReactNode;
}

/** Botão de uma operação do Git. O botão direito mostra o comando e permite só inseri-lo. */
export function ActionButton({ tabKey, action, onRun, disabled, title, className, testId, ariaLabel, children }: Props): JSX.Element {
  const [menu, setMenu] = useState<{ at: MenuAt; action: GitAction; command: string | null; insert?: string } | null>(null);
  const open = async (at: MenuAt): Promise<void> => {
    const panelId = useStore.getState().gitPanels[tabKey]?.panelId;
    const chosen = disabled || !panelId ? null : await action();
    if (!chosen || !panelId) return;
    const { command, insert } = await api.invoke('git:preview', { panelId, action: chosen });
    setMenu({ at, action: chosen, command, ...(insert ? { insert } : {}) });
  };
  return (
    <>
      <button
        className={className}
        disabled={disabled}
        title={disabled ? title : `${title} (botão direito: ver o comando)`}
        data-testid={testId}
        aria-label={ariaLabel}
        onClick={(e) => {
          e.stopPropagation();
          onRun();
        }}
        onContextMenu={(e) => {
          e.preventDefault();
          e.stopPropagation();
          // Aberto pelo teclado, o evento vem sem posição.
          const box = e.currentTarget.getBoundingClientRect();
          void open(menuAt(e.clientX || e.clientY ? e : { clientX: box.left, clientY: box.bottom }));
        }}
      >
        {children}
      </button>
      {menu && (
        <ContextMenu at={menu.at} onClose={() => setMenu(null)} testId="git-command-menu">
          <code className="git-menu-command">{menu.command ?? 'Vai para a Lixeira (não é um comando do Git)'}</code>
          {menu.insert && <small className="git-menu-command">Na linha de comando, o Git pergunta trecho por trecho: {menu.insert}</small>}
          {menu.command && (
            <>
              <button
                role="menuitem"
                className="menu-item"
                onClick={() => {
                  setMenu(null);
                  void insertCommand(tabKey, menu.action);
                }}
              >
                Inserir na linha de comando
              </button>
              <button
                role="menuitem"
                className="menu-item"
                onClick={() => {
                  setMenu(null);
                  copyText(menu.command!);
                }}
              >
                Copiar comando
              </button>
            </>
          )}
        </ContextMenu>
      )}
    </>
  );
}
