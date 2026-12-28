import { useEffect, useRef, useState, type RefObject } from 'react';

const OVERSCAN = 10;

export interface VirtualRows {
  ref: RefObject<HTMLDivElement>;
  first: number;
  last: number;
  onScroll: () => void;
  /** Rola o mínimo para a linha aparecer. */
  reveal: (index: number) => void;
}

/** Linhas de altura fixa: só as visíveis entram na página. */
export function useVirtualRows(count: number, rowHeight: number): VirtualRows {
  const ref = useRef<HTMLDivElement>(null);
  const [scroll, setScroll] = useState(0);
  const [height, setHeight] = useState(400);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const observer = new ResizeObserver(() => setHeight(el.clientHeight));
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  const first = Math.max(0, Math.min(Math.floor(scroll / rowHeight), count) - OVERSCAN);
  return {
    ref,
    first,
    last: Math.min(count, first + Math.ceil(height / rowHeight) + OVERSCAN * 2),
    onScroll: () => setScroll(ref.current?.scrollTop ?? 0),
    reveal: (index) => {
      const el = ref.current;
      if (!el || index < 0) return;
      const top = index * rowHeight;
      if (top < el.scrollTop) el.scrollTop = top;
      else if (top + rowHeight > el.scrollTop + el.clientHeight) el.scrollTop = top + rowHeight - el.clientHeight;
    },
  };
}
