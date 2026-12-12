import { useCallback, useEffect, useState } from 'preact/hooks';
import { SettingsForm } from '../../components/popup/SettingsForm';
import {
  checkHealth,
  ServerUnreachableError,
  type HealthResponse,
} from '../../lib/api/client';
import { getMessages, type UILocale } from '../../lib/i18n/messages';
import { loadSettings, saveSettings } from '../../lib/storage/settings';
import {
  DEFAULT_SETTINGS,
  INITIAL_SESSION_STATE,
  type CaptureSessionState,
  type ExtensionSettings,
  type RuntimeMessage,
  type STTModelAlias,
} from '../../types/protocol';

interface ActiveTabInfo {
  id: number;
  title: string;
  url: string;
  capturable: boolean;
}

const LOCALE_FLAGS: Array<{ locale: UILocale; flag: string; label: string }> = [
  { locale: 'zh-TW', flag: '🇹🇼', label: '繁體中文' },
  { locale: 'en', flag: '🇺🇸', label: 'English' },
  { locale: 'ja', flag: '🇯🇵', label: '日本語' },
];

type PanelTab = 'capture' | 'language' | 'subtitle';

function isCapturableUrl(url: string | undefined): boolean {
  if (!url) return false;
  return url.startsWith('http://') || url.startsWith('https://');
}

export function App() {
  const [settings, setSettings] = useState<ExtensionSettings>(DEFAULT_SETTINGS);
  const [session, setSession] = useState<CaptureSessionState>(INITIAL_SESSION_STATE);
  const [activeTab, setActiveTab] = useState<ActiveTabInfo | null>(null);

  const [serverOnline, setServerOnline] = useState<boolean | null>(null);
  const [health, setHealth] = useState<HealthResponse | null>(null);
  const [serverError, setServerError] = useState<string | null>(null);
  const [actionBusy, setActionBusy] = useState(false);
  const [panelTab, setPanelTab] = useState<PanelTab>('capture');

  const refreshServer = useCallback(async (port: number) => {
    try {
      const healthRes = await checkHealth(port);
      setHealth(healthRes);
      setServerOnline(healthRes.status === 'ok');
      setServerError(null);
    } catch (err) {
      setHealth(null);
      setServerOnline(false);
      if (err instanceof ServerUnreachableError) {
        setServerError(err.message);
      } else {
        setServerError(err instanceof Error ? err.message : 'Unable to reach Transcribe 2.0.');
      }
    }
  }, []);

  useEffect(() => {
    void loadSettings().then((loaded) => {
      setSettings(loaded);
      void refreshServer(loaded.serverPort);
    });

    const refreshActiveTab = () => {
      chrome.tabs.query({ active: true, currentWindow: true }).then((tabs) => {
        const tab = tabs[0];
        if (tab?.id) {
          setActiveTab({
            id: tab.id,
            title: tab.title ?? 'Current Tab',
            url: tab.url ?? '',
            capturable: isCapturableUrl(tab.url),
          });
        }
      });
    };

    refreshActiveTab();

    const onTabActivated = () => refreshActiveTab();
    const onTabUpdated = (_tabId: number, changeInfo: { url?: string; status?: string }) => {
      if (changeInfo.url || changeInfo.status === 'complete') {
        refreshActiveTab();
      }
    };
    chrome.tabs.onActivated.addListener(onTabActivated);
    chrome.tabs.onUpdated.addListener(onTabUpdated);

    chrome.runtime
      .sendMessage({ type: 'GET_SESSION_STATE' } satisfies RuntimeMessage)
      .then((res: { state?: CaptureSessionState } | undefined) => {
        if (res?.state) setSession(res.state);
      })
      .catch(() => {});

    const onMessage = (message: RuntimeMessage) => {
      if (message.type === 'SESSION_STATE_UPDATED') {
        setSession(message.state);
      }
    };
    chrome.runtime.onMessage.addListener(onMessage);
    return () => {
      chrome.tabs.onActivated.removeListener(onTabActivated);
      chrome.tabs.onUpdated.removeListener(onTabUpdated);
      chrome.runtime.onMessage.removeListener(onMessage);
    };
  }, [refreshServer]);

  const handleStartCapture = useCallback(async () => {
    if (!activeTab?.id || actionBusy) return;
    setActionBusy(true);
    try {
      await chrome.runtime.sendMessage({
        type: 'POPUP_START_CAPTURE',
        tabId: activeTab.id,
        tabTitle: activeTab.title,
      } satisfies RuntimeMessage);
    } finally {
      setActionBusy(false);
    }
  }, [activeTab, actionBusy]);

  const handleStopCapture = async () => {
    if (actionBusy) return;
    setActionBusy(true);
    try {
      await chrome.runtime.sendMessage({
        type: 'POPUP_STOP_CAPTURE',
      } satisfies RuntimeMessage);
      void refreshServer(settings.serverPort);
    } finally {
      setActionBusy(false);
    }
  };

  const handleSettingsChange = async (patch: Partial<ExtensionSettings>) => {
    const next = await saveSettings(patch);
    setSettings(next);
    if (session.status === 'capturing') {
      chrome.runtime
        .sendMessage({
          type: 'UPDATE_LIVE_CONFIG',
          settings: next,
        } satisfies RuntimeMessage)
        .catch(() => {});
    }
  };

  const isCapturing = session.status === 'capturing' || session.status === 'starting';
  const canStart =
    Boolean(serverOnline) &&
    Boolean(activeTab?.id) &&
    !actionBusy &&
    !isCapturing;
  const t = getMessages(settings.uiLocale);

  return (
    <div class="popup-root">
      <header class="popup-header">
        <div class="brand">
          <span class="brand-dot" data-online={String(Boolean(serverOnline))} />
          <div>
            <h1 class="brand-title">Transcribe 2.0</h1>
            <p class="brand-subtitle">
              127.0.0.1:{settings.serverPort}
              {health?.active_model ? ` · ${health.active_model.split('/').pop()}` : ''}
            </p>
          </div>
        </div>
        <div class="header-actions">
          <div class="lang-pill" role="group" aria-label={t.uiLanguage}>
            {LOCALE_FLAGS.map((item) => (
              <button
                key={item.locale}
                type="button"
                class={`lang-pill-btn ${settings.uiLocale === item.locale ? 'active' : ''}`}
                title={item.label}
                aria-label={item.label}
                onClick={() => {
                  const patch: Partial<ExtensionSettings> = { uiLocale: item.locale };
                  if (settings.targetLanguage === settings.uiLocale) {
                    patch.targetLanguage = item.locale;
                  }
                  void handleSettingsChange(patch);
                }}
              >
                {item.flag}
              </button>
            ))}
          </div>
          <button
            type="button"
            class="btn btn-sm btn-ghost"
            onClick={() => void refreshServer(settings.serverPort)}
            title={t.refresh}
          >
            ↻
          </button>
        </div>
      </header>

      {serverOnline === false && (
        <section class="card card-error">
          <div class="card-header">
            <span class="card-title">{t.serverOfflineTitle}</span>
            <button
              type="button"
              class="btn btn-sm btn-secondary"
              onClick={() => void refreshServer(settings.serverPort)}
            >
              {t.retry}
            </button>
          </div>
          <p class="card-copy">
            {serverError ?? t.serverOfflineCopy(settings.serverPort)}
          </p>
        </section>
      )}

      <nav class="panel-tabs" role="tablist">
        <button
          type="button"
          class={`panel-tab ${panelTab === 'capture' ? 'active' : ''}`}
          onClick={() => setPanelTab('capture')}
        >
          {t.tabCapture}
        </button>
        <button
          type="button"
          class={`panel-tab ${panelTab === 'language' ? 'active' : ''}`}
          onClick={() => setPanelTab('language')}
        >
          {t.tabLanguage}
        </button>
        <button
          type="button"
          class={`panel-tab ${panelTab === 'subtitle' ? 'active' : ''}`}
          onClick={() => setPanelTab('subtitle')}
        >
          {t.tabSubtitle}
        </button>
      </nav>

      {panelTab === 'capture' && (
        <section class="card capture-card">
          <div class="tab-info">
            <span class="tab-label">{t.activeTabLabel}</span>
            <span class="tab-title" title={activeTab?.title ?? ''}>
              {activeTab?.title ?? t.noActiveTab}
            </span>
          </div>

          {activeTab && !activeTab.capturable && (
            <p class="hint-warn">{t.httpHint}</p>
          )}

          {session.error && <p class="hint-error">{session.error}</p>}

          <label class="field">
            <span class="field-label">{t.asrModel}</span>
            <select
              value={settings.sttModel}
              onChange={(e) =>
                void handleSettingsChange({
                  sttModel: (e.target as HTMLSelectElement).value as STTModelAlias,
                })
              }
            >
              <option value="nano">{t.modelNano}</option>
              <option value="2b">{t.model2B}</option>
            </select>
          </label>

          {isCapturing && (
            <div class="live-meter-row">
              <span class="live-status">
                {session.wsConnected ? t.liveStatus : t.connectingStatus}
                {session.serverStatusText ? ` · ${session.serverStatusText}` : ''}
              </span>
              <div class="meter-track">
                <div
                  class="meter-fill"
                  style={{
                    width: `${Math.min(100, Math.round(session.audioLevel * 400))}%`,
                  }}
                />
              </div>
            </div>
          )}

          <div class="capture-actions">
            {!isCapturing ? (
              <button
                type="button"
                class="btn btn-primary btn-full"
                disabled={!canStart}
                onClick={() => void handleStartCapture()}
              >
                {actionBusy ? t.startingBtn : t.startBtn}
              </button>
            ) : (
              <>
                <button
                  type="button"
                  class="btn btn-danger btn-flex"
                  disabled={actionBusy}
                  onClick={() => void handleStopCapture()}
                >
                  {t.stopBtn}
                </button>
                <button
                  type="button"
                  class="btn btn-secondary"
                  onClick={() =>
                    void chrome.runtime.sendMessage({
                      type: 'CLEAR_SUBTITLES',
                    } satisfies RuntimeMessage)
                  }
                >
                  {t.clearBtn}
                </button>
              </>
            )}
          </div>
        </section>
      )}

      {panelTab === 'language' && (
        <SettingsForm
          section="language"
          settings={settings}
          onChange={(patch) => void handleSettingsChange(patch)}
          onRetryConnection={() => void refreshServer(settings.serverPort)}
        />
      )}

      {panelTab === 'subtitle' && (
        <SettingsForm
          section="subtitle"
          settings={settings}
          onChange={(patch) => void handleSettingsChange(patch)}
          onRetryConnection={() => void refreshServer(settings.serverPort)}
        />
      )}

      <div class="panel-footer">
        <button
          type="button"
          class="btn btn-sm btn-ghost"
          onClick={() => window.close()}
          title={t.closePanelTitle}
        >
          {t.closePanel}
        </button>
      </div>
    </div>
  );
}
