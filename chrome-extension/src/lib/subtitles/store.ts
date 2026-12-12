import type { SubtitleItem, WSServerMessage } from '../../types/protocol';

export interface SubtitleState {
  finals: SubtitleItem[];
  partial: SubtitleItem | null;
}

export const MAX_FINAL_SUBTITLES = 50;

export const INITIAL_SUBTITLE_STATE: SubtitleState = {
  finals: [],
  partial: null,
};

export function applySubtitleEvent(
  state: SubtitleState,
  event: WSServerMessage,
  now: number = Date.now(),
): SubtitleState {
  if (event.type === 'partial') {
    const trimmed = event.text.trim();
    if (!trimmed) {
      return { ...state, partial: null };
    }
    return {
      ...state,
      partial: {
        id: event.utteranceId ?? 'partial-active',
        sourceText: trimmed,
        translatedText: null,
        isFinal: false,
        timestamp: now,
      },
    };
  }

  if (event.type === 'final') {
    const trimmed = event.text.trim();
    if (!trimmed) {
      return { ...state, partial: null };
    }
    const item: SubtitleItem = {
      id: event.utteranceId ?? `final-${now}-${state.finals.length}`,
      sourceText: trimmed,
      translatedText: event.translated_text?.trim() || null,
      isFinal: true,
      timestamp: now,
    };
    const nextFinals = [...state.finals, item].slice(-MAX_FINAL_SUBTITLES);
    return {
      finals: nextFinals,
      partial: null,
    };
  }

  return state;
}
