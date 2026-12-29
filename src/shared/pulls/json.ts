/** Leitura do JSON do `gh` e do `az`: campos ausentes ou novos não derrubam a lista. */
export type Json = Record<string, unknown>;
export const obj = (value: unknown): Json => (value && typeof value === 'object' && !Array.isArray(value) ? (value as Json) : {});
export const list = (value: unknown): Json[] => (Array.isArray(value) ? value.map(obj) : []);
export const text = (value: unknown): string => (typeof value === 'string' ? value : '');
/** Só endereços da web: eles viram links. */
export const link = (value: unknown): string | null => (/^https?:\/\//.test(text(value)) ? text(value) : null);
export const date = (value: unknown): number => Date.parse(text(value)) || 0;
