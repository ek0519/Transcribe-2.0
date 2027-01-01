import { useState } from 'preact/hooks';
import { getMessages } from '../../lib/i18n/messages';
import { sanitizeHost } from '../../lib/storage/settings';
import {
  DEFAULT_SERVER_HOST,
  DEFAULT_SERVER_PORT,
  DEFAULT_SETTINGS,
  type ExtensionSettings,
  type STTModelAlias,
  type SubtitleDisplayMode,
  type TranslateModelAlias,
} from '../../types/protocol';

interface SettingsFormProps {
  section: 'language' | 'subtitle';
  settings: ExtensionSettings;
  onChange: (patch: Partial<ExtensionSettings>) => void;
  onRetryConnection: () => void;
}

const SOURCE_LANGUAGES = [
  { value: 'en', label: 'English (en)' },
  { value: 'ja', label: '日本語 (ja)' },
  { value: 'zh', label: '中文 (zh)' },
  { value: 'ko', label: '한국어 (ko)' },
  { value: 'fr', label: 'Français (fr)' },
  { value: 'de', label: 'Deutsch (de)' },
  { value: 'es', label: 'Español (es)' },
  { value: 'auto', label: 'Auto-detect' },
];

const TARGET_LANGUAGES = [
  { value: 'zh-TW', label: '繁體中文 (zh-TW)' },
  { value: 'en', label: 'English (en)' },
  { value: 'ja', label: '日本語 (ja)' },
  { value: 'zh-CN', label: '简体中文 (zh-CN)' },
  { value: 'ko', label: '한국어 (ko)' },
  { value: 'fr', label: 'Français (fr)' },
  { value: 'de', label: 'Deutsch (de)' },
  { value: 'es', label: 'Español (es)' },
];

const FONT_SIZES = [
  { value: 14, label: 'S' },
  { value: 16, label: 'M' },
  { value: 20, label: 'L' },
  { value: 24, label: 'XL' },
];

export function SettingsForm({
  section,
  settings,
  onChange,
  onRetryConnection,
}: SettingsFormProps) {
  const [hostDraft, setHostDraft] = useState(
    settings.serverHost || DEFAULT_SERVER_HOST,
  );
  const [portDraft, setPortDraft] = useState(String(settings.serverPort));
  const t = getMessages(settings.uiLocale);

  const applyServerConnection = () => {
    const validHost = sanitizeHost(hostDraft);
    const parsed = Number(portDraft.trim());
    const validPort =
      Number.isInteger(parsed) && parsed >= 1 && parsed <= 65535
        ? parsed
        : DEFAULT_SERVER_PORT;
    setHostDraft(validHost);
    setPortDraft(String(validPort));
    if (validHost !== settings.serverHost || validPort !== settings.serverPort) {
      onChange({ serverHost: validHost, serverPort: validPort });
      setTimeout(onRetryConnection, 50);
    }
  };

  if (section === 'language') {
    return (
      <section class="card single-col">
        <label class="field">
          <span class="field-label">{t.sourceLanguage}</span>
          <select
            value={settings.sourceLanguage}
            onChange={(e) =>
              onChange({ sourceLanguage: (e.target as HTMLSelectElement).value })
            }
          >
            {SOURCE_LANGUAGES.map((lang) => (
              <option key={lang.value} value={lang.value}>
                {lang.label}
              </option>
            ))}
          </select>
        </label>

        <div class="switch-row">
          <div class="switch-meta">
            <span class="switch-title">{t.translateSwitchTitle}</span>
            <span class="switch-sub">
              {settings.translateEnabled ? t.translateSwitchSubOn : t.translateSwitchSubOff}
            </span>
          </div>
          <button
            type="button"
            class="switch-btn"
            role="switch"
            aria-checked={settings.translateEnabled}
            onClick={() => {
              const nextEnabled = !settings.translateEnabled;
              onChange({
                translateEnabled: nextEnabled,
                sttModel: nextEnabled ? 'nano' : '2b',
                ...(nextEnabled && settings.targetLanguage === 'off'
                  ? { targetLanguage: settings.uiLocale }
                  : {}),
              });
            }}
          >
            <span class="switch-thumb" />
          </button>
        </div>

        {settings.translateEnabled ? (
          <>
            <label class="field">
              <span class="field-label">{t.targetLanguage}</span>
              <select
                value={settings.targetLanguage}
                onChange={(e) =>
                  onChange({ targetLanguage: (e.target as HTMLSelectElement).value })
                }
              >
                {TARGET_LANGUAGES.map((lang) => (
                  <option key={lang.value} value={lang.value}>
                    {lang.label}
                  </option>
                ))}
              </select>
            </label>

            <label class="field">
              <span class="field-label">{t.translateModel}</span>
              <select
                value={settings.translateModel}
                onChange={(e) =>
                  onChange({
                    translateModel: (e.target as HTMLSelectElement)
                      .value as TranslateModelAlias,
                  })
                }
              >
                <option value="0.8b">{t.translateModel08B}</option>
                <option value="2b">{t.translateModel2B}</option>
                <option value="8b">{t.translateModel8B}</option>
              </select>
            </label>
          </>
        ) : (
          <div class="asr-only-badge">{t.asrOnlyBadge}</div>
        )}

        <label class="field">
          <span class="field-label">{t.asrModel}</span>
          <select
            value={settings.sttModel}
            onChange={(e) =>
              onChange({
                sttModel: (e.target as HTMLSelectElement).value as STTModelAlias,
              })
            }
          >
            <option value="nano">{t.modelNano}</option>
            <option value="2b">{t.model2B}</option>
            <option value="tinyasr">{t.modelTinyASR}</option>
          </select>
        </label>

        <label class="checkbox-label">
          <input
            type="checkbox"
            checked={settings.traditionalChinese}
            onChange={(e) =>
              onChange({ traditionalChinese: (e.target as HTMLInputElement).checked })
            }
          />
          <span>{t.traditionalChinese}</span>
        </label>
      </section>
    );
  }

  return (
    <section class="card single-col">
      <label class="field">
        <span class="field-label">{t.subtitleMode}</span>
        <select
          value={settings.displayMode}
          onChange={(e) =>
            onChange({
              displayMode: (e.target as HTMLSelectElement).value as SubtitleDisplayMode,
            })
          }
        >
          <option value="bilingual">{t.modeBilingual}</option>
          <option value="translated-only">{t.modeTranslatedOnly}</option>
        </select>
      </label>

      <div class="field">
        <span class="field-label">{t.fontSize}</span>
        <div class="segmented">
          {FONT_SIZES.map((preset) => (
            <button
              key={preset.value}
              type="button"
              class={`seg-btn ${settings.fontSize === preset.value ? 'active' : ''}`}
              onClick={() => onChange({ fontSize: preset.value })}
            >
              {preset.label}
            </button>
          ))}
        </div>
      </div>

      <div class="field">
        <div class="color-header">
          <span class="field-label">{t.subtitleBgColor} / {t.sourceTextColor} / {t.translatedTextColor}</span>
          <button
            type="button"
            class="link-btn"
            onClick={() =>
              onChange({
                subtitleBgColor: DEFAULT_SETTINGS.subtitleBgColor,
                sourceTextColor: DEFAULT_SETTINGS.sourceTextColor,
                translatedTextColor: DEFAULT_SETTINGS.translatedTextColor,
              })
            }
          >
            {t.resetColors}
          </button>
        </div>
        <div class="color-grid">
          <label class="color-item">
            <input
              type="color"
              class="color-input"
              value={settings.subtitleBgColor}
              onInput={(e) =>
                onChange({ subtitleBgColor: (e.target as HTMLInputElement).value })
              }
            />
            <span class="color-name">{t.subtitleBgColor}</span>
          </label>
          <label class="color-item">
            <input
              type="color"
              class="color-input"
              value={settings.sourceTextColor}
              onInput={(e) =>
                onChange({ sourceTextColor: (e.target as HTMLInputElement).value })
              }
            />
            <span class="color-name">{t.sourceTextColor}</span>
          </label>
          <label class="color-item">
            <input
              type="color"
              class="color-input"
              value={settings.translatedTextColor}
              onInput={(e) =>
                onChange({ translatedTextColor: (e.target as HTMLInputElement).value })
              }
            />
            <span class="color-name">{t.translatedTextColor}</span>
          </label>
        </div>
      </div>

      <label class="checkbox-label">
        <input
          type="checkbox"
          checked={settings.overlayVisible}
          onChange={(e) =>
            onChange({ overlayVisible: (e.target as HTMLInputElement).checked })
          }
        />
        <span>{t.showOverlay}</span>
      </label>

      <div class="advanced-wrap">
        <div class="card-header">
          <span class="field-label">{t.vadTitle}</span>
          <button
            type="button"
            class="link-btn"
            onClick={() =>
              onChange({
                vadSilenceSeconds: DEFAULT_SETTINGS.vadSilenceSeconds,
                vadMaxSeconds: DEFAULT_SETTINGS.vadMaxSeconds,
                vadRmsThreshold: DEFAULT_SETTINGS.vadRmsThreshold,
              })
            }
          >
            {t.vadReset}
          </button>
        </div>

        <label class="field">
          <span class="field-label">{t.vadSilence}</span>
          <input
            type="number"
            step="0.05"
            min={0.2}
            max={3.0}
            value={settings.vadSilenceSeconds}
            onChange={(e) =>
              onChange({
                vadSilenceSeconds: Number((e.target as HTMLInputElement).value),
              })
            }
          />
        </label>

        <label class="field">
          <span class="field-label">{t.vadMax}</span>
          <input
            type="number"
            step="1"
            min={3}
            max={30}
            value={settings.vadMaxSeconds}
            onChange={(e) =>
              onChange({
                vadMaxSeconds: Number((e.target as HTMLInputElement).value),
              })
            }
          />
        </label>

        <label class="field">
          <span class="field-label">{t.vadRms}</span>
          <input
            type="number"
            step="0.002"
            min={0.002}
            max={0.1}
            value={settings.vadRmsThreshold}
            onChange={(e) =>
              onChange({
                vadRmsThreshold: Number((e.target as HTMLInputElement).value),
              })
            }
          />
        </label>

        <label class="field port-field">
          <span class="field-label">{t.serverHost}</span>
          <input
            type="text"
            placeholder={DEFAULT_SERVER_HOST}
            value={hostDraft}
            onInput={(e) => setHostDraft((e.target as HTMLInputElement).value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') applyServerConnection();
            }}
          />
        </label>

        <label class="field port-field">
          <span class="field-label">{t.serverPort}</span>
          <div class="port-input-group">
            <input
              type="number"
              min={1}
              max={65535}
              value={portDraft}
              onInput={(e) => setPortDraft((e.target as HTMLInputElement).value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') applyServerConnection();
              }}
            />
            <button
              type="button"
              class="btn btn-sm btn-secondary"
              onClick={applyServerConnection}
            >
              {t.apply}
            </button>
          </div>
        </label>
      </div>
    </section>
  );
}
