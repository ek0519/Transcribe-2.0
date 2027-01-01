import { useCallback, useEffect, useRef, useState } from 'preact/hooks';
import { SettingsForm } from '../../components/popup/SettingsForm';
import {
  checkHealth,
  ServerUnreachableError,
  type HealthResponse,
} from '../../lib/api/client';
import { getMessages, type UILocale } from '../../lib/i18n/messages';
import { loadSettings, saveSettings } from '../../lib/storage/settings';
import {
  CopyIcon,
  SplitLayoutIcon,
  StackedLayoutIcon,
} from '../../components/subtitles/SubtitleIcons';
import {
  copyToClipboard,
  formatBilingualAll,
  formatSegmentText,
  formatSourceAll,
  formatTranslatedAll,
} from '../../lib/subtitles/copy';
import {
  applySubtitleEvent,
  INITIAL_SUBTITLE_STATE,
  type SubtitleState,
} from '../../lib/subtitles/store';
import {
  DEFAULT_SETTINGS,
  INITIAL_SESSION_STATE,
  type CaptureSessionState,
  type ExtensionSettings,
  type RuntimeMessage,
  type STTModelAlias,
  type SubtitleItem,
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
  const [subtitles, setSubtitles] = useState<SubtitleState>(INITIAL_SUBTITLE_STATE);
  const [drawerOpen, setDrawerOpen] = useState(true);
  const [autoCenter, setAutoCenter] = useState(true);
  const [bottomSlack, setBottomSlack] = useState(80);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const copyTimerRef = useRef<number | null>(null);
  const subFeedRef = useRef<HTMLDivElement | null>(null);
  const heroRef = useRef<HTMLDivElement | null>(null);

  const handleCopy = useCallback(async (text: string, key: string) => {
    const ok = await copyToClipboard(text);
    if (!ok) return;
    setCopiedId(key);
    if (copyTimerRef.current !== null) {
      window.clearTimeout(copyTimerRef.current);
    }
    copyTimerRef.current = window.setTimeout(() => {
      setCopiedId(null);
    }, 1400);
  }, []);

  const refreshServer = useCallback(async (port: number, host?: string) => {
    try {
      const healthRes = await checkHealth(port, host);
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
      void refreshServer(loaded.serverPort, loaded.serverHost);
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
      } else if (message.type === 'SUBTITLE_EVENT') {
        setSubtitles((prev) => applySubtitleEvent(prev, message.event));
      } else if (message.type === 'SUBTITLE_CLEAR') {
        setSubtitles(INITIAL_SUBTITLE_STATE);
      }
    };
    const onStorageChange = () => {
      void loadSettings().then((loaded) => setSettings(loaded));
    };
    chrome.runtime.onMessage.addListener(onMessage);
    chrome.storage.onChanged.addListener(onStorageChange);
    return () => {
      chrome.tabs.onActivated.removeListener(onTabActivated);
      chrome.tabs.onUpdated.removeListener(onTabUpdated);
      chrome.runtime.onMessage.removeListener(onMessage);
      chrome.storage.onChanged.removeListener(onStorageChange);
    };
  }, [refreshServer]);

  const centerHero = useCallback(() => {
    const container = subFeedRef.current;
    const hero = heroRef.current;
    if (!container || !hero) return;
    const slack = Math.max(
      12,
      Math.floor((container.clientHeight - hero.clientHeight) / 2),
    );
    setBottomSlack((prev) => (prev === slack ? prev : slack));
    const target =
      hero.offsetTop - container.clientHeight / 2 + hero.clientHeight / 2;
    container.scrollTop = Math.max(0, target);
  }, []);

  useEffect(() => {
    if (!settings.overlayVisible && autoCenter) {
      requestAnimationFrame(centerHero);
    }
  }, [
    settings.overlayVisible,
    autoCenter,
    drawerOpen,
    settings.fontSize,
    subtitles.finals,
    subtitles.partial,
    centerHero,
  ]);

  useEffect(() => {
    const container = subFeedRef.current;
    if (settings.overlayVisible || !container || typeof ResizeObserver === 'undefined') {
      return;
    }
    const observer = new ResizeObserver(() => {
      if (autoCenter) {
        centerHero();
      }
    });
    observer.observe(container);
    return () => observer.disconnect();
  }, [settings.overlayVisible, autoCenter, centerHero]);

  const handleStartCapture = useCallback(async () => {
    if (!activeTab?.id || actionBusy) return;
    setActionBusy(true);
    try {
      if (!settings.overlayVisible) {
        const next = await saveSettings({ overlayVisible: true });
        setSettings(next);
      }
      await chrome.runtime.sendMessage({
        type: 'POPUP_START_CAPTURE',
        tabId: activeTab.id,
        tabTitle: activeTab.title,
      } satisfies RuntimeMessage);
    } finally {
      setActionBusy(false);
    }
  }, [activeTab, actionBusy, settings.overlayVisible]);

  const handleStopCapture = async () => {
    if (actionBusy) return;
    setActionBusy(true);
    try {
      await chrome.runtime.sendMessage({
        type: 'POPUP_STOP_CAPTURE',
      } satisfies RuntimeMessage);
      void refreshServer(settings.serverPort, settings.serverHost);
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

  const allSubtitleItems = subtitles.partial
    ? [...subtitles.finals, subtitles.partial]
    : subtitles.finals;
  const effectiveLayout = settings.translateEnabled ? settings.subtitleLayout : 'stacked';

  const renderSubtitleItem = (item: SubtitleItem, isHero: boolean) => {
    const showSource =
      !settings.translateEnabled ||
      settings.displayMode !== 'translated-only' ||
      !item.translatedText;
    const showTranslated =
      settings.translateEnabled && Boolean(item.translatedText);
    const isSplit =
      effectiveLayout === 'split' && showSource && showTranslated;
    const enSize = isHero ? settings.fontSize + 2 : Math.max(14, settings.fontSize);
    const zhSize = isHero
      ? Math.max(16, settings.fontSize)
      : Math.max(14, settings.fontSize - 2);
    const isCopied = copiedId === item.id;

    return (
      <div
        key={item.id}
        ref={isHero ? heroRef : undefined}
        class={`sp-sub-item ${isHero ? 'sp-sub-hero' : 'sp-sub-history'} ${
          isSplit ? 'sp-sub-split' : 'sp-sub-stacked'
        }`}
      >
        {showSource && (
          <div
            class="sp-sub-en"
            style={{ fontSize: `${enSize}px`, color: settings.sourceTextColor }}
          >
            {item.sourceText}
            {!item.isFinal && <span class="sp-caret" />}
          </div>
        )}
        {showTranslated && (
          <div
            class="sp-sub-zh"
            style={{ fontSize: `${zhSize}px`, color: settings.translatedTextColor }}
          >
            {item.translatedText}
          </div>
        )}
        <button
          type="button"
          class={`sp-row-copy ${isCopied ? 'copied' : ''}`}
          title={t.copySegmentTitle}
          onClick={() => void handleCopy(formatSegmentText(item), item.id)}
        >
          <CopyIcon />
          {isCopied && <span>{t.copiedLabel}</span>}
        </button>
      </div>
    );
  };

  const renderTabsAndContent = () => (
    <>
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
              <option value="tinyasr">{t.modelTinyASR}</option>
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
          onRetryConnection={() =>
            void refreshServer(settings.serverPort, settings.serverHost)
          }
        />
      )}

      {panelTab === 'subtitle' && (
        <SettingsForm
          section="subtitle"
          settings={settings}
          onChange={(patch) => void handleSettingsChange(patch)}
          onRetryConnection={() =>
            void refreshServer(settings.serverPort, settings.serverHost)
          }
        />
      )}
    </>
  );

  const hasSubtitles = subtitles.finals.length > 0 || subtitles.partial !== null;

  return (
    <div class={`popup-root ${!settings.overlayVisible ? 'split-mode' : ''}`}>
      <header class="popup-header">
        <div class="brand">
          <span class="brand-dot" data-online={String(Boolean(serverOnline))} />
          <div>
            <h1 class="brand-title">Transcribe 2.0</h1>
            <p class="brand-subtitle">
              {settings.serverHost}:{settings.serverPort}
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
            onClick={() =>
              void refreshServer(settings.serverPort, settings.serverHost)
            }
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
              onClick={() =>
                void refreshServer(settings.serverPort, settings.serverHost)
              }
            >
              {t.retry}
            </button>
          </div>
          <p class="card-copy">
            {serverError ?? t.serverOfflineCopy(settings.serverPort, settings.serverHost)}
          </p>
        </section>
      )}

      {!settings.overlayVisible ? (
        <>
          <div class="sp-settings-drawer">
            <button
              type="button"
              class="drawer-toggle"
              onClick={() => setDrawerOpen((prev) => !prev)}
            >
              <span>⚙ {t.settingsDrawerTitle}</span>
              <span>{drawerOpen ? t.collapseSettings : t.expandSettings}</span>
            </button>
            {drawerOpen && <div class="drawer-body">{renderTabsAndContent()}</div>}
          </div>

          <section
            class="sp-split-feed"
            style={{ background: settings.subtitleBgColor }}
            aria-live="polite"
          >
            <div class="sp-split-head">
              <span class="sp-split-title">● {t.sidepanelSubtitlesTitle}</span>
              <div class="sp-head-actions">
                <div class="sp-icon-seg" role="group">
                  <button
                    type="button"
                    class={`sp-icon-btn ${effectiveLayout === 'stacked' ? 'active' : ''}`}
                    title={t.layoutStackedTitle}
                    onClick={() =>
                      void handleSettingsChange({ subtitleLayout: 'stacked' })
                    }
                  >
                    <StackedLayoutIcon />
                  </button>
                  <button
                    type="button"
                    class={`sp-icon-btn ${effectiveLayout === 'split' ? 'active' : ''}`}
                    disabled={!settings.translateEnabled}
                    title={
                      settings.translateEnabled
                        ? t.layoutSplitTitle
                        : t.splitDisabledTitle
                    }
                    onClick={() => {
                      if (!settings.translateEnabled) return;
                      void handleSettingsChange({ subtitleLayout: 'split' });
                    }}
                  >
                    <SplitLayoutIcon />
                  </button>
                </div>
                {hasSubtitles && (
                  <button
                    type="button"
                    class={`sp-copy-pill ${copiedId === 'all' ? 'copied' : ''}`}
                    onClick={() =>
                      void handleCopy(formatBilingualAll(allSubtitleItems), 'all')
                    }
                  >
                    <CopyIcon />
                    <span>{copiedId === 'all' ? t.copiedLabel : t.copyAllBilingual}</span>
                  </button>
                )}
                <button
                  type="button"
                  class="restore-btn"
                  onClick={() => void handleSettingsChange({ overlayVisible: true })}
                >
                  {t.restoreOverlayBtn}
                </button>
              </div>
            </div>
            {effectiveLayout === 'split' &&
              settings.displayMode === 'bilingual' && (
                <div class="sp-col-headers">
                  <div class="sp-col-head-cell">
                    <span>{t.sourceColLabel}</span>
                    {hasSubtitles && (
                      <button
                        type="button"
                        class={`sp-copy-pill ${copiedId === 'all-en' ? 'copied' : ''}`}
                        onClick={() =>
                          void handleCopy(formatSourceAll(allSubtitleItems), 'all-en')
                        }
                      >
                        <CopyIcon />
                        <span>
                          {copiedId === 'all-en' ? t.copiedLabel : t.copyAllSource}
                        </span>
                      </button>
                    )}
                  </div>
                  <div class="sp-col-head-cell">
                    <span>{t.translatedColLabel}</span>
                    {hasSubtitles && (
                      <button
                        type="button"
                        class={`sp-copy-pill ${copiedId === 'all-zh' ? 'copied' : ''}`}
                        onClick={() =>
                          void handleCopy(
                            formatTranslatedAll(allSubtitleItems),
                            'all-zh',
                          )
                        }
                      >
                        <CopyIcon />
                        <span>
                          {copiedId === 'all-zh' ? t.copiedLabel : t.copyAllTranslated}
                        </span>
                      </button>
                    )}
                  </div>
                </div>
              )}
            <div
              class="sp-split-scroll"
              ref={subFeedRef}
              onScroll={() => {
                const container = subFeedRef.current;
                const hero = heroRef.current;
                if (!container || !hero) return;
                const heroCenter = hero.offsetTop + hero.clientHeight / 2;
                const viewCenter = container.scrollTop + container.clientHeight / 2;
                const nearCenter = Math.abs(heroCenter - viewCenter) <= 36;
                if (nearCenter !== autoCenter) {
                  setAutoCenter(nearCenter);
                }
              }}
            >
              {!hasSubtitles ? (
                <p class="sp-sub-empty">{t.noSubtitlesYet}</p>
              ) : (
                <>
                  <div class="sp-top-spacer" />
                  {subtitles.finals.map((item, idx) =>
                    renderSubtitleItem(
                      item,
                      !subtitles.partial && idx === subtitles.finals.length - 1,
                    ),
                  )}
                  {subtitles.partial && renderSubtitleItem(subtitles.partial, true)}
                  <div style={{ flex: `0 0 ${bottomSlack}px` }} />
                </>
              )}
            </div>
            <div class="sp-feed-controls">
              {!autoCenter && hasSubtitles && (
                <button
                  type="button"
                  class="sp-jump-latest"
                  onClick={() => {
                    setAutoCenter(true);
                    centerHero();
                  }}
                >
                  ↓
                </button>
              )}
              <div class="sp-font-pill" role="group" aria-label={t.fontSize}>
                <button
                  type="button"
                  class="sp-font-btn"
                  onClick={() =>
                    void handleSettingsChange({
                      fontSize: Math.max(12, settings.fontSize - 2),
                    })
                  }
                >
                  A-
                </button>
                <span class="sp-font-val">{settings.fontSize}</span>
                <button
                  type="button"
                  class="sp-font-btn"
                  onClick={() =>
                    void handleSettingsChange({
                      fontSize: Math.min(32, settings.fontSize + 2),
                    })
                  }
                >
                  A+
                </button>
              </div>
            </div>
          </section>
        </>
      ) : (
        renderTabsAndContent()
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
