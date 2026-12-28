import { useLayoutEffect, useRef, useState } from 'react';
import { SOURCE_LABELS } from '@shared/autocomplete/suggest';
import { useStore } from '../store';
import { autocomplete } from '../terminal/autocomplete';
import { cursorBox, type CellBox } from '../terminal/cell-geometry';
import { terminals } from '../terminal/terminal-registry';

/** Continuação esmaecida e lista de sugestões, desenhadas sobre o terminal do painel. */
export function Suggestions({ tabKey }: { tabKey: string }): JSX.Element | null {
  const suggestion = useStore((s) => (s.suggestion?.key === tabKey ? s.suggestion : null));
  const appearance = useStore((s) => s.config!.settings.appearance);
  const anchor = useRef<HTMLDivElement>(null);
  const [box, setBox] = useState<(CellBox & { above: boolean; maxLeft: number }) | null>(null);

  useLayoutEffect(() => {
    const container = anchor.current?.parentElement;
    const term = terminals.get(tabKey);
    if (!suggestion || !container || !term) return setBox(null);
    const place = (): void => {
      const cell = cursorBox(term, container);
      const listHeight = (suggestion.list?.length ?? 0) * 24 + 10;
      setBox(
        cell && {
          ...cell,
          above: cell.top + cell.height + listHeight > container.clientHeight && cell.top > listHeight,
          maxLeft: Math.max(0, container.clientWidth - 420),
        },
      );
    };
    place();
    const scroll = term.onScroll(place);
    const resize = term.onResize(place);
    return () => {
      scroll.dispose();
      resize.dispose();
    };
  }, [suggestion, tabKey]);

  return (
    <div ref={anchor} className="suggestions">
      {suggestion?.inline && box && (
        <span
          className="suggestion-inline"
          data-testid="suggestion-inline"
          aria-hidden
          style={{
            left: box.left,
            top: box.top,
            height: box.height,
            lineHeight: `${box.height}px`,
            maxWidth: box.toEnd,
            fontFamily: appearance.fontFamily,
            fontSize: appearance.fontSize,
            color: appearance.theme.foreground,
          }}
        >
          {suggestion.inline}
        </span>
      )}
      {suggestion?.list && box && (
        <ul
          className="suggestion-list"
          role="listbox"
          aria-label="Sugestões"
          data-testid="suggestion-list"
          style={{ left: Math.min(box.left, box.maxLeft), ...(box.above ? { bottom: `calc(100% - ${box.top}px)` } : { top: box.top + box.height }) }}
        >
          {suggestion.list.map((s, i) => (
            <li
              key={`${s.source}:${s.text}`}
              role="option"
              aria-selected={i === suggestion.selected}
              className={i === suggestion.selected ? 'selected' : ''}
              // mousedown (e não click): o terminal não pode perder o foco.
              onMouseDown={(e) => {
                e.preventDefault();
                e.stopPropagation();
                autocomplete.choose(i);
              }}
            >
              <span className="suggestion-text" title={s.text}>
                {s.label}
              </span>
              <small>{SOURCE_LABELS[s.source]}</small>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
