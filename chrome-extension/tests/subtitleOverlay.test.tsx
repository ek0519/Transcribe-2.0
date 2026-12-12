import { render } from 'preact';
import { describe, expect, it, vi } from 'vitest';
import { SubtitleOverlay } from '../src/components/overlay/SubtitleOverlay';
import {
  DEFAULT_SETTINGS,
  INITIAL_SESSION_STATE,
  type CaptureSessionState,
} from '../src/types/protocol';

const flushMicrotasks = () => new Promise((resolve) => setTimeout(resolve, 0));

describe('SubtitleOverlay', () => {
  it('renders both source and translated text in bilingual mode and hides source in translated-only mode', () => {
    const container = document.createElement('div');
    const session: CaptureSessionState = {
      ...INITIAL_SESSION_STATE,
      status: 'capturing',
      wsConnected: true,
    };
    const subtitles = {
      finals: [
        {
          id: 'u1',
          sourceText: 'Welcome to MacTranscribe',
          translatedText: '歡迎使用 MacTranscribe',
          isFinal: true,
          timestamp: 1,
        },
      ],
      partial: {
        id: 'u2',
        sourceText: 'Testing live',
        translatedText: null,
        isFinal: false,
        timestamp: 2,
      },
    };

    render(
      <SubtitleOverlay
        session={session}
        settings={DEFAULT_SETTINGS}
        subtitles={subtitles}
        onUpdateSettings={vi.fn()}
        onClear={vi.fn()}
        onStopCapture={vi.fn()}
      />,
      container,
    );

    expect(container.textContent).toContain('Welcome to MacTranscribe');
    expect(container.textContent).toContain('歡迎使用 MacTranscribe');
    expect(container.textContent).toContain('Testing live');

    render(
      <SubtitleOverlay
        session={session}
        settings={{ ...DEFAULT_SETTINGS, displayMode: 'translated-only' }}
        subtitles={subtitles}
        onUpdateSettings={vi.fn()}
        onClear={vi.fn()}
        onStopCapture={vi.fn()}
      />,
      container,
    );

    expect(container.textContent).not.toContain('Welcome to MacTranscribe');
    expect(container.textContent).toContain('歡迎使用 MacTranscribe');
    // Partial without translation still displays source text live
    expect(container.textContent).toContain('Testing live');
  });

  it('auto-scrolls .mt-body to bottom on updates, pauses on user scroll-up, and resumes via Latest button', async () => {
    const container = document.createElement('div');
    const session: CaptureSessionState = {
      ...INITIAL_SESSION_STATE,
      status: 'capturing',
      wsConnected: true,
    };
    const initialSubtitles = {
      finals: [
        {
          id: 'u1',
          sourceText: 'Line 1',
          translatedText: '第一行',
          isFinal: true,
          timestamp: 1,
        },
      ],
      partial: null,
    };

    render(
      <SubtitleOverlay
        session={session}
        settings={DEFAULT_SETTINGS}
        subtitles={initialSubtitles}
        onUpdateSettings={vi.fn()}
        onClear={vi.fn()}
        onStopCapture={vi.fn()}
      />,
      container,
    );
    await flushMicrotasks();

    const body = container.querySelector('.mt-body') as HTMLDivElement;
    expect(body).not.toBeNull();

    // Simulate scrollable geometry on .mt-body
    let scrollHeightVal = 400;
    Object.defineProperty(body, 'scrollHeight', {
      configurable: true,
      get: () => scrollHeightVal,
    });
    Object.defineProperty(body, 'clientHeight', {
      configurable: true,
      get: () => 220,
    });

    // Update subtitles -> sticky auto-scroll sets scrollTop = scrollHeight (400)
    render(
      <SubtitleOverlay
        session={session}
        settings={DEFAULT_SETTINGS}
        subtitles={{
          ...initialSubtitles,
          partial: {
            id: 'u2',
            sourceText: 'Line 2',
            translatedText: null,
            isFinal: false,
            timestamp: 2,
          },
        }}
        onUpdateSettings={vi.fn()}
        onClear={vi.fn()}
        onStopCapture={vi.fn()}
      />,
      container,
    );
    await flushMicrotasks();
    expect(body.scrollTop).toBe(400);
    expect(container.querySelector('.mt-jump-latest')).toBeNull();

    // Simulate user scrolling up (> 32px above bottom: distance = 400 - 50 - 220 = 130)
    body.scrollTop = 50;
    body.dispatchEvent(new Event('scroll'));
    await flushMicrotasks();

    const jumpBtn = container.querySelector('.mt-jump-latest') as HTMLButtonElement | null;
    expect(jumpBtn).not.toBeNull();

    // New subtitle arrives while paused -> should NOT override user's scrollTop = 50
    scrollHeightVal = 500;
    render(
      <SubtitleOverlay
        session={session}
        settings={DEFAULT_SETTINGS}
        subtitles={{
          ...initialSubtitles,
          partial: {
            id: 'u3',
            sourceText: 'Line 3',
            translatedText: null,
            isFinal: false,
            timestamp: 3,
          },
        }}
        onUpdateSettings={vi.fn()}
        onClear={vi.fn()}
        onStopCapture={vi.fn()}
      />,
      container,
    );
    await flushMicrotasks();
    expect(body.scrollTop).toBe(50);

    // Click "↓ Latest" -> resumes auto-scroll and jumps to bottom (500)
    (container.querySelector('.mt-jump-latest') as HTMLButtonElement).click();
    await flushMicrotasks();
    expect(body.scrollTop).toBe(500);
    expect(container.querySelector('.mt-jump-latest')).toBeNull();
  });

  it('persists resized dimensions on pointer drag and resets on double-click', async () => {
    const container = document.createElement('div');
    const onUpdateSettings = vi.fn();
    const session: CaptureSessionState = {
      ...INITIAL_SESSION_STATE,
      status: 'capturing',
      wsConnected: true,
    };

    render(
      <SubtitleOverlay
        session={session}
        settings={DEFAULT_SETTINGS}
        subtitles={{ finals: [], partial: null }}
        onUpdateSettings={onUpdateSettings}
        onClear={vi.fn()}
        onStopCapture={vi.fn()}
      />,
      container,
    );
    await flushMicrotasks();

    const box = container.querySelector('.mt-overlay-box') as HTMLDivElement;
    box.getBoundingClientRect = () =>
      ({
        left: 200,
        top: 300,
        width: 600,
        height: 200,
        right: 800,
        bottom: 500,
        x: 200,
        y: 300,
        toJSON: () => ({}),
      }) as DOMRect;

    const seHandle = container.querySelector('.mt-resize-se') as HTMLDivElement;
    expect(seHandle).not.toBeNull();

    // happy-dom PointerEvent polyfill check
    const EventCtor = typeof PointerEvent !== 'undefined' ? PointerEvent : MouseEvent;
    seHandle.dispatchEvent(
      new EventCtor('pointerdown', { bubbles: true, clientX: 800, clientY: 500 }),
    );
    window.dispatchEvent(
      new EventCtor('pointermove', { bubbles: true, clientX: 900, clientY: 580 }),
    );
    await flushMicrotasks();

    expect(box.classList.contains('mt-custom-height')).toBe(true);
    expect(box.style.width).toBe('700px');
    expect(box.style.height).toBe('280px');

    window.dispatchEvent(new EventCtor('pointerup', { bubbles: true }));
    await flushMicrotasks();

    expect(onUpdateSettings).toHaveBeenCalledWith({
      overlayWidth: 700,
      overlayHeight: 280,
    });

    seHandle.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
    await flushMicrotasks();
    expect(onUpdateSettings).toHaveBeenCalledWith({
      overlayWidth: null,
      overlayHeight: null,
    });
  });
});
