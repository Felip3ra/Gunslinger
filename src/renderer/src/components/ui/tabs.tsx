import { Tabs as TabsPrimitive } from 'radix-ui';
import type { ComponentPropsWithoutRef } from 'react';
import { cn } from 'cn';

/** Abas na vertical, ao lado do conteúdo; em janela estreita, em cima dele. */
export function Tabs({ className, ...props }: ComponentPropsWithoutRef<typeof TabsPrimitive.Root>): JSX.Element {
  return <TabsPrimitive.Root orientation="vertical" className={cn('flex min-h-0 flex-1 gap-5 max-md:flex-col max-md:gap-3', className)} {...props} />;
}

export function TabsList({ className, ...props }: ComponentPropsWithoutRef<typeof TabsPrimitive.List>): JSX.Element {
  return <TabsPrimitive.List className={cn('flex w-48 flex-none flex-col gap-0.5 max-md:w-full max-md:flex-row max-md:flex-wrap', className)} {...props} />;
}

export function TabsTrigger({ className, ...props }: ComponentPropsWithoutRef<typeof TabsPrimitive.Trigger>): JSX.Element {
  return (
    <TabsPrimitive.Trigger
      className={cn(
        'flex items-center gap-2 border-transparent bg-transparent px-2.5 py-1.5 text-left whitespace-nowrap text-muted-foreground hover:text-foreground data-[state=active]:bg-accent data-[state=active]:text-foreground',
        className,
      )}
      {...props}
    />
  );
}

export function TabsContent({ className, ...props }: ComponentPropsWithoutRef<typeof TabsPrimitive.Content>): JSX.Element {
  return <TabsPrimitive.Content className={cn('min-h-0 min-w-0 flex-1 overflow-auto pr-1 outline-none', className)} {...props} />;
}
