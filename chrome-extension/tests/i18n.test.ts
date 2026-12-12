import { describe, expect, it } from 'vitest';
import { detectDefaultLocale, getMessages, MESSAGES } from '../src/lib/i18n/messages';
import { normalizeSettings } from '../src/lib/storage/settings';

describe('i18n messages and locale defaults', () => {
  it('detects supported locales from browser language tags', () => {
    expect(detectDefaultLocale('zh-TW')).toBe('zh-TW');
    expect(detectDefaultLocale('zh-Hant-TW')).toBe('zh-TW');
    expect(detectDefaultLocale('ja-JP')).toBe('ja');
    expect(detectDefaultLocale('en-US')).toBe('en');
    expect(detectDefaultLocale('fr-FR')).toBe('en');
  });

  it('has complete non-empty keys across en, zh-TW, and ja', () => {
    const enKeys = Object.keys(MESSAGES.en).sort();
    expect(Object.keys(MESSAGES['zh-TW']).sort()).toEqual(enKeys);
    expect(Object.keys(MESSAGES.ja).sort()).toEqual(enKeys);
    expect(getMessages('ja').tabCapture).toBe('音声取得');
    expect(getMessages('zh-TW').tabCapture).toBe('收音控制');
  });

  it('defaults targetLanguage to uiLocale when targetLanguage is omitted, but allows custom override', () => {
    const jaDefault = normalizeSettings({ uiLocale: 'ja' });
    expect(jaDefault.uiLocale).toBe('ja');
    expect(jaDefault.targetLanguage).toBe('ja');

    const zhCustom = normalizeSettings({ uiLocale: 'zh-TW', targetLanguage: 'en' });
    expect(zhCustom.uiLocale).toBe('zh-TW');
    expect(zhCustom.targetLanguage).toBe('en');

    const offCustom = normalizeSettings({ uiLocale: 'zh-TW', targetLanguage: 'off' });
    expect(offCustom.targetLanguage).toBe('off');
  });
});
