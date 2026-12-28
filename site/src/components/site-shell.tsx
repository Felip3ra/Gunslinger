import { DownloadIcon, MenuIcon } from 'lucide-react';
import { useRef, useState, type ReactNode } from 'react';
import { Button } from '@/components/ui/button';
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle, SheetTrigger } from '@/components/ui/sheet';
import { config } from '@/release';

const LINKS = [
  ['/#interface', 'Interface'],
  ['/#recursos', 'Recursos'],
  ['/#como-funciona', 'Como funciona'],
  ['/#faq', 'FAQ'],
  ['/manual', 'Manual'],
] as const;

function Brand(): ReactNode {
  return (
    <a href="/" className="flex items-center gap-2.5 font-semibold tracking-tight">
      <img src="/logo-64.png" alt="" width={28} height={28} />
      Gunslinger
    </a>
  );
}

/** `menu`: o que o menu do celular mostra além dos links (o sumário, no manual). */
export function SiteShell({ children, menu }: { children: ReactNode; menu?: ReactNode }): ReactNode {
  const [open, setOpen] = useState(false);
  /** Seção escolhida no menu: com ele aberto a página não rola, então só se vai até ela depois de fechar. */
  const target = useRef<HTMLElement | null>(null);
  const choose = (link: HTMLAnchorElement | null): void => {
    if (!link) return;
    target.current = link.pathname === location.pathname && link.hash ? document.getElementById(link.hash.slice(1)) : null;
    setOpen(false);
  };
  return (
    <>
      <header className="sticky top-0 z-40 border-b bg-background/80 backdrop-blur-md">
        <div className="mx-auto flex h-14 max-w-6xl items-center gap-2 px-4 sm:px-6">
          <Brand />
          <nav aria-label="Principal" className="ml-6 hidden md:flex">
            {LINKS.map(([href, label]) => (
              <Button key={href} asChild variant="ghost" size="sm" className="text-muted-foreground">
                <a href={href}>{label}</a>
              </Button>
            ))}
          </nav>
          <Button asChild size="sm" className="ml-auto">
            <a href="/#download">
              <DownloadIcon />
              Baixar
            </a>
          </Button>
          <Sheet open={open} onOpenChange={setOpen}>
            <SheetTrigger asChild>
              <Button variant="ghost" size="icon-sm" className="md:hidden" aria-label="Abrir menu">
                <MenuIcon />
              </Button>
            </SheetTrigger>
            <SheetContent
              className="overflow-y-auto"
              onCloseAutoFocus={(e) => {
                if (!target.current) return;
                e.preventDefault();
                target.current.scrollIntoView({ behavior: 'instant' });
                target.current = null;
              }}
            >
              <SheetHeader>
                <SheetTitle>Gunslinger</SheetTitle>
                <SheetDescription className="sr-only">Páginas e seções do site</SheetDescription>
              </SheetHeader>
              {/* Qualquer link escolhido fecha o menu. */}
              <div className="px-4 pb-8" onClick={(e) => choose((e.target as HTMLElement).closest('a'))}>
                <nav aria-label="Menu" className="grid">
                  {LINKS.map(([href, label]) => (
                    <a key={href} href={href} className="rounded-md py-2 text-sm font-medium">
                      {label}
                    </a>
                  ))}
                </nav>
                {menu}
              </div>
            </SheetContent>
          </Sheet>
        </div>
      </header>
      {children}
      <footer className="border-t">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-4 px-4 py-8 text-sm text-muted-foreground sm:px-6">
          <Brand />
          <div className="flex flex-wrap gap-x-6 gap-y-2">
            <a href="/manual" className="hover:text-foreground">
              Manual do usuário
            </a>
            <a href={config.releasesPage} className="hover:text-foreground">
              Versões
            </a>
            <span>© 2026 Felipe Santana</span>
          </div>
        </div>
      </footer>
    </>
  );
}
