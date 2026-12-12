import type { SubtitleItem } from '../../types/protocol';

export function formatSegmentText(item: SubtitleItem): string {
  if (item.translatedText) {
    return `${item.sourceText}\n${item.translatedText}`;
  }
  return item.sourceText;
}

export function formatBilingualAll(items: SubtitleItem[]): string {
  return items.map(formatSegmentText).join('\n\n');
}

export function formatSourceAll(items: SubtitleItem[]): string {
  return items.map((item) => item.sourceText).join('\n');
}

export function formatTranslatedAll(items: SubtitleItem[]): string {
  return items
    .map((item) => item.translatedText)
    .filter((text): text is string => Boolean(text))
    .join('\n');
}

export async function copyToClipboard(text: string): Promise<boolean> {
  if (!text) return false;
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}
