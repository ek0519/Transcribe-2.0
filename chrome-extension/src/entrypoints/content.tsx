import { render } from 'preact';
import { SubtitleOverlay } from '../components/overlay/SubtitleOverlay';
import { loadSettings, saveSettings, subscribeSettings } from '../lib/storage/settings';
import {
  applySubtitleEvent,
  INITIAL_SUBTITLE_STATE,
  type SubtitleState,
} from '../lib/subtitles/store';
import {
  DEFAULT_SETTINGS,
  INITIAL_SESSION_STATE,
  type CaptureSessionState,
  type ExtensionSettings,
  type RuntimeMessage,
} from '../types/protocol';
import './overlay.css';

export default defineContentScript({
  matches: ['<all_urls>'],
  cssInjectionMode: 'ui',
  async main(ctx) {
    let settings: ExtensionSettings = await loadSettings().catch(() => DEFAULT_SETTINGS);
    let session: CaptureSessionState = INITIAL_SESSION_STATE;
    let subtitles: SubtitleState = INITIAL_SUBTITLE_STATE;
    let containerEl: HTMLElement | null = null;

    const renderUi = () => {
      if (!containerEl) return;
      render(
        <SubtitleOverlay
          session={session}
          settings={settings}
          subtitles={subtitles}
          onUpdateSettings={(patch) => {
            void saveSettings(patch).then((next) => {
              settings = next;
              renderUi();
            });
          }}
          onClear={() => {
            subtitles = INITIAL_SUBTITLE_STATE;
            renderUi();
            chrome.runtime
              .sendMessage({ type: 'CLEAR_SUBTITLES' } satisfies RuntimeMessage)
              .catch(() => {});
          }}
          onStopCapture={() => {
            chrome.runtime
              .sendMessage({ type: 'POPUP_STOP_CAPTURE' } satisfies RuntimeMessage)
              .catch(() => {});
          }}
        />,
        containerEl,
      );
    };

    const ui = await createShadowRootUi(ctx, {
      name: 'mac-transcribe-overlay',
      position: 'inline',
      anchor: 'body',
      onMount(container) {
        const wrapper = document.createElement('div');
        container.append(wrapper);
        containerEl = wrapper;
        renderUi();
        return wrapper;
      },
      onRemove(wrapper) {
        if (wrapper) {
          render(null, wrapper);
        }
        containerEl = null;
      },
    });

    ui.mount();

    const unsubscribeStorage = subscribeSettings((next) => {
      settings = next;
      renderUi();
    });

    const onMessage = (message: RuntimeMessage) => {
      if (message.type === 'SESSION_STATE_UPDATED') {
        session = message.state;
        renderUi();
      } else if (message.type === 'SUBTITLE_EVENT') {
        subtitles = applySubtitleEvent(subtitles, message.event);
        renderUi();
      } else if (message.type === 'SUBTITLE_CLEAR') {
        subtitles = INITIAL_SUBTITLE_STATE;
        renderUi();
      }
    };

    chrome.runtime.onMessage.addListener(onMessage);

    chrome.runtime
      .sendMessage({ type: 'GET_SESSION_STATE' } satisfies RuntimeMessage)
      .then((res: { state?: CaptureSessionState } | undefined) => {
        if (res?.state) {
          session = res.state;
          renderUi();
        }
      })
      .catch(() => {});

    ctx.onInvalidated(() => {
      unsubscribeStorage();
      chrome.runtime.onMessage.removeListener(onMessage);
      ui.remove();
    });
  },
});
