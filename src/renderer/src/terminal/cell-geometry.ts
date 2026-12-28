import type { Terminal } from '@xterm/xterm';

export interface CellBox {
  /** Posição da célula em relação a `container`, em pixels. */
  left: number;
  top: number;
  width: number;
  height: number;
  /** Largura até o fim da linha do terminal. */
  toEnd: number;
}

/** Caixa da célula do cursor, medida pelo DOM público do xterm; null se ela não está visível. */
export function cursorBox(term: Terminal, container: HTMLElement): CellBox | null {
  const screen = term.element?.querySelector<HTMLElement>('.xterm-screen');
  const buffer = term.buffer.active;
  const row = buffer.baseY + buffer.cursorY - buffer.viewportY;
  if (!screen || row < 0 || row >= term.rows) return null;
  const rect = screen.getBoundingClientRect();
  if (rect.width === 0) return null;
  const outer = container.getBoundingClientRect();
  const width = rect.width / term.cols;
  const height = rect.height / term.rows;
  const left = rect.left - outer.left - container.clientLeft + buffer.cursorX * width;
  return { left, top: rect.top - outer.top - container.clientTop + row * height, width, height, toEnd: (term.cols - buffer.cursorX) * width };
}
