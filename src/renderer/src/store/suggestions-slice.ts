import type { StateCreator } from 'zustand';
import type { Suggestion } from '@shared/autocomplete/suggest';

export interface SuggestionState {
  /** Painel em que as sugestões aparecem. */
  key: string;
  /** Texto do prompt para o qual foram calculadas. */
  input: string;
  /** Continuação esmaecida depois do cursor. */
  inline: string | null;
  /** Lista aberta com Ctrl+Space (null = fechada). */
  list: Suggestion[] | null;
  selected: number;
}

/** Sugestões do prompt do painel ativo. */
export interface SuggestionsSlice {
  suggestion: SuggestionState | null;
}

export const createSuggestionsSlice: StateCreator<SuggestionsSlice, [], [], SuggestionsSlice> = () => ({ suggestion: null });
