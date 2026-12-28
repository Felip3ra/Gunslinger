import { Check } from 'lucide-react';
import { DropdownMenu as MenuPrimitive } from 'radix-ui';
import type { ComponentPropsWithoutRef, SyntheticEvent } from 'react';
import { cn } from 'cn';
import { useFocusReturn } from './focus-return';

export const DropdownMenu = MenuPrimitive.Root;
export const DropdownMenuTrigger = MenuPrimitive.Trigger;

// O item desabilitado continua recebendo o mouse: o title explica por que não dá.
const ITEM =
  'relative flex cursor-default items-center gap-2 rounded-md px-2 py-1.5 text-sm outline-none select-none data-[highlighted]:bg-accent data-[disabled]:opacity-45';
const stop = (e: SyntheticEvent): void => e.stopPropagation();

type ContentProps = ComponentPropsWithoutRef<typeof MenuPrimitive.Content> & {
  /** Começa no primeiro item: menus abertos num ponto, em que o Radix não sabe se foi pelo teclado. */
  focusFirst?: boolean;
};

export function DropdownMenuContent(props: ContentProps): JSX.Element {
  return (
    <MenuPrimitive.Portal>
      <Content {...props} />
    </MenuPrimitive.Portal>
  );
}

/** À parte: montado só ao abrir, quando o foco ainda está em quem abriu. */
function Content({ className, focusFirst, ...props }: ContentProps): JSX.Element {
  const { layer, onCloseAutoFocus } = useFocusReturn();
  // Existe no Radix, mas fica fora dos tipos do DropdownMenu.
  const autoFocus = focusFirst && {
    onOpenAutoFocus: (e: Event) => {
      const first = (e.currentTarget as HTMLElement).querySelector<HTMLElement>('[role^="menuitem"]:not([data-disabled])');
      if (!first) return;
      e.preventDefault();
      first.focus({ preventScroll: true });
    },
  };
  return (
    <MenuPrimitive.Content
      ref={layer}
      data-layer=""
      align="start"
      sideOffset={4}
      collisionPadding={6}
      onCloseAutoFocus={onCloseAutoFocus}
      // Cliques e teclas do menu não são da linha em que ele abriu (os eventos do React atravessam o portal).
      onClick={stop}
      onDoubleClick={stop}
      onContextMenu={(e) => {
        e.preventDefault();
        e.stopPropagation();
      }}
      onMouseDown={stop}
      onKeyDown={stop}
      className={cn(
        'z-50 max-h-(--radix-dropdown-menu-content-available-height) min-w-[220px] overflow-y-auto rounded-lg border border-border bg-popover p-1 text-foreground shadow-xl outline-none',
        className,
      )}
      {...autoFocus}
      {...props}
    />
  );
}

export function DropdownMenuItem({ className, ...props }: ComponentPropsWithoutRef<typeof MenuPrimitive.Item>): JSX.Element {
  return <MenuPrimitive.Item className={cn(ITEM, className)} {...props} />;
}

export function DropdownMenuCheckboxItem({ className, children, ...props }: ComponentPropsWithoutRef<typeof MenuPrimitive.CheckboxItem>): JSX.Element {
  return (
    <MenuPrimitive.CheckboxItem className={cn(ITEM, 'pl-7', className)} {...props}>
      <MenuPrimitive.ItemIndicator className="absolute left-2 flex items-center text-primary">
        <Check size={14} aria-hidden />
      </MenuPrimitive.ItemIndicator>
      {children}
    </MenuPrimitive.CheckboxItem>
  );
}
