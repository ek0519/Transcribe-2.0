import { describe, expect, it } from 'vitest';
import {
  computeDistanceFromBottom,
  nextStickyAutoScrollState,
  PAUSE_SCROLL_THRESHOLD_PX,
  RESUME_SCROLL_THRESHOLD_PX,
  scrollToBottom,
} from '../src/lib/subtitles/scroll';

describe('subtitle sticky auto-scroll helpers', () => {
  it('computes distance from bottom clamped to zero', () => {
    expect(
      computeDistanceFromBottom({ scrollHeight: 500, scrollTop: 280, clientHeight: 220 }),
    ).toBe(0);
    expect(
      computeDistanceFromBottom({ scrollHeight: 500, scrollTop: 200, clientHeight: 220 }),
    ).toBe(80);
    expect(
      computeDistanceFromBottom({ scrollHeight: 100, scrollTop: 0, clientHeight: 220 }),
    ).toBe(0);
  });

  it('uses hysteresis to pause >32px above bottom and resume <=16px', () => {
    // Active sticky stays sticky within 32px
    expect(
      nextStickyAutoScrollState(true, {
        scrollHeight: 500,
        scrollTop: 500 - 220 - PAUSE_SCROLL_THRESHOLD_PX,
        clientHeight: 220,
      }),
    ).toBe(true);

    // Pauses once > 32px above bottom
    expect(
      nextStickyAutoScrollState(true, {
        scrollHeight: 500,
        scrollTop: 500 - 220 - (PAUSE_SCROLL_THRESHOLD_PX + 1),
        clientHeight: 220,
      }),
    ).toBe(false);

    // Remains paused at 24px (between 16px and 32px)
    expect(
      nextStickyAutoScrollState(false, {
        scrollHeight: 500,
        scrollTop: 500 - 220 - 24,
        clientHeight: 220,
      }),
    ).toBe(false);

    // Resumes once <= 16px from bottom
    expect(
      nextStickyAutoScrollState(false, {
        scrollHeight: 500,
        scrollTop: 500 - 220 - RESUME_SCROLL_THRESHOLD_PX,
        clientHeight: 220,
      }),
    ).toBe(true);
  });

  it('sets scrollTop to scrollHeight in scrollToBottom', () => {
    const el = { scrollTop: 0, scrollHeight: 640 };
    scrollToBottom(el);
    expect(el.scrollTop).toBe(640);
  });
});
