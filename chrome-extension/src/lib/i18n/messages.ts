export type UILocale = 'en' | 'zh-TW' | 'ja';

export function detectDefaultLocale(rawLang?: string | null): UILocale {
  const lang = (
    rawLang ??
    (typeof chrome !== 'undefined' && chrome.i18n?.getUILanguage
      ? chrome.i18n.getUILanguage()
      : typeof navigator !== 'undefined'
        ? navigator.language
        : 'en')
  )
    .trim()
    .toLowerCase();

  if (lang.startsWith('ja')) return 'ja';
  if (lang.startsWith('zh')) return 'zh-TW';
  return 'en';
}

export interface Messages {
  // Header & Tabs
  refresh: string;
  serverOfflineTitle: string;
  retry: string;
  serverOfflineCopy: (port: number, host?: string) => string;
  tabCapture: string;
  tabLanguage: string;
  tabSubtitle: string;
  closePanel: string;
  closePanelTitle: string;

  // Capture tab
  activeTabLabel: string;
  noActiveTab: string;
  httpHint: string;
  asrModel: string;
  modelNano: string;
  model2B: string;
  modelTinyASR: string;
  translateModel: string;
  translateModel08B: string;
  translateModel2B: string;
  translateModel8B: string;
  liveStatus: string;
  connectingStatus: string;
  startingBtn: string;
  startBtn: string;
  stopBtn: string;
  clearBtn: string;

  // Language tab
  uiLanguage: string;
  sourceLanguage: string;
  targetLanguage: string;
  targetOff: string;
  traditionalChinese: string;

  // Subtitle & Server tab
  subtitleMode: string;
  modeBilingual: string;
  modeTranslatedOnly: string;
  fontSize: string;
  showOverlay: string;
  vadTitle: string;
  vadReset: string;
  vadSilence: string;
  vadMax: string;
  vadRms: string;
  serverHost: string;
  serverPort: string;
  apply: string;

  // Overlay
  listeningPlaceholder: string;
  jumpLatest: string;
  showSubtitlesPill: string;
  overlayListening: string;
  overlayIdle: string;
  sidepanelSubtitlesTitle: string;
  restoreOverlayBtn: string;
  noSubtitlesYet: string;
  settingsDrawerTitle: string;
  expandSettings: string;
  collapseSettings: string;
  subtitleBgColor: string;
  sourceTextColor: string;
  translatedTextColor: string;
  resetColors: string;
  layoutStackedTitle: string;
  layoutSplitTitle: string;
  copyAllBilingual: string;
  copyAllSource: string;
  copyAllTranslated: string;
  copySegmentTitle: string;
  copiedLabel: string;
  sourceColLabel: string;
  translatedColLabel: string;
  translateSwitchTitle: string;
  translateSwitchSubOn: string;
  translateSwitchSubOff: string;
  asrOnlyBadge: string;
  splitDisabledTitle: string;
}

const EN: Messages = {
  refresh: '↻ Refresh',
  serverOfflineTitle: 'Transcribe 2.0 Server Not Running',
  retry: 'Retry',
  serverOfflineCopy: (port, host = '127.0.0.1') =>
    `Make sure the FastAPI server is running on ${host}:${port} and click Retry.`,
  tabCapture: 'Capture',
  tabLanguage: 'Language',
  tabSubtitle: 'Subtitles',
  closePanel: '✕ Close Panel',
  closePanelTitle: 'Close side panel (background transcription continues)',

  activeTabLabel: 'Active Tab',
  noActiveTab: 'No active tab',
  httpHint: 'Switch to an HTTP/HTTPS tab (e.g. YouTube, Twitch, Google Meet) to capture audio.',
  asrModel: 'ASR Model',
  modelNano: 'Cohere Transcribe 2.0 Nano (Fast)',
  model2B: 'Cohere Transcribe 2.0 2B (High Accuracy)',
  modelTinyASR: 'TinyASR (CPU Lightweight ~35MB)',
  translateModel: 'Translation Model',
  translateModel08B: 'PLaMo 3 Translate 0.8B MLX (Default · Fast)',
  translateModel2B: 'PLaMo 3 Translate 2B MLX (Balanced)',
  translateModel8B: 'PLaMo 3 Translate 8B MLX (High Quality)',
  liveStatus: '● Live',
  connectingStatus: '○ Connecting...',
  startingBtn: 'Starting...',
  startBtn: 'Start Tab Transcription',
  stopBtn: 'Stop Capture',
  clearBtn: 'Clear',

  uiLanguage: 'Interface Language',
  sourceLanguage: 'Source Language',
  targetLanguage: 'Translate To',
  targetOff: 'Off (No translation)',
  traditionalChinese: 'Traditional Chinese (OpenCC s2tw)',

  subtitleMode: 'Subtitle Mode',
  modeBilingual: 'Bilingual (Large Source + Translation)',
  modeTranslatedOnly: 'Translated Only',
  fontSize: 'Font Size',
  showOverlay: 'Show Subtitle Overlay',
  vadTitle: 'VAD Segmentation (Defaults if unset)',
  vadReset: 'Reset Defaults',
  vadSilence: 'Silence Commit (s, default 0.75)',
  vadMax: 'Max Utterance (s, default 15)',
  vadRms: 'RMS Threshold (default 0.012)',
  serverHost: 'Server Host / IP',
  serverPort: 'Server Port',
  apply: 'Apply',

  listeningPlaceholder: 'Listening for speech...',
  jumpLatest: '↓ Latest',
  showSubtitlesPill: 'Show subtitles',
  overlayListening: 'Listening',
  overlayIdle: 'Idle',
  sidepanelSubtitlesTitle: 'Live Subtitles (Side Panel)',
  restoreOverlayBtn: 'Show on Page',
  noSubtitlesYet: 'Waiting for subtitles…',
  settingsDrawerTitle: 'Settings & Capture Controls',
  expandSettings: '▼ Expand',
  collapseSettings: '▲ Hide',
  subtitleBgColor: 'Background',
  sourceTextColor: 'Source',
  translatedTextColor: 'Translation',
  resetColors: 'Reset colors',
  layoutStackedTitle: 'Stacked layout',
  layoutSplitTitle: 'Side-by-side layout',
  copyAllBilingual: 'Copy All',
  copyAllSource: 'Source',
  copyAllTranslated: 'Translation',
  copySegmentTitle: 'Copy segment',
  copiedLabel: 'Copied',
  sourceColLabel: 'Source',
  translatedColLabel: 'Translation',
  translateSwitchTitle: 'Live Translation',
  translateSwitchSubOn: 'Translate recognized speech',
  translateSwitchSubOff: 'ASR transcription only (lower latency)',
  asrOnlyBadge: '⚡ ASR only — translation skipped',
  splitDisabledTitle: 'Side-by-side requires translation',
};

const ZH_TW: Messages = {
  refresh: '↻ 重新整理',
  serverOfflineTitle: 'Transcribe 2.0 伺服器未連線',
  retry: '重試',
  serverOfflineCopy: (port, host = '127.0.0.1') =>
    `請確認 FastAPI 伺服器已運行於 ${host}:${port}，再點擊重試。`,
  tabCapture: '收音控制',
  tabLanguage: '語言模型',
  tabSubtitle: '字幕連線',
  closePanel: '✕ 關閉面板',
  closePanelTitle: '關閉側邊欄（背景字幕持續運行）',

  activeTabLabel: '目前分頁',
  noActiveTab: '沒有使用中的分頁',
  httpHint: '請切換到 HTTP/HTTPS 網頁分頁（如 YouTube、Twitch、Google Meet）再開始收音。',
  asrModel: '語音模型 (ASR Model)',
  modelNano: 'Cohere Transcribe 2.0 Nano (極速)',
  model2B: 'Cohere Transcribe 2.0 2B (高精度)',
  modelTinyASR: 'TinyASR (CPU 極輕量 ~35MB)',
  translateModel: '翻譯模型 (Translation Model)',
  translateModel08B: 'PLaMo 3 Translate 0.8B MLX (預設・極速)',
  translateModel2B: 'PLaMo 3 Translate 2B MLX (平衡)',
  translateModel8B: 'PLaMo 3 Translate 8B MLX (高品質)',
  liveStatus: '● 收音中',
  connectingStatus: '○ 連線中...',
  startingBtn: '啟動中...',
  startBtn: 'Start Tab Transcription',
  stopBtn: '停止收音',
  clearBtn: '清除',

  uiLanguage: '介面語系 (UI Language)',
  sourceLanguage: '來源語言 (Source)',
  targetLanguage: '字幕翻譯目標 (Translate To)',
  targetOff: 'Off (不翻譯)',
  traditionalChinese: '繁體中文轉換 (OpenCC s2tw)',

  subtitleMode: '字幕模式',
  modeBilingual: '雙語對照 (原文大字 + 譯文)',
  modeTranslatedOnly: '僅顯示譯文',
  fontSize: '字體大小',
  showOverlay: '顯示網頁懸浮字幕',
  vadTitle: 'VAD 斷句設定 (留空使用預設)',
  vadReset: '恢復預設',
  vadSilence: '斷句靜音時間 (秒, 預設 0.75)',
  vadMax: '單句最長強制斷句 (秒, 預設 15)',
  vadRms: '音量靈敏度門檻 RMS (預設 0.012)',
  serverHost: '伺服器位址 (Host / IP)',
  serverPort: '伺服器埠 (Port)',
  apply: '套用',

  listeningPlaceholder: '正在聆聽語音...',
  jumpLatest: '↓ 最新字幕',
  showSubtitlesPill: '顯示字幕',
  overlayListening: '聆聽中',
  overlayIdle: '待機中',
  sidepanelSubtitlesTitle: '即時字幕檢視模式',
  restoreOverlayBtn: '恢復網頁懸浮',
  noSubtitlesYet: '等待字幕中…',
  settingsDrawerTitle: '設定與收音控制',
  expandSettings: '▼ 展開',
  collapseSettings: '▲ 隱藏',
  subtitleBgColor: '字幕背景',
  sourceTextColor: '原始文字',
  translatedTextColor: '翻譯文字',
  resetColors: '重設配色',
  layoutStackedTitle: '逐行上下對照',
  layoutSplitTitle: '左右分欄對照',
  copyAllBilingual: '雙語整篇',
  copyAllSource: '原文',
  copyAllTranslated: '譯文',
  copySegmentTitle: '複製此片段',
  copiedLabel: '已複製',
  sourceColLabel: '原始文字',
  translatedColLabel: '翻譯文字',
  translateSwitchTitle: '啟用即時翻譯',
  translateSwitchSubOn: 'ASR 辨識後翻譯為目標語言',
  translateSwitchSubOff: '僅顯示原始語音轉錄，延遲更低',
  asrOnlyBadge: '⚡ 僅使用 ASR 模型，已略過翻譯模型',
  splitDisabledTitle: '未啟用翻譯時無法使用兩欄模式',
};

const JA: Messages = {
  refresh: '↻ 更新',
  serverOfflineTitle: 'Transcribe 2.0 サーバー未接続',
  retry: '再試行',
  serverOfflineCopy: (port, host = '127.0.0.1') =>
    `FastAPI サーバーが ${host}:${port} で起動していることを確認して再試行してください。`,
  tabCapture: '音声取得',
  tabLanguage: '言語・モデル',
  tabSubtitle: '字幕・接続',
  closePanel: '✕ パネルを閉じる',
  closePanelTitle: 'サイドパネルを閉じる（バックグラウンドの文字起こしは継続）',

  activeTabLabel: '現在のタブ',
  noActiveTab: 'アクティブなタブがありません',
  httpHint: 'YouTube・Twitch・Google Meet などの HTTP/HTTPS タブに切り替えてください。',
  asrModel: '音声認識モデル (ASR)',
  modelNano: 'Cohere Transcribe 2.0 Nano (高速)',
  model2B: 'Cohere Transcribe 2.0 2B (高精度)',
  modelTinyASR: 'TinyASR (CPU 超軽量 ~35MB)',
  translateModel: '翻訳モデル (Translation Model)',
  translateModel08B: 'PLaMo 3 Translate 0.8B MLX (既定・高速)',
  translateModel2B: 'PLaMo 3 Translate 2B MLX (バランス)',
  translateModel8B: 'PLaMo 3 Translate 8B MLX (高品質)',
  liveStatus: '● 受信中',
  connectingStatus: '○ 接続中...',
  startingBtn: '起動中...',
  startBtn: 'タブの文字起こしを開始',
  stopBtn: '停止',
  clearBtn: 'クリア',

  uiLanguage: '表示言語 (UI Language)',
  sourceLanguage: '音声の言語 (Source)',
  targetLanguage: '字幕の翻訳先 (Translate To)',
  targetOff: 'Off（翻訳しない）',
  traditionalChinese: '繁体字中国語に変換 (OpenCC s2tw)',

  subtitleMode: '字幕モード',
  modeBilingual: '二言語表示（原文大 + 翻訳）',
  modeTranslatedOnly: '翻訳のみ表示',
  fontSize: '文字サイズ',
  showOverlay: '字幕オーバーレイを表示',
  vadTitle: 'VAD 発話区切り設定（未指定時はデフォルト）',
  vadReset: 'デフォルトに戻す',
  vadSilence: '無音確定時間 (秒, デフォルト 0.75)',
  vadMax: '最大発話長 (秒, デフォルト 15)',
  vadRms: '音量しきい値 RMS (デフォルト 0.012)',
  serverHost: 'サーバーホスト (IP)',
  serverPort: 'サーバーポート (Port)',
  apply: '適用',

  listeningPlaceholder: '音声を待機しています...',
  jumpLatest: '↓ 最新へ',
  showSubtitlesPill: '字幕を表示',
  overlayListening: '受信中',
  overlayIdle: '待機中',
  sidepanelSubtitlesTitle: 'ライブ字幕モード',
  restoreOverlayBtn: 'ページに表示',
  noSubtitlesYet: '字幕を待機中…',
  settingsDrawerTitle: '設定と音声キャプチャ',
  expandSettings: '▼ 開く',
  collapseSettings: '▲ 隠す',
  subtitleBgColor: '背景色',
  sourceTextColor: '原文',
  translatedTextColor: '翻訳文',
  resetColors: '色をリセット',
  layoutStackedTitle: '上下表示',
  layoutSplitTitle: '左右分割',
  copyAllBilingual: 'すべてコピー',
  copyAllSource: '原文',
  copyAllTranslated: '翻訳',
  copySegmentTitle: 'この文をコピー',
  copiedLabel: 'コピー済み',
  sourceColLabel: '原文',
  translatedColLabel: '翻訳文',
  translateSwitchTitle: 'リアルタイム翻訳',
  translateSwitchSubOn: '音声認識後に目標言語へ翻訳',
  translateSwitchSubOff: '文字起こしのみ（低遅延）',
  asrOnlyBadge: '⚡ ASR のみ — 翻訳をスキップ',
  splitDisabledTitle: '翻訳オフ時は2列表示を使用できません',
};

export const MESSAGES: Record<UILocale, Messages> = {
  en: EN,
  'zh-TW': ZH_TW,
  ja: JA,
};

export function getMessages(locale: UILocale): Messages {
  return MESSAGES[locale] ?? MESSAGES.en;
}
