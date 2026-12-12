import { describe, expect, it } from 'vitest';
import {
  buildHttpBaseUrl,
  buildWsTranscribeUrl,
  ServerUnreachableError,
} from '../src/lib/api/client';
import {
  normalizeSettings,
  sanitizeHexColor,
  sanitizeHost,
  settingsToWsConfig,
} from '../src/lib/storage/settings';
import {
  formatBilingualAll,
  formatSegmentText,
  formatSourceAll,
  formatTranslatedAll,
} from '../src/lib/subtitles/copy';
import {
  DEFAULT_SERVER_HOST,
  DEFAULT_SERVER_PORT,
  DEFAULT_SETTINGS,
  type SubtitleItem,
} from '../src/types/protocol';

describe('sanitizeHost', () => {
  it('defaults to 127.0.0.1 for non-string or empty inputs', () => {
    expect(sanitizeHost(undefined)).toBe(DEFAULT_SERVER_HOST);
    expect(sanitizeHost(null)).toBe(DEFAULT_SERVER_HOST);
    expect(sanitizeHost(12345)).toBe(DEFAULT_SERVER_HOST);
    expect(sanitizeHost('')).toBe(DEFAULT_SERVER_HOST);
    expect(sanitizeHost('   ')).toBe(DEFAULT_SERVER_HOST);
    expect(sanitizeHost('http://')).toBe(DEFAULT_SERVER_HOST);
    expect(sanitizeHost('ws:///')).toBe(DEFAULT_SERVER_HOST);
  });

  it('strips http/https/ws/wss schemes and trailing slashes or paths', () => {
    expect(sanitizeHost('http://127.0.0.1/')).toBe('127.0.0.1');
    expect(sanitizeHost('https://example.local/api/v1')).toBe('example.local');
    expect(sanitizeHost('ws://192.168.1.50/ws')).toBe('192.168.1.50');
    expect(sanitizeHost('WSS://mac-studio.local/')).toBe('mac-studio.local');
    expect(sanitizeHost('  HTTP://10.0.0.12/trailing/path  ')).toBe('10.0.0.12');
  });

  it('accepts LAN IP addresses and hostnames', () => {
    expect(sanitizeHost('192.168.1.50')).toBe('192.168.1.50');
    expect(sanitizeHost('  192.168.1.50  ')).toBe('192.168.1.50');
    expect(sanitizeHost('localhost')).toBe('localhost');
    expect(sanitizeHost('transcribe.lan')).toBe('transcribe.lan');
  });
});

describe('API URL builders', () => {
  it('builds default HTTP and WS URLs', () => {
    expect(buildHttpBaseUrl()).toBe(`http://${DEFAULT_SERVER_HOST}:${DEFAULT_SERVER_PORT}`);
    expect(buildWsTranscribeUrl()).toBe(
      `ws://${DEFAULT_SERVER_HOST}:${DEFAULT_SERVER_PORT}/api/v1/ws/transcribe`,
    );
  });

  it('builds HTTP and WS URLs with custom host and port', () => {
    expect(buildHttpBaseUrl(9001, '192.168.1.50')).toBe('http://192.168.1.50:9001');
    expect(buildWsTranscribeUrl(9001, '192.168.1.50')).toBe(
      'ws://192.168.1.50:9001/api/v1/ws/transcribe',
    );
    expect(buildHttpBaseUrl(8080, 'mac-studio.local')).toBe('http://mac-studio.local:8080');
    expect(buildWsTranscribeUrl(8080, 'mac-studio.local')).toBe(
      'ws://mac-studio.local:8080/api/v1/ws/transcribe',
    );
  });

  it('includes custom host and port in ServerUnreachableError', () => {
    const err = new ServerUnreachableError(9001, '192.168.1.50');
    expect(err.host).toBe('192.168.1.50');
    expect(err.port).toBe(9001);
    expect(err.message).toContain('http://192.168.1.50:9001');
  });
});

describe('sanitizeHexColor', () => {
  it('accepts valid 6-digit hex colors and normalizes to lowercase', () => {
    expect(sanitizeHexColor('#ABCDEF', '#000000')).toBe('#abcdef');
    expect(sanitizeHexColor('  #1A2b3C  ', '#000000')).toBe('#1a2b3c');
    expect(sanitizeHexColor('#0f1117', '#ffffff')).toBe('#0f1117');
  });

  it('returns fallback for invalid hex colors and non-string values', () => {
    const fallback = '#0f1117';
    expect(sanitizeHexColor('#fff', fallback)).toBe(fallback);
    expect(sanitizeHexColor('0f1117', fallback)).toBe(fallback);
    expect(sanitizeHexColor('#gggggg', fallback)).toBe(fallback);
    expect(sanitizeHexColor('#12345678', fallback)).toBe(fallback);
    expect(sanitizeHexColor('rgb(0,0,0)', fallback)).toBe(fallback);
    expect(sanitizeHexColor('', fallback)).toBe(fallback);
    expect(sanitizeHexColor(null, fallback)).toBe(fallback);
    expect(sanitizeHexColor(undefined, fallback)).toBe(fallback);
    expect(sanitizeHexColor(123456, fallback)).toBe(fallback);
  });
});

describe('normalizeSettings for appearance, layout, host, and translateEnabled', () => {
  it('normalizes valid hex colors and falls back to defaults on invalid colors', () => {
    const valid = normalizeSettings({
      subtitleBgColor: ' #112233 ',
      sourceTextColor: '#FFAA00',
      translatedTextColor: '#DDEEFF',
    });
    expect(valid.subtitleBgColor).toBe('#112233');
    expect(valid.sourceTextColor).toBe('#ffaa00');
    expect(valid.translatedTextColor).toBe('#ddeeff');

    const invalid = normalizeSettings({
      subtitleBgColor: 'not-a-color',
      sourceTextColor: '#123',
      translatedTextColor: '',
    });
    expect(invalid.subtitleBgColor).toBe(DEFAULT_SETTINGS.subtitleBgColor);
    expect(invalid.sourceTextColor).toBe(DEFAULT_SETTINGS.sourceTextColor);
    expect(invalid.translatedTextColor).toBe(DEFAULT_SETTINGS.translatedTextColor);
  });

  it('normalizes subtitleLayout to stacked or split', () => {
    expect(normalizeSettings(undefined).subtitleLayout).toBe('stacked');
    expect(normalizeSettings({ subtitleLayout: 'stacked' }).subtitleLayout).toBe('stacked');
    expect(normalizeSettings({ subtitleLayout: 'split' }).subtitleLayout).toBe('split');
    expect(
      normalizeSettings({
        subtitleLayout: 'unknown' as unknown as 'stacked',
      }).subtitleLayout,
    ).toBe('stacked');
  });

  it('defaults translateEnabled to true and infers false for legacy targetLanguage === "off"', () => {
    expect(normalizeSettings(undefined).translateEnabled).toBe(true);
    expect(normalizeSettings({ targetLanguage: 'zh-TW' }).translateEnabled).toBe(true);
    expect(normalizeSettings({ targetLanguage: 'off' }).translateEnabled).toBe(false);
    expect(
      normalizeSettings({ translateEnabled: false, targetLanguage: 'zh-TW' }).translateEnabled,
    ).toBe(false);
    expect(
      normalizeSettings({ translateEnabled: true, targetLanguage: 'off' }).translateEnabled,
    ).toBe(true);
  });

  it('sanitizes serverHost inside normalizeSettings', () => {
    expect(normalizeSettings({ serverHost: 'http://192.168.1.50/' }).serverHost).toBe(
      '192.168.1.50',
    );
    expect(normalizeSettings({ serverHost: '' }).serverHost).toBe(DEFAULT_SERVER_HOST);
  });
});

describe('settingsToWsConfig with translateEnabled', () => {
  it('sends translate_to: null when translateEnabled is false even if targetLanguage is set', () => {
    const config = settingsToWsConfig({
      ...DEFAULT_SETTINGS,
      translateEnabled: false,
      targetLanguage: 'zh-TW',
    });
    expect(config.translate_to).toBeNull();
  });

  it('sends targetLanguage when translateEnabled is true', () => {
    const config = settingsToWsConfig({
      ...DEFAULT_SETTINGS,
      translateEnabled: true,
      targetLanguage: 'zh-TW',
    });
    expect(config.translate_to).toBe('zh-TW');
  });

  it('sends translate_to: null when targetLanguage is off or empty even if translateEnabled is true', () => {
    expect(
      settingsToWsConfig({
        ...DEFAULT_SETTINGS,
        translateEnabled: true,
        targetLanguage: 'off',
      }).translate_to,
    ).toBeNull();
    expect(
      settingsToWsConfig({
        ...DEFAULT_SETTINGS,
        translateEnabled: true,
        targetLanguage: '',
      }).translate_to,
    ).toBeNull();
  });
});

describe('subtitle copy helpers', () => {
  const bilingualItem: SubtitleItem = {
    id: '1',
    sourceText: 'Hello world',
    translatedText: '你好世界',
    isFinal: true,
    timestamp: 1000,
  };

  const sourceOnlyItem: SubtitleItem = {
    id: '2',
    sourceText: 'Second line',
    translatedText: null,
    isFinal: true,
    timestamp: 2000,
  };

  const emptyTranslationItem: SubtitleItem = {
    id: '3',
    sourceText: 'Third line',
    translatedText: '',
    isFinal: false,
    timestamp: 3000,
  };

  const secondBilingualItem: SubtitleItem = {
    id: '4',
    sourceText: 'Goodbye',
    translatedText: '再見',
    isFinal: true,
    timestamp: 4000,
  };

  it('formatSegmentText joins source and translation with a newline when translatedText is present', () => {
    expect(formatSegmentText(bilingualItem)).toBe('Hello world\n你好世界');
    expect(formatSegmentText(sourceOnlyItem)).toBe('Second line');
    expect(formatSegmentText(emptyTranslationItem)).toBe('Third line');
  });

  it('formatBilingualAll formats all items separated by blank lines', () => {
    expect(formatBilingualAll([])).toBe('');
    expect(formatBilingualAll([bilingualItem, sourceOnlyItem, secondBilingualItem])).toBe(
      'Hello world\n你好世界\n\nSecond line\n\nGoodbye\n再見',
    );
  });

  it('formatSourceAll joins all sourceText values with newlines', () => {
    expect(formatSourceAll([])).toBe('');
    expect(formatSourceAll([bilingualItem, sourceOnlyItem, secondBilingualItem])).toBe(
      'Hello world\nSecond line\nGoodbye',
    );
  });

  it('formatTranslatedAll joins only non-empty translatedText values with newlines', () => {
    expect(formatTranslatedAll([])).toBe('');
    expect(formatTranslatedAll([sourceOnlyItem, emptyTranslationItem])).toBe('');
    expect(
      formatTranslatedAll([
        bilingualItem,
        sourceOnlyItem,
        emptyTranslationItem,
        secondBilingualItem,
      ]),
    ).toBe('你好世界\n再見');
  });
});
