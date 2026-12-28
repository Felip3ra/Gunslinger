import { useCallback, useState } from 'react';

/** De onde veio o foco de cada camada aberta (janela ou menu). */
const origins = new WeakMap<Element, HTMLElement[]>();

let fallback: () => void = () => undefined;
/** Para onde o foco vai quando quem o tinha não existe mais (o terminal ativo). */
export function setFocusFallback(run: () => void): void {
  fallback = run;
}

/**
 * Ao fechar, devolve o foco a quem o tinha. Uma janela aberta por um item de menu volta para antes do menu,
 * que já não existe. Se a ação que fechou a camada já escolheu outro foco, ele fica.
 */
export function useFocusReturn(): { layer: (el: HTMLElement | null) => void; onCloseAutoFocus: (e: Event) => void } {
  // Na renderização: num efeito, um autoFocus de dentro da janela já teria trocado o foco.
  const [from] = useState(() => {
    const active = document.activeElement;
    if (!(active instanceof HTMLElement) || active === document.body) return [];
    const parent = active.closest('[data-layer]');
    return [active, ...((parent && origins.get(parent)) ?? [])];
  });
  const layer = useCallback((el: HTMLElement | null) => void (el && origins.set(el, from)), [from]);
  const onCloseAutoFocus = useCallback(
    (e: Event) => {
      e.preventDefault();
      if (document.activeElement && document.activeElement !== document.body) return;
      const target = from.find((el) => el.isConnected);
      if (target) target.focus();
      else fallback();
    },
    [from],
  );
  return { layer, onCloseAutoFocus };
}
