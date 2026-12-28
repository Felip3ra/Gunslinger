import { describe, expect, it } from 'vitest';
import { suggestionKeyAction } from './suggestion-keys';

const key = (k: string, over = {}) => ({ key: k, ctrlKey: false, altKey: false, shiftKey: false, metaKey: false, ...over });

describe('teclas das sugestões', () => {
  it('sem nada na tela, toda tecla é do shell', () => {
    for (const k of ['Tab', 'Enter', 'Escape', 'ArrowRight', 'End', 'ArrowUp']) expect(suggestionKeyAction(key(k), { inline: false, list: false })).toBeNull();
  });
  it('só inline: setas para cima, Tab e Enter continuam no shell', () => {
    const shown = { inline: true, list: false };
    expect(suggestionKeyAction(key('ArrowRight'), shown)).toBe('accept');
    expect(suggestionKeyAction(key('End'), shown)).toBe('accept');
    expect(suggestionKeyAction(key('ArrowRight', { ctrlKey: true }), shown)).toBe('acceptWord');
    expect(suggestionKeyAction(key('ArrowRight', { altKey: true }), shown)).toBeNull();
    for (const k of ['Tab', 'Enter', 'ArrowUp']) expect(suggestionKeyAction(key(k), shown)).toBeNull();
  });
  it('lista aberta: navega, insere e fecha', () => {
    const shown = { inline: false, list: true };
    expect(['ArrowDown', 'ArrowUp', 'Tab', 'Enter', 'Escape'].map((k) => suggestionKeyAction(key(k), shown))).toEqual(['next', 'prev', 'insert', 'insert', 'close']);
    expect(suggestionKeyAction(key('Enter', { shiftKey: true }), shown)).toBeNull();
    expect(suggestionKeyAction(key('a'), shown)).toBeNull();
  });
});
