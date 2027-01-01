import { detectDefaultLocale, type UILocale } from '../lib/i18n/messages';

export const DEFAULT_SERVER_HOST = '127.0.0.1';
export const DEFAULT_SERVER_PORT = 8000;

export type STTModelAlias = 'nano' | '2b' | 'tinyasr' | 'nano-8bit' | '2b-8bit';

export type TranslateModelAlias = '0.8b' | '2b' | '8b';

export type SubtitleDisplayMode = 'bilingual' | 'translated-only';

export type SubtitleLayoutMode = 'stacked' | 'split';

export type FontSizePreset = 14 | 16 | 20 | 24;

export interface ExtensionSettings {
  serverHost: string;
  serverPort: number;
  uiLocale: UILocale;
  sttModel: STTModelAlias;
  translateModel: TranslateModelAlias;
  sourceLanguage: string;
  translateEnabled: boolean;
  targetLanguage: string; // ISO code like 'zh-TW', 'en', 'ja'
  traditionalChinese: boolean;
  displayMode: SubtitleDisplayMode;
  subtitleLayout: SubtitleLayoutMode;
  fontSize: number;
  subtitleBgColor: string;
  sourceTextColor: string;
  translatedTextColor: string;
  overlayVisible: boolean;
  overlayWidth: number | null;
  overlayHeight: number | null;
  vadSilenceSeconds: number;
  vadMaxSeconds: number;
  vadRmsThreshold: number;
}

const INITIAL_LOCALE: UILocale = detectDefaultLocale();

export const DEFAULT_SETTINGS: ExtensionSettings = {
  serverHost: DEFAULT_SERVER_HOST,
  serverPort: DEFAULT_SERVER_PORT,
  uiLocale: INITIAL_LOCALE,
  sttModel: 'nano',
  translateModel: '0.8b',
  sourceLanguage: 'en',
  translateEnabled: true,
  targetLanguage: INITIAL_LOCALE,
  traditionalChinese: true,
  displayMode: 'bilingual',
  subtitleLayout: 'stacked',
  fontSize: 16,
  subtitleBgColor: '#0f1117',
  sourceTextColor: '#d4a72c',
  translatedTextColor: '#e2e8f0',
  overlayVisible: true,
  overlayWidth: null,
  overlayHeight: null,
  vadSilenceSeconds: 0.75,
  vadMaxSeconds: 15,
  vadRmsThreshold: 0.012,
};

// --- Transcribe 2.0 WebSocket Protocol Types ---

export interface WSClientConfigMessage {
  type: 'config';
  model: string;
  language: string;
  traditional_chinese: boolean;
  translate_to: string | null;
  translate_model?: string;
  vad_silence_s?: number;
  vad_max_s?: number;
  vad_rms_threshold?: number;
}

export interface WSClientCommitMessage {
  type: 'commit';
}

export interface WSClientClearMessage {
  type: 'clear';
}

export type WSClientMessage =
  | WSClientConfigMessage
  | WSClientCommitMessage
  | WSClientClearMessage;

export interface WSServerReadyMessage {
  type: 'ready';
  model: string;
  language: string;
  traditional_chinese: boolean;
  translate_to: string | null;
  translate_model?: string;
  load_time_s: number;
}

export type WSServerStatusStage =
  | 'preparing'
  | 'downloading_model'
  | 'loading_model'
  | 'listening'
  | 'translating'
  | 'unloaded';

export interface WSServerStatusMessage {
  type: 'status';
  stage: WSServerStatusStage;
  progress?: number;
  message?: string;
}

export interface WSServerPartialMessage {
  type: 'partial';
  text: string;
  infer_time_s: number;
  duration_s: number;
  model: string;
  utteranceId?: string;
}

export interface WSServerFinalMessage {
  type: 'final';
  text: string;
  translated_text?: string | null;
  translate_to?: string | null;
  infer_time_s: number;
  translate_time_s?: number;
  duration_s: number;
  model: string;
  utteranceId?: string;
}

export interface WSServerErrorMessage {
  type: 'error';
  code?: string;
  message: string;
  recoverable?: boolean;
}

export type WSServerMessage =
  | WSServerReadyMessage
  | WSServerStatusMessage
  | WSServerPartialMessage
  | WSServerFinalMessage
  | WSServerErrorMessage;

// --- Extension Internal Runtime Messages ---

export type CaptureStatus = 'idle' | 'starting' | 'capturing' | 'error';

export interface CaptureSessionState {
  status: CaptureStatus;
  tabId: number | null;
  tabTitle: string | null;
  wsConnected: boolean;
  serverStatusText: string | null;
  error: string | null;
  audioLevel: number;
}

export const INITIAL_SESSION_STATE: CaptureSessionState = {
  status: 'idle',
  tabId: null,
  tabTitle: null,
  wsConnected: false,
  serverStatusText: null,
  error: null,
  audioLevel: 0,
};

export interface SubtitleItem {
  id: string;
  sourceText: string;
  translatedText: string | null;
  isFinal: boolean;
  timestamp: number;
}

export type RuntimeMessage =
  | { type: 'GET_SESSION_STATE' }
  | { type: 'POPUP_START_CAPTURE'; tabId: number; tabTitle: string }
  | { type: 'POPUP_STOP_CAPTURE' }
  | { type: 'UPDATE_LIVE_CONFIG'; settings: ExtensionSettings }
  | { type: 'COMMIT_UTTERANCE' }
  | { type: 'CLEAR_SUBTITLES' }
  | {
      type: 'OFFSCREEN_START_CAPTURE';
      streamId: string;
      wsUrl: string;
      config: WSClientConfigMessage;
    }
  | { type: 'OFFSCREEN_STOP_CAPTURE' }
  | { type: 'OFFSCREEN_WS_SEND'; payload: WSClientMessage }
  | { type: 'OFFSCREEN_WS_EVENT'; event: WSServerMessage }
  | { type: 'OFFSCREEN_AUDIO_LEVEL'; level: number }
  | {
      type: 'OFFSCREEN_STATE_CHANGE';
      wsConnected: boolean;
      error?: string | null;
      ended?: boolean;
    }
  | { type: 'SESSION_STATE_UPDATED'; state: CaptureSessionState }
  | { type: 'SUBTITLE_EVENT'; event: WSServerMessage }
  | { type: 'SUBTITLE_CLEAR' };
