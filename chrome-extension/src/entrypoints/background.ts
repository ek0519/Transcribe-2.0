import { buildWsTranscribeUrl } from '../lib/api/client';
import { loadSettings, settingsToWsConfig } from '../lib/storage/settings';
import {
  INITIAL_SESSION_STATE,
  type CaptureSessionState,
  type RuntimeMessage,
  type WSServerStatusStage,
} from '../types/protocol';

const SESSION_STORAGE_KEY = 'transcribe20SessionState';
const OFFSCREEN_DOCUMENT_PATH = 'offscreen.html';

let sessionState: CaptureSessionState = { ...INITIAL_SESSION_STATE };
let offscreenCreating: Promise<void> | null = null;

function formatStatusStage(stage: WSServerStatusStage): string {
  switch (stage) {
    case 'preparing':
      return 'Preparing';
    case 'downloading_model':
      return 'Downloading model';
    case 'loading_model':
      return 'Loading model';
    case 'listening':
      return 'Listening';
    case 'translating':
      return 'Translating';
    case 'unloaded':
      return 'Idle (models unloaded)';
  }
}

async function persistSessionState(): Promise<void> {
  try {
    await chrome.storage.session.set({ [SESSION_STORAGE_KEY]: sessionState });
  } catch {
    // ignore storage.session errors in older contexts
  }
}

async function restoreSessionState(): Promise<CaptureSessionState> {
  try {
    const res = await chrome.storage.session.get(SESSION_STORAGE_KEY);
    if (res[SESSION_STORAGE_KEY]) {
      sessionState = res[SESSION_STORAGE_KEY] as CaptureSessionState;
    }
  } catch {
    // ignore
  }
  return sessionState;
}

function updateBadge(state: CaptureSessionState): void {
  if (state.status === 'capturing') {
    void chrome.action.setBadgeText({ text: 'LIVE' });
    void chrome.action.setBadgeBackgroundColor({ color: '#16a34a' });
  } else if (state.status === 'starting') {
    void chrome.action.setBadgeText({ text: '...' });
    void chrome.action.setBadgeBackgroundColor({ color: '#d97706' });
  } else if (state.status === 'error') {
    void chrome.action.setBadgeText({ text: 'ERR' });
    void chrome.action.setBadgeBackgroundColor({ color: '#dc2626' });
  } else {
    void chrome.action.setBadgeText({ text: '' });
  }
}

function broadcastMessage(msg: RuntimeMessage, tabId?: number | null): void {
  chrome.runtime.sendMessage(msg).catch(() => {
    // Popup may be closed
  });
  if (typeof tabId === 'number') {
    chrome.tabs.sendMessage(tabId, msg).catch(() => {
      // Tab may not have content script (e.g. chrome://)
    });
  }
}

async function setSessionState(patch: Partial<CaptureSessionState>): Promise<void> {
  sessionState = { ...sessionState, ...patch };
  updateBadge(sessionState);
  await persistSessionState();
  broadcastMessage({ type: 'SESSION_STATE_UPDATED', state: sessionState }, sessionState.tabId);
}

async function ensureOffscreenDocument(): Promise<void> {
  const offscreenUrl = chrome.runtime.getURL(OFFSCREEN_DOCUMENT_PATH);
  if ('getContexts' in chrome.runtime) {
    const existing = await chrome.runtime.getContexts({
      contextTypes: ['OFFSCREEN_DOCUMENT' as chrome.runtime.ContextType],
      documentUrls: [offscreenUrl],
    });
    if (existing.length > 0) return;
  }

  if (offscreenCreating) {
    await offscreenCreating;
    return;
  }

  offscreenCreating = chrome.offscreen
    .createDocument({
      url: OFFSCREEN_DOCUMENT_PATH,
      reasons: [
        chrome.offscreen.Reason.USER_MEDIA,
        chrome.offscreen.Reason.AUDIO_PLAYBACK,
      ],
      justification:
        'Capture current tab audio via tabCapture, keep audio audible, and stream 16kHz Float32 PCM over WebSocket to MacTranscribe.',
    })
    .finally(() => {
      offscreenCreating = null;
    });

  await offscreenCreating;
}

async function closeOffscreenDocument(): Promise<void> {
  try {
    if ('getContexts' in chrome.runtime) {
      const existing = await chrome.runtime.getContexts({
        contextTypes: ['OFFSCREEN_DOCUMENT' as chrome.runtime.ContextType],
      });
      if (existing.length === 0) return;
    }
    await chrome.offscreen.closeDocument();
  } catch {
    // ignore if already closed
  }
}

async function ensureContentScriptReady(tabId: number): Promise<void> {
  try {
    await chrome.tabs.sendMessage(tabId, {
      type: 'SESSION_STATE_UPDATED',
      state: sessionState,
    } satisfies RuntimeMessage);
  } catch {
    try {
      await chrome.scripting.executeScript({
        target: { tabId },
        files: ['content-scripts/content.js'],
      });
    } catch {
      // Restricted pages (chrome://, Chrome Web Store) cannot run content scripts
    }
  }
}

async function startTabCapture(tabId: number, tabTitle: string): Promise<void> {
  if (sessionState.status === 'capturing' || sessionState.status === 'starting') {
    await stopTabCapture();
  }

  await setSessionState({
    status: 'starting',
    tabId,
    tabTitle,
    wsConnected: false,
    serverStatusText: 'Connecting...',
    error: null,
    audioLevel: 0,
  });

  try {
    const settings = await loadSettings();
    const streamId = await chrome.tabCapture.getMediaStreamId({ targetTabId: tabId });
    await ensureContentScriptReady(tabId);
    await ensureOffscreenDocument();

    const response = (await chrome.runtime.sendMessage({
      type: 'OFFSCREEN_START_CAPTURE',
      streamId,
      wsUrl: buildWsTranscribeUrl(settings.serverPort, settings.serverHost),
      config: settingsToWsConfig(settings),
    } satisfies RuntimeMessage)) as { ok: boolean; error?: string } | undefined;

    if (!response?.ok) {
      throw new Error(response?.error || 'Failed to start audio capture in offscreen document');
    }

    await setSessionState({
      status: 'capturing',
      serverStatusText: 'Listening',
      error: null,
    });
  } catch (err) {
    const raw = err instanceof Error ? err.message : String(err);
    let message = raw;
    if (raw.includes('Extension has not been invoked')) {
      message =
        'Chrome 安全限制：請先切換到要收音的分頁（如 YouTube），點一下瀏覽器右上角的「Transcribe 2.0」圖示授權此分頁，再按 Start。';
    } else if (raw.includes('Chrome pages cannot be captured')) {
      message = 'Chrome 系統頁面（chrome://）無法擷取音訊，請切換到一般網頁（如 YouTube）。';
    }
    await setSessionState({
      status: 'error',
      wsConnected: false,
      serverStatusText: null,
      error: message,
      audioLevel: 0,
    });
    await closeOffscreenDocument();
  }
}

async function stopTabCapture(): Promise<void> {
  const previousTabId = sessionState.tabId;
  try {
    await chrome.runtime.sendMessage({
      type: 'OFFSCREEN_STOP_CAPTURE',
    } satisfies RuntimeMessage);
  } catch {
    // Offscreen may already be closed
  }
  await closeOffscreenDocument();

  sessionState = { ...INITIAL_SESSION_STATE };
  updateBadge(sessionState);
  await persistSessionState();
  broadcastMessage({ type: 'SESSION_STATE_UPDATED', state: sessionState }, previousTabId);
}

export default defineBackground(() => {
  void restoreSessionState().then((restored) => updateBadge(restored));
  if (chrome.sidePanel?.setPanelBehavior) {
    void chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: false }).catch(() => {});
  }
  chrome.action.onClicked.addListener((tab) => {
    if (tab.windowId !== undefined && chrome.sidePanel?.open) {
      void chrome.sidePanel.open({ windowId: tab.windowId }).catch(() => {});
    }
  });

  chrome.tabs.onRemoved.addListener((removedTabId) => {
    if (sessionState.tabId === removedTabId && sessionState.status !== 'idle') {
      void stopTabCapture();
    }
  });

  chrome.runtime.onMessage.addListener((message: RuntimeMessage, _sender, sendResponse) => {
    if (message.type === 'GET_SESSION_STATE') {
      sendResponse({ state: sessionState });
      return false;
    }

    if (message.type === 'POPUP_START_CAPTURE') {
      startTabCapture(message.tabId, message.tabTitle)
        .then(() => sendResponse({ ok: true, state: sessionState }))
        .catch((err: unknown) =>
          sendResponse({ ok: false, error: err instanceof Error ? err.message : String(err) }),
        );
      return true;
    }

    if (message.type === 'POPUP_STOP_CAPTURE') {
      stopTabCapture()
        .then(() => sendResponse({ ok: true, state: sessionState }))
        .catch(() => sendResponse({ ok: false }));
      return true;
    }

    if (message.type === 'UPDATE_LIVE_CONFIG') {
      if (sessionState.status === 'capturing') {
        chrome.runtime
          .sendMessage({
            type: 'OFFSCREEN_WS_SEND',
            payload: settingsToWsConfig(message.settings),
          } satisfies RuntimeMessage)
          .catch(() => {});
      }
      sendResponse({ ok: true });
      return false;
    }

    if (message.type === 'COMMIT_UTTERANCE') {
      if (sessionState.status === 'capturing') {
        chrome.runtime
          .sendMessage({
            type: 'OFFSCREEN_WS_SEND',
            payload: { type: 'commit' },
          } satisfies RuntimeMessage)
          .catch(() => {});
      }
      sendResponse({ ok: true });
      return false;
    }

    if (message.type === 'CLEAR_SUBTITLES') {
      if (sessionState.status === 'capturing') {
        chrome.runtime
          .sendMessage({
            type: 'OFFSCREEN_WS_SEND',
            payload: { type: 'clear' },
          } satisfies RuntimeMessage)
          .catch(() => {});
      }
      broadcastMessage({ type: 'SUBTITLE_CLEAR' }, sessionState.tabId);
      sendResponse({ ok: true });
      return false;
    }

    if (message.type === 'OFFSCREEN_WS_EVENT') {
      const event = message.event;
      if (event.type === 'ready') {
        void setSessionState({
          wsConnected: true,
          serverStatusText: 'Listening',
          error: null,
        });
      } else if (event.type === 'status') {
        const pct =
          typeof event.progress === 'number'
            ? ` (${Math.round(event.progress * 100)}%)`
            : '';
        void setSessionState({
          serverStatusText: event.message ?? `${formatStatusStage(event.stage)}${pct}`,
        });
      } else if (event.type === 'error') {
        void setSessionState({ error: event.message });
      }

      broadcastMessage({ type: 'SUBTITLE_EVENT', event }, sessionState.tabId);
      return false;
    }

    if (message.type === 'OFFSCREEN_AUDIO_LEVEL') {
      sessionState = { ...sessionState, audioLevel: message.level };
      broadcastMessage({ type: 'SESSION_STATE_UPDATED', state: sessionState }, null);
      return false;
    }

    if (message.type === 'OFFSCREEN_STATE_CHANGE') {
      if (message.ended) {
        const previousTabId = sessionState.tabId;
        void closeOffscreenDocument();
        sessionState = {
          ...INITIAL_SESSION_STATE,
          status: message.error ? 'error' : 'idle',
          error: message.error ?? null,
        };
        updateBadge(sessionState);
        void persistSessionState();
        broadcastMessage({ type: 'SESSION_STATE_UPDATED', state: sessionState }, previousTabId);
      } else {
        void setSessionState({
          wsConnected: message.wsConnected,
          error: message.error ?? null,
        });
      }
      return false;
    }

    return false;
  });
});
