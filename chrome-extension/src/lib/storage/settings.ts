import {
  DEFAULT_SERVER_HOST,
  DEFAULT_SERVER_PORT,
  DEFAULT_SETTINGS,
  type ExtensionSettings,
  type WSClientConfigMessage,
} from '../../types/protocol';
import { detectDefaultLocale, type UILocale } from '../i18n/messages';
import { MIN_OVERLAY_HEIGHT, MIN_OVERLAY_WIDTH } from '../subtitles/resize';

const STORAGE_KEY = 'transcribe20Settings';

export function sanitizeHost(host: unknown): string {
  if (typeof host !== 'string') return DEFAULT_SERVER_HOST;
  const cleaned = host
    .trim()
    .replace(/^https?:\/\//i, '')
    .replace(/^wss?:\/\//i, '')
    .replace(/\/.*$/, '');
  return cleaned || DEFAULT_SERVER_HOST;
}

export function sanitizePort(port: unknown): number {
  const num = typeof port === 'number' ? port : Number(port);
  if (!Number.isInteger(num) || num < 1 || num > 65535) {
    return DEFAULT_SERVER_PORT;
  }
  return num;
}

export function sanitizeOverlayDimension(
  value: unknown,
  minValue: number,
): number | null {
  if (value === null || value === undefined) return null;
  const num = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(num) || num <= 0) return null;
  return Math.min(4096, Math.max(minValue, Math.round(num)));
}

function clampNumber(value: unknown, min: number, max: number, fallback: number): number {
  const num = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(num)) return fallback;
  return Math.min(max, Math.max(min, num));
}

export function sanitizeLocale(value: unknown): UILocale {
  if (value === 'en' || value === 'zh-TW' || value === 'ja') return value;
  return detectDefaultLocale();
}

export function sanitizeHexColor(value: unknown, fallback: string): string {
  if (typeof value === 'string' && /^#[0-9a-fA-F]{6}$/.test(value.trim())) {
    return value.trim().toLowerCase();
  }
  return fallback;
}

export function normalizeSettings(
  raw: Partial<ExtensionSettings> | undefined | null,
): ExtensionSettings {
  const uiLocale = sanitizeLocale(raw?.uiLocale);
  const inferredTranslateEnabled =
    typeof raw?.translateEnabled === 'boolean'
      ? raw.translateEnabled
      : raw?.targetLanguage !== 'off';
  const merged: ExtensionSettings = {
    ...DEFAULT_SETTINGS,
    ...(raw ?? {}),
    uiLocale,
    translateEnabled: inferredTranslateEnabled,
    targetLanguage: raw?.targetLanguage ?? uiLocale,
  };
  merged.serverHost = sanitizeHost(merged.serverHost);
  merged.serverPort = sanitizePort(merged.serverPort);
  merged.translateModel =
    merged.translateModel === '2b' || merged.translateModel === '8b'
      ? merged.translateModel
      : '0.8b';
  merged.fontSize = Math.min(36, Math.max(12, Number(merged.fontSize) || 16));
  merged.subtitleBgColor = sanitizeHexColor(
    merged.subtitleBgColor,
    DEFAULT_SETTINGS.subtitleBgColor,
  );
  merged.subtitleLayout =
    merged.subtitleLayout === 'split' ? 'split' : 'stacked';
  merged.sourceTextColor = sanitizeHexColor(
    merged.sourceTextColor,
    DEFAULT_SETTINGS.sourceTextColor,
  );
  merged.translatedTextColor = sanitizeHexColor(
    merged.translatedTextColor,
    DEFAULT_SETTINGS.translatedTextColor,
  );
  merged.overlayWidth = sanitizeOverlayDimension(merged.overlayWidth, MIN_OVERLAY_WIDTH);
  merged.overlayHeight = sanitizeOverlayDimension(merged.overlayHeight, MIN_OVERLAY_HEIGHT);
  merged.vadSilenceSeconds = Number(
    clampNumber(merged.vadSilenceSeconds, 0.2, 3.0, DEFAULT_SETTINGS.vadSilenceSeconds).toFixed(2),
  );
  merged.vadMaxSeconds = Number(
    clampNumber(merged.vadMaxSeconds, 3, 30, DEFAULT_SETTINGS.vadMaxSeconds).toFixed(1),
  );
  merged.vadRmsThreshold = Number(
    clampNumber(merged.vadRmsThreshold, 0.002, 0.1, DEFAULT_SETTINGS.vadRmsThreshold).toFixed(3),
  );
  return merged;
}

export function settingsToWsConfig(settings: ExtensionSettings): WSClientConfigMessage {
  const translateTo =
    !settings.translateEnabled ||
    !settings.targetLanguage ||
    settings.targetLanguage === 'off'
      ? null
      : settings.targetLanguage;

  return {
    type: 'config',
    model: settings.sttModel,
    language: settings.sourceLanguage,
    traditional_chinese: settings.traditionalChinese,
    translate_to: translateTo,
    translate_model: settings.translateModel,
    vad_silence_s: settings.vadSilenceSeconds,
    vad_max_s: settings.vadMaxSeconds,
    vad_rms_threshold: settings.vadRmsThreshold,
  };
}

export async function loadSettings(): Promise<ExtensionSettings> {
  const result = await chrome.storage.local.get(STORAGE_KEY);
  return normalizeSettings(result[STORAGE_KEY] as Partial<ExtensionSettings> | undefined);
}

export async function saveSettings(
  partial: Partial<ExtensionSettings>,
): Promise<ExtensionSettings> {
  const current = await loadSettings();
  const next = normalizeSettings({ ...current, ...partial });
  await chrome.storage.local.set({ [STORAGE_KEY]: next });
  return next;
}

export function subscribeSettings(
  callback: (settings: ExtensionSettings) => void,
): () => void {
  const listener = (
    changes: { [key: string]: chrome.storage.StorageChange },
    areaName: string,
  ) => {
    if (areaName !== 'local' || !changes[STORAGE_KEY]) return;
    callback(
      normalizeSettings(changes[STORAGE_KEY].newValue as Partial<ExtensionSettings> | undefined),
    );
  };
  chrome.storage.onChanged.addListener(listener);
  return () => chrome.storage.onChanged.removeListener(listener);
}
