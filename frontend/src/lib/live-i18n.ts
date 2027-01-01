import { type Locale, useI18n } from "@/lib/i18n"

export interface LiveTranslations {
  live: {
    title: string
    subtitle: string
    startMic: string
    stopMic: string
    connecting: string
    listening: string
    standby: string
    connectionFailed: string
    switchingConfig: string
    modelLabel: string
    modelNano: string
    model2b: string
    modelTinyasr: string
    languageLabel: string
    tcLabel: string
    translateToLabel: string
    translateNone: string
    translateModelLabel: string
    copyAll: string
    clear: string
    micLevel: string
    speaking: string
    silent: string
    emptyHint: string
    partialBadge: string
    audioDuration: string
    inferTime: string
    translateTime: string
    micUnsupported: string
    wsConnectError: string
    wsClosedError: string
    wsRuntimeError: string
    startFailed: string
    copiedToast: string
    activeModel: string
  }
  subtitles: {
    title: string
    subtitle: string
    stageEmpty: string
    clearStage: string
    statusStandby: string
    statusLoadingObs: string
    statusWaitingObs: string
    statusObsLive: string
    statusMicLive: string
    statusListeningPure: string
    statusListeningTranslate: string
    inputLanguage: string
    asrModel: string
    traditionalChinese: string
    enableTranslation: string
    outputLanguage: string
    translateModel: string
    udpUrl: string
    startObs: string
    stopObs: string
    startMic: string
    stopMic: string
    obsHelperTitle: string
    obsHelperDescription: string
    obsHelperUrlLabel: string
    copyUrl: string
    openOverlay: string
    copiedUrlToast: string
    obsStartFailed: string
    wsBroadcastFailed: string
    wsBroadcastClosed: string
    micUnsupported: string
    chunksUnit: string
    rmsLabel: string
  }
}

const LIVE_TRANSLATIONS: Record<Locale, LiveTranslations> = {
  "zh-TW": {
    live: {
      title: "即時語音轉文字",
      subtitle: "Apple Silicon MLX 本地端即時推論（WebSocket 串流）",
      startMic: "開始即時收音",
      stopMic: "停止收音",
      connecting: "連線並載入模型中…",
      listening: "聆聽中",
      standby: "待機中",
      connectionFailed: "連線失敗",
      switchingConfig: "切換設定中…",
      modelLabel: "ASR 模型",
      modelNano: "Nano BF16 (極速)",
      model2b: "2B BF16 (高精度)",
      modelTinyasr: "TinyASR (CPU 極輕量 ~35MB)",
      languageLabel: "語音語言",
      tcLabel: "繁體中文 (s2tw)",
      translateToLabel: "即時翻譯",
      translateNone: "不翻譯",
      translateModelLabel: "翻譯模型",
      copyAll: "複製全文",
      clear: "清除",
      micLevel: "收音音量",
      speaking: "收音中",
      silent: "靜音",
      emptyHint: "點擊「開始即時收音」並允許麥克風權限，說話後將自動分段顯示即時逐字稿。",
      partialBadge: "即時辨識",
      audioDuration: "音訊",
      inferTime: "推論",
      translateTime: "翻譯",
      micUnsupported: "此瀏覽器環境不支援麥克風存取，請改用 Chrome 或 Safari。",
      wsConnectError: "WebSocket 連線失敗，請確認本機 FastAPI 伺服器是否正常運行",
      wsClosedError: "WebSocket 連線已關閉",
      wsRuntimeError: "WebSocket 發生連線錯誤",
      startFailed: "無法啟動即時收音",
      copiedToast: "已複製逐字稿到剪貼簿",
      activeModel: "目前載入模型",
    },
    subtitles: {
      title: "OBS 即時字幕控制台",
      subtitle: "接收 OBS UDP 推流或本機麥克風音訊，即時推論並廣播雙語字幕",
      stageEmpty: "點擊「接收 OBS 串流」或「開始收音」即可顯示即時字幕",
      clearStage: "清空畫面",
      statusStandby: "待機中",
      statusLoadingObs: "啟動 OBS UDP 接收中…",
      statusWaitingObs: "等待 OBS 推流中…",
      statusObsLive: "已收到 OBS 音訊",
      statusMicLive: "麥克風",
      statusListeningPure: "聆聽中（純 ASR）",
      statusListeningTranslate: "聆聽中（含翻譯）",
      inputLanguage: "輸入語言",
      asrModel: "ASR 模型",
      traditionalChinese: "繁體中文 (s2tw)",
      enableTranslation: "即時翻譯",
      outputLanguage: "輸出語言",
      translateModel: "翻譯模型",
      udpUrl: "OBS UDP 位址",
      startObs: "接收 OBS 串流",
      stopObs: "停止 OBS 串流",
      startMic: "開始收音",
      stopMic: "停止收音",
      obsHelperTitle: "OBS 瀏覽器來源設定",
      obsHelperDescription: "將下方網址加入 OBS「瀏覽器來源」，即可顯示透明背景即時字幕。支援 size、color、bg、lines、align、translate 參數。",
      obsHelperUrlLabel: "OBS 字幕覆蓋層網址",
      copyUrl: "複製網址",
      openOverlay: "開啟覆蓋層",
      copiedUrlToast: "已複製 OBS 覆蓋層網址",
      obsStartFailed: "啟動 OBS 串流接收失敗",
      wsBroadcastFailed: "字幕廣播 WebSocket 連線失敗",
      wsBroadcastClosed: "字幕廣播連線已關閉",
      micUnsupported: "此瀏覽器環境不支援麥克風存取，請改用 Chrome 或 Safari。",
      chunksUnit: "段",
      rmsLabel: "音量",
    },
  },
  en: {
    live: {
      title: "Live Speech-to-Text",
      subtitle: "Local Apple Silicon MLX real-time inference over WebSocket",
      startMic: "Start Live Mic",
      stopMic: "Stop Mic",
      connecting: "Connecting & loading model…",
      listening: "Listening",
      standby: "Standby",
      connectionFailed: "Connection failed",
      switchingConfig: "Updating config…",
      modelLabel: "ASR Model",
      modelNano: "Nano BF16 (Fast)",
      model2b: "2B BF16 (Accurate)",
      modelTinyasr: "TinyASR (CPU Lightweight ~35MB)",
      languageLabel: "Spoken Language",
      tcLabel: "Traditional Chinese (s2tw)",
      translateToLabel: "Translate To",
      translateNone: "No translation",
      translateModelLabel: "Translate Model",
      copyAll: "Copy All",
      clear: "Clear",
      micLevel: "Input Level",
      speaking: "Active",
      silent: "Silent",
      emptyHint: "Click \"Start Live Mic\" and allow microphone access. Spoken segments will appear here in real time.",
      partialBadge: "Live",
      audioDuration: "Audio",
      inferTime: "Infer",
      translateTime: "Translate",
      micUnsupported: "Microphone access is not supported in this browser environment. Please use Chrome or Safari.",
      wsConnectError: "WebSocket connection failed. Ensure the local FastAPI server is running.",
      wsClosedError: "WebSocket connection closed",
      wsRuntimeError: "WebSocket connection error occurred",
      startFailed: "Failed to start live mic",
      copiedToast: "Transcript copied to clipboard",
      activeModel: "Active model",
    },
    subtitles: {
      title: "OBS Live Subtitles Console",
      subtitle: "Receive OBS UDP audio or local mic input and broadcast bilingual subtitles",
      stageEmpty: "Click \"Start OBS Stream\" or \"Start Mic\" to preview live subtitles",
      clearStage: "Clear",
      statusStandby: "Standby",
      statusLoadingObs: "Starting OBS UDP receiver…",
      statusWaitingObs: "Waiting for OBS UDP stream…",
      statusObsLive: "Receiving OBS audio",
      statusMicLive: "Microphone",
      statusListeningPure: "Listening (ASR)",
      statusListeningTranslate: "Listening (ASR + Translate)",
      inputLanguage: "Input Language",
      asrModel: "ASR Model",
      traditionalChinese: "Traditional Chinese (s2tw)",
      enableTranslation: "Translation",
      outputLanguage: "Target Language",
      translateModel: "Translate Model",
      udpUrl: "OBS UDP URL",
      startObs: "Start OBS Stream",
      stopObs: "Stop OBS Stream",
      startMic: "Start Mic",
      stopMic: "Stop Mic",
      obsHelperTitle: "OBS Browser Source Setup",
      obsHelperDescription: "Add this URL as an OBS Browser Source for a transparent subtitle overlay. Supports size, color, bg, lines, align, and translate query params.",
      obsHelperUrlLabel: "OBS Overlay URL",
      copyUrl: "Copy URL",
      openOverlay: "Open Overlay",
      copiedUrlToast: "OBS overlay URL copied",
      obsStartFailed: "Failed to start OBS stream receiver",
      wsBroadcastFailed: "Subtitle broadcast WebSocket connection failed",
      wsBroadcastClosed: "Subtitle broadcast connection closed",
      micUnsupported: "Microphone access is not supported in this browser environment. Please use Chrome or Safari.",
      chunksUnit: "chunks",
      rmsLabel: "RMS",
    },
  },
  ja: {
    live: {
      title: "リアルタイム音声文字起こし",
      subtitle: "Apple Silicon MLX ローカル推論（WebSocket ストリーミング）",
      startMic: "マイク録音を開始",
      stopMic: "録音を停止",
      connecting: "接続してモデルを読み込み中…",
      listening: "聞き取り中",
      standby: "待機中",
      connectionFailed: "接続失敗",
      switchingConfig: "設定を切り替え中…",
      modelLabel: "ASR モデル",
      modelNano: "Nano BF16 (高速)",
      model2b: "2B BF16 (高精度)",
      modelTinyasr: "TinyASR (CPU 超軽量 ~35MB)",
      languageLabel: "音声言語",
      tcLabel: "繁体字中国語 (s2tw)",
      translateToLabel: "リアルタイム翻訳",
      translateNone: "翻訳なし",
      translateModelLabel: "翻訳モデル",
      copyAll: "全文コピー",
      clear: "クリア",
      micLevel: "入力レベル",
      speaking: "入力中",
      silent: "無音",
      emptyHint: "「マイク録音を開始」をクリックしてマイクを許可すると、発話内容がリアルタイムに表示されます。",
      partialBadge: "認識中",
      audioDuration: "音声",
      inferTime: "推論",
      translateTime: "翻訳",
      micUnsupported: "このブラウザ環境ではマイクがサポートされていません。Chrome または Safari をご使用ください。",
      wsConnectError: "WebSocket 接続に失敗しました。FastAPI サーバーが起動しているか確認してください。",
      wsClosedError: "WebSocket 接続が閉じられました",
      wsRuntimeError: "WebSocket 接続エラーが発生しました",
      startFailed: "録音を開始できませんでした",
      copiedToast: "文字起こしをクリップボードにコピーしました",
      activeModel: "現在のモデル",
    },
    subtitles: {
      title: "OBS リアルタイム字幕コンソール",
      subtitle: "OBS UDP ストリームまたはマイク音声を受信し、二言語字幕を配信します",
      stageEmpty: "「OBS ストリーム受信」または「マイク開始」をクリックすると字幕が表示されます",
      clearStage: "クリア",
      statusStandby: "待機中",
      statusLoadingObs: "OBS UDP 受信を起動中…",
      statusWaitingObs: "OBS からの配信を待機中…",
      statusObsLive: "OBS 音声を受信中",
      statusMicLive: "マイク",
      statusListeningPure: "聞き取り中（ASRのみ）",
      statusListeningTranslate: "聞き取り中（翻訳あり）",
      inputLanguage: "入力言語",
      asrModel: "ASR モデル",
      traditionalChinese: "繁体字中国語 (s2tw)",
      enableTranslation: "翻訳",
      outputLanguage: "出力言語",
      translateModel: "翻訳モデル",
      udpUrl: "OBS UDP URL",
      startObs: "OBS ストリーム受信",
      stopObs: "OBS ストリーム停止",
      startMic: "マイク開始",
      stopMic: "マイク停止",
      obsHelperTitle: "OBS ブラウザソース設定",
      obsHelperDescription: "以下の URL を OBS の「ブラウザソース」に追加すると透過字幕が表示されます。size、color、bg、lines、align、translate パラメータに対応しています。",
      obsHelperUrlLabel: "OBS オーバーレイ URL",
      copyUrl: "URL をコピー",
      openOverlay: "オーバーレイを開く",
      copiedUrlToast: "OBS オーバーレイ URL をコピーしました",
      obsStartFailed: "OBS ストリーム受信の起動に失敗しました",
      wsBroadcastFailed: "字幕配信 WebSocket 接続に失敗しました",
      wsBroadcastClosed: "字幕配信接続が閉じられました",
      micUnsupported: "このブラウザ環境ではマイクがサポートされていません。Chrome または Safari をご使用ください。",
      chunksUnit: "件",
      rmsLabel: "音量",
    },
  },
}

export function useLiveI18n(): LiveTranslations {
  const { locale } = useI18n()
  return LIVE_TRANSLATIONS[locale]
}
