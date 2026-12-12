import { describe, expect, it } from 'vitest';
import {
  normalizeSettings,
  sanitizePort,
  settingsToWsConfig,
} from '../src/lib/storage/settings';
import { DEFAULT_SERVER_PORT, DEFAULT_SETTINGS } from '../src/types/protocol';

describe('settings helpers', () => {
  it('sanitizes invalid ports to 8000', () => {
    expect(sanitizePort(8000)).toBe(8000);
    expect(sanitizePort('9000')).toBe(9000);
    expect(sanitizePort(0)).toBe(DEFAULT_SERVER_PORT);
    expect(sanitizePort(99999)).toBe(DEFAULT_SERVER_PORT);
    expect(sanitizePort('abc')).toBe(DEFAULT_SERVER_PORT);
  });

  it('clamps fontSize, sanitizes overlay dimensions, and preserves defaults', () => {
    const s = normalizeSettings({
      fontSize: 100,
      serverPort: -1,
      overlayWidth: 120,
      overlayHeight: -50,
    });
    expect(s.fontSize).toBe(36);
    expect(s.serverPort).toBe(8000);
    expect(s.sourceLanguage).toBe(DEFAULT_SETTINGS.sourceLanguage);
    expect(s.overlayWidth).toBe(320);
    expect(s.overlayHeight).toBeNull();

    const s2 = normalizeSettings({ overlayWidth: 640.6, overlayHeight: 300.2 });
    expect(s2.overlayWidth).toBe(641);
    expect(s2.overlayHeight).toBe(300);
  });

  it('maps ExtensionSettings to Transcribe 2.0 WSClientConfigMessage', () => {
    expect(
      settingsToWsConfig({
        ...DEFAULT_SETTINGS,
        uiLocale: 'zh-TW',
        targetLanguage: 'zh-TW',
      }),
    ).toEqual({
      type: 'config',
      model: 'nano',
      language: 'en',
      traditional_chinese: true,
      translate_to: 'zh-TW',
      translate_model: '0.8b',
      vad_silence_s: 0.75,
      vad_max_s: 15,
      vad_rms_threshold: 0.012,
    });

    expect(
      settingsToWsConfig({ ...DEFAULT_SETTINGS, translateModel: '8b' }).translate_model,
    ).toBe('8b');

    expect(
      settingsToWsConfig({ ...DEFAULT_SETTINGS, targetLanguage: 'off' }).translate_to,
    ).toBeNull();
  });
});
