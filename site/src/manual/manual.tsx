import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { SiteShell } from '@/components/site-shell';
import { config, useRelease } from '@/release';
import { TOC } from './toc';

function Toc({ current }: { current: string | null }): ReactNode {
  return (
    <nav aria-label="Sumário" className="grid gap-6 text-sm">
      {TOC.map(({ title, links }) => (
        <div key={title}>
          <h2 className="font-medium">{title}</h2>
          <ul className="mt-2 border-l">
            {links.map(([id, label]) => (
              <li key={id}>
                <a
                  href={`#${id}`}
                  aria-current={current === id ? 'location' : undefined}
                  className="-ml-px block border-l border-transparent py-1 pl-4 text-muted-foreground hover:text-foreground aria-[current]:border-primary aria-[current]:text-foreground"
                >
                  {label}
                </a>
              </li>
            ))}
          </ul>
        </div>
      ))}
    </nav>
  );
}

/** Seção que está no topo da tela. */
function useCurrentSection(): string | null {
  const [current, setCurrent] = useState<string | null>(null);
  useEffect(() => {
    const observer = new IntersectionObserver((entries) => entries.forEach((e) => e.isIntersecting && setCurrent(e.target.id)), { rootMargin: '-72px 0px -70% 0px' });
    document.querySelectorAll('.doc h2[id]').forEach((h) => observer.observe(h));
    return () => observer.disconnect();
  }, []);
  return current;
}

/** `content`: o texto de content.html, que já vem na página pronta. */
export function Manual({ content }: { content: string }): ReactNode {
  const { version } = useRelease();
  const current = useCurrentSection();
  const article = useRef<HTMLElement>(null);
  const aside = useRef<HTMLElement>(null);
  const html = useMemo(() => ({ __html: content }), [content]);
  useEffect(() => {
    article.current?.querySelectorAll('[data-version]').forEach((el) => (el.textContent = version));
    article.current?.querySelectorAll<HTMLAnchorElement>('a[data-download]').forEach((a) => (a.href = config.installerUrl));
  }, [version]);
  useEffect(() => {
    // Só o sumário rola: scrollIntoView mexeria também na página.
    const link = aside.current?.querySelector<HTMLElement>('[aria-current]');
    if (link && aside.current) aside.current.scrollTo({ top: link.offsetTop - aside.current.clientHeight / 2 });
  }, [current]);
  return (
    <SiteShell
      menu={
        <div className="mt-6 border-t pt-6">
          <Toc current={current} />
        </div>
      }
    >
      <div className="mx-auto grid max-w-6xl gap-12 px-4 py-10 sm:px-6 md:grid-cols-[13rem_minmax(0,1fr)] md:py-14">
        <aside ref={aside} className="sticky top-20 hidden max-h-[calc(100svh-6rem)] self-start overflow-y-auto pb-8 [scrollbar-width:thin] md:block">
          <Toc current={current} />
        </aside>
        <main className="min-w-0">
          <article ref={article} id="manual" className="doc max-w-3xl" dangerouslySetInnerHTML={html} />
        </main>
      </div>
    </SiteShell>
  );
}
