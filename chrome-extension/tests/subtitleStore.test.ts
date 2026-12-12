import { describe, expect, it } from 'vitest';
import {
  applySubtitleEvent,
  INITIAL_SUBTITLE_STATE,
  MAX_FINAL_SUBTITLES,
} from '../src/lib/subtitles/store';

describe('applySubtitleEvent', () => {
  it('tracks live partial and promotes final bilingual pair', () => {
    let state = INITIAL_SUBTITLE_STATE;
    state = applySubtitleEvent(
      state,
      {
        type: 'partial',
        utteranceId: 'u1',
        text: 'Hello wor',
        duration_s: 1.2,
        infer_time_s: 0.14,
        model: 'mlx-community/cohere-transcribe-2.0-nano-bf16',
      },
      100,
    );
    expect(state.partial?.sourceText).toBe('Hello wor');
    expect(state.finals.length).toBe(0);

    state = applySubtitleEvent(
      state,
      {
        type: 'final',
        utteranceId: 'u1',
        text: 'Hello world',
        translated_text: '你好世界',
        translate_to: 'zh-TW',
        duration_s: 2.5,
        infer_time_s: 0.21,
        translate_time_s: 0.18,
        model: 'mlx-community/cohere-transcribe-2.0-nano-bf16',
      },
      200,
    );
    expect(state.partial).toBeNull();
    expect(state.finals).toEqual([
      {
        id: 'u1',
        sourceText: 'Hello world',
        translatedText: '你好世界',
        isFinal: true,
        timestamp: 200,
      },
    ]);
  });

  it('caps finalized subtitle history at MAX_FINAL_SUBTITLES', () => {
    let state = INITIAL_SUBTITLE_STATE;
    for (let i = 0; i < MAX_FINAL_SUBTITLES + 2; i++) {
      state = applySubtitleEvent(
        state,
        {
          type: 'final',
          utteranceId: `u-${i}`,
          text: `Line ${i}`,
          duration_s: 1.0,
          infer_time_s: 0.1,
          model: 'mlx-community/cohere-transcribe-2.0-nano-bf16',
        },
        i,
      );
    }
    expect(state.finals.length).toBe(MAX_FINAL_SUBTITLES);
    expect(state.finals[0]?.id).toBe('u-2');
    expect(state.finals[MAX_FINAL_SUBTITLES - 1]?.id).toBe(
      `u-${MAX_FINAL_SUBTITLES + 1}`,
    );
  });

  it('ignores blank partial/final payloads cleanly', () => {
    let state = applySubtitleEvent(
      INITIAL_SUBTITLE_STATE,
      {
        type: 'partial',
        utteranceId: 'u-blank',
        text: '   ',
        duration_s: 0.5,
        infer_time_s: 0.05,
        model: 'mlx-community/cohere-transcribe-2.0-nano-bf16',
      },
      1,
    );
    expect(state.partial).toBeNull();
    state = applySubtitleEvent(
      state,
      {
        type: 'final',
        utteranceId: 'u-blank',
        text: '   ',
        duration_s: 0.5,
        infer_time_s: 0.05,
        model: 'mlx-community/cohere-transcribe-2.0-nano-bf16',
      },
      2,
    );
    expect(state.finals).toEqual([]);
  });
});
