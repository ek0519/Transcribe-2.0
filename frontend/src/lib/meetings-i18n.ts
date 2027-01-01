import type { Locale } from "@/lib/i18n"

export interface MeetingsMessages {
  pageTitle: string
  pageSubtitle: string
  history: {
    title: string
    empty: string
    loadError: string
    untitled: string
    deleteTitle: string
    deleteDescription: string
    deleteConfirm: string
    deleteFailed: string
  }
  recovery: {
    title: string
    description: (title: string, pendingCount: number, totalCount: number, sizeText: string) => string
    resume: string
    discard: string
    discardTitle: string
    discardDescription: string
    discardConfirm: string
  }
  capture: {
    title: string
    llmLoading: string
    llmReady: (model: string) => string
    llmDefaultReady: string
    llmLoadFailed: string
    defaultModelLabel: string
    backendDefaultModel: string
    fieldTitle: string
    fieldTitlePlaceholder: string
    fieldTime: string
    fieldAsrModel: string
    asr2b: string
    asrNano: string
    asrTinyasr: string
    fieldLanguage: string
    langZhTw: string
    langZhCn: string
    langEn: string
    langJa: string
    langKo: string
    fieldLlmModel: string
    fieldCustomInstructions: string
    customInstructionsPlaceholder: string
    tabUpload: string
    tabRecord: string
  }
  upload: {
    dropzoneMain: string
    dropzoneSub: string
    submit: string
    uploading: string
    parseError: string
    uploadFailed: string
    networkError: string
  }
  recorder: {
    start: string
    stop: string
    retryNow: string
    finalizeRecovered: string
    hint: string
    sessionActive: (idPrefix: string) => string
    sessionRecovered: (idPrefix: string) => string
    sessionFinalized: (idPrefix: string) => string
    meterIdle: string
    meterActive: string
    meterSilent: string
    stopGuardPending: (count: number) => string
    stopGuardFinalizing: string
    chunkTitle: (index: number) => string
    chunkPending: string
    chunkUploading: string
    chunkUploaded: string
    chunkRetrying: (count: number, max: number, seconds: number) => string
    chunkExhausted: string
    chunkFailed: (count: number, max: number) => string
    micUnsupported: string
    workletUnsupported: string
    noAudioCaptured: string
    startError: string
    stopError: string
    idbError: string
    finalizeError: string
  }
  result: {
    empty: string
    untitled: string
    titlePlaceholder: string
    metaTime: string
    metaAsr: string
    metaLlm: string
    metaDuration: string
    saveStatusUnsaved: string
    saveStatusEditing: string
    saveStatusSaving: string
    saveStatusSaved: (time: string) => string
    saveFailed: string
    downloadMd: string
    downloadTxt: string
    resummarizeModelTitle: string
    resummarizeInstructionsPlaceholder: string
    resummarizeBtn: string
    resummarizeConfirmTitle: string
    resummarizeConfirmDesc: string
    resummarizeConfirmAction: string
    resummarizeFailed: string
    tabSummary: string
    tabTranscript: string
    summaryProcessing: (statusLabel: string) => string
    summaryRecording: string
    summaryEmpty: string
    transcriptPlaceholder: string
    transcriptProcessing: string
  }
  status: {
    recording: string
    merging: string
    transcribing: string
    summarizing: string
    completed: string
    failed: string
  }
}

const ZH_TW: MeetingsMessages = {
  pageTitle: "會議紀錄與 AI 摘要",
  pageSubtitle: "音檔上傳・IndexedDB 斷線續傳麥克風錄音・WYSIWYG 編輯與 5 秒自動儲存",
  history: {
    title: "歷史會議紀錄",
    empty: "尚無會議紀錄",
    loadError: "載入歷史失敗",
    untitled: "未命名會議",
    deleteTitle: "刪除會議紀錄",
    deleteDescription: "確定要刪除這筆會議紀錄嗎？磁碟中的音檔、逐字稿與摘要都會一併移除。",
    deleteConfirm: "確認刪除",
    deleteFailed: "刪除失敗",
  },
  recovery: {
    title: "偵測到未完成錄音 — 繼續補傳",
    description: (title, pendingCount, totalCount, sizeText) =>
      `「${title}」尚有 ${pendingCount} 個未上傳分段（共 ${totalCount} 段，${sizeText}）保存在本機 IndexedDB。`,
    resume: "繼續補傳",
    discard: "捨棄未完成資料",
    discardTitle: "捨棄未完成錄音",
    discardDescription: "確定要捨棄本機尚未上傳的錄音分段嗎？此動作無法復原。",
    discardConfirm: "確認捨棄",
  },
  capture: {
    title: "建立會議紀錄",
    llmLoading: "載入 LLM 模型清單…",
    llmReady: (model) => `預設摘要模型：${model}`,
    llmDefaultReady: "LLM 模型就緒",
    llmLoadFailed: "LLM 清單載入失敗（使用後端預設）",
    defaultModelLabel: "預設模型",
    backendDefaultModel: "後端預設模型",
    fieldTitle: "會議標題（選填）",
    fieldTitlePlaceholder: "例：週會 / 產品規劃討論",
    fieldTime: "會議時間",
    fieldAsrModel: "語音辨識模型 (ASR)",
    asr2b: "2B BF16（高精度，預設）",
    asrNano: "Nano BF16（極速）",
    asrTinyasr: "TinyASR（CPU 極輕量 ~35MB）",
    fieldLanguage: "主要語言",
    langZhTw: "中文（繁體）",
    langZhCn: "中文（簡體）",
    langEn: "English",
    langJa: "日本語",
    langKo: "한국어",
    fieldLlmModel: "摘要 LLM 模型",
    fieldCustomInstructions: "自訂摘要指令（選填）",
    customInstructionsPlaceholder: "例：請特別列出技術風險、待確認人選與下週時程…",
    tabUpload: "1. 上傳音檔（iPhone / Android / 電腦）",
    tabRecord: "2. 瀏覽器麥克風錄音（斷線續傳）",
  },
  upload: {
    dropzoneMain: "拖曳音檔／影片至此，或點擊選擇檔案",
    dropzoneSub: "支援 iPhone .m4a、Android 錄音、.mp3、.wav、.mp4、.ogg、.webm 等格式",
    submit: "上傳並產生會議紀錄",
    uploading: "上傳中…",
    parseError: "解析伺服器回應失敗",
    uploadFailed: "上傳失敗",
    networkError: "網路連線失敗，無法上傳音檔。",
  },
  recorder: {
    start: "開始錄音",
    stop: "停止錄音",
    retryNow: "立即重試",
    finalizeRecovered: "完成並產生會議紀錄",
    hint: "每 15 秒封裝 16kHz 單聲道 WAV 並先存於 IndexedDB",
    sessionActive: (idPrefix) => `錄音中 · ID: ${idPrefix}…`,
    sessionRecovered: (idPrefix) => `恢復補傳中 · ID: ${idPrefix}…`,
    sessionFinalized: (idPrefix) => `已完成上傳並送出合併 (${idPrefix}…)`,
    meterIdle: "待機",
    meterActive: "收音中",
    meterSilent: "靜音",
    stopGuardPending: (count) =>
      `已停止錄音，尚有 ${count} 個音訊分段待完成上傳。系統會在所有分段成功送達後才發送合併請求（is_final=true）；若等待過久可點擊「立即重試」。`,
    stopGuardFinalizing:
      "所有音訊分段皆已上傳，正在送出最終合併請求（若失敗可點擊「立即重試」）。",
    chunkTitle: (index) => `分段 #${index}`,
    chunkPending: "待上傳",
    chunkUploading: "上傳中",
    chunkUploaded: "已上傳",
    chunkRetrying: (count, max, seconds) => `等待重試 (${count}/${max} · ${seconds}s)`,
    chunkExhausted: "已達自動重試上限，請手動重試",
    chunkFailed: (count, max) => `失敗 (${count}/${max})`,
    micUnsupported: "此瀏覽器環境不支援麥克風存取，請使用 Chrome / Safari 開啟本機位址。",
    workletUnsupported: "此瀏覽器不支援 AudioWorklet，無法進行本機音訊擷取。",
    noAudioCaptured: "未偵測到任何有效音訊，已取消本次錄音。",
    startError: "無法啟動麥克風錄音",
    stopError: "停止錄音時發生錯誤",
    idbError: "儲存音訊分段至 IndexedDB 失敗",
    finalizeError: "送出合併請求失敗，請點擊「立即重試」",
  },
  result: {
    empty: "從左側選擇歷史會議，或透過上方「上傳音檔」／「瀏覽器麥克風錄音」建立新的會議紀錄。",
    untitled: "未命名會議",
    titlePlaceholder: "輸入會議標題…",
    metaTime: "時間",
    metaAsr: "ASR",
    metaLlm: "LLM",
    metaDuration: "耗時",
    saveStatusUnsaved: "未儲存",
    saveStatusEditing: "編輯中…",
    saveStatusSaving: "儲存中…",
    saveStatusSaved: (time) => `已儲存 ${time}`,
    saveFailed: "儲存失敗",
    downloadMd: "下載 .md",
    downloadTxt: "下載 .txt",
    resummarizeModelTitle: "摘要 LLM 模型",
    resummarizeInstructionsPlaceholder: "選填：重跑摘要自訂指令…",
    resummarizeBtn: "AI 重新整理摘要",
    resummarizeConfirmTitle: "重新整理 AI 摘要？",
    resummarizeConfirmDesc:
      "重新執行 AI 摘要將會覆蓋目前「AI 會議摘要」中的所有手動編輯內容，且無法復原。確定要繼續嗎？",
    resummarizeConfirmAction: "確定覆蓋並重新整理",
    resummarizeFailed: "重新整理摘要失敗",
    tabSummary: "AI 會議摘要 (Markdown)",
    tabTranscript: "原始逐字稿",
    summaryProcessing: (statusLabel) =>
      `處理中（${statusLabel}），完成後將自動顯示會議摘要…`,
    summaryRecording: "等待錄音分段上傳與合併…",
    summaryEmpty: "尚無摘要內容",
    transcriptPlaceholder: "尚無逐字稿內容，可直接在此編輯…",
    transcriptProcessing: "語音轉錄處理中…",
  },
  status: {
    recording: "錄音中",
    merging: "合併音檔中",
    transcribing: "語音轉錄中",
    summarizing: "AI 整理摘要中",
    completed: "已完成",
    failed: "失敗",
  },
}

const EN: MeetingsMessages = {
  pageTitle: "Meetings & AI Minutes",
  pageSubtitle: "Audio upload · IndexedDB resilient mic recording · WYSIWYG editing & 5s auto-save",
  history: {
    title: "Meeting History",
    empty: "No meetings yet",
    loadError: "Failed to load history",
    untitled: "Untitled Meeting",
    deleteTitle: "Delete Meeting",
    deleteDescription:
      "Are you sure you want to delete this meeting? The audio, transcript, and summary on disk will all be removed.",
    deleteConfirm: "Delete",
    deleteFailed: "Delete failed",
  },
  recovery: {
    title: "Unfinished Recording Detected — Resume Upload",
    description: (title, pendingCount, totalCount, sizeText) =>
      `“${title}” has ${pendingCount} pending chunks (${totalCount} total, ${sizeText}) saved in local IndexedDB.`,
    resume: "Resume Upload",
    discard: "Discard Local Data",
    discardTitle: "Discard Unfinished Recording",
    discardDescription:
      "Are you sure you want to discard un-uploaded local audio chunks? This cannot be undone.",
    discardConfirm: "Discard",
  },
  capture: {
    title: "New Meeting",
    llmLoading: "Loading LLM models…",
    llmReady: (model) => `Default LLM: ${model}`,
    llmDefaultReady: "LLM models ready",
    llmLoadFailed: "Failed to load LLM list (using backend default)",
    defaultModelLabel: "Default model",
    backendDefaultModel: "Backend default",
    fieldTitle: "Meeting Title (optional)",
    fieldTitlePlaceholder: "e.g., Weekly Sync / Product Planning",
    fieldTime: "Meeting Time",
    fieldAsrModel: "ASR Model",
    asr2b: "2B BF16 (High accuracy, default)",
    asrNano: "Nano BF16 (Fastest)",
    asrTinyasr: "TinyASR (CPU lightweight ~35MB)",
    fieldLanguage: "Primary Language",
    langZhTw: "Traditional Chinese",
    langZhCn: "Simplified Chinese",
    langEn: "English",
    langJa: "日本語",
    langKo: "한국어",
    fieldLlmModel: "Summary LLM Model",
    fieldCustomInstructions: "Custom Summary Instructions (optional)",
    customInstructionsPlaceholder:
      "e.g., Highlight technical risks, action owners, and next week's schedule…",
    tabUpload: "1. Upload Audio (iPhone / Android / Desktop)",
    tabRecord: "2. Browser Mic Recording (Resilient)",
  },
  upload: {
    dropzoneMain: "Drag & drop audio/video here, or click to select",
    dropzoneSub: "Supports iPhone .m4a, Android recordings, .mp3, .wav, .mp4, .ogg, .webm, etc.",
    submit: "Upload & Generate Minutes",
    uploading: "Uploading…",
    parseError: "Failed to parse server response",
    uploadFailed: "Upload failed",
    networkError: "Network error: unable to upload audio.",
  },
  recorder: {
    start: "Start Recording",
    stop: "Stop Recording",
    retryNow: "Retry Now",
    finalizeRecovered: "Finalize & Generate Minutes",
    hint: "Packages 15s 16kHz mono WAV chunks in IndexedDB before upload",
    sessionActive: (idPrefix) => `Recording · ID: ${idPrefix}…`,
    sessionRecovered: (idPrefix) => `Resuming · ID: ${idPrefix}…`,
    sessionFinalized: (idPrefix) => `Uploaded & finalizing (${idPrefix}…)`,
    meterIdle: "Idle",
    meterActive: "Listening",
    meterSilent: "Silent",
    stopGuardPending: (count) =>
      `Recording stopped with ${count} chunk(s) still uploading. Finalization (is_final=true) will only be sent once all chunks succeed. Click “Retry Now” if waiting too long.`,
    stopGuardFinalizing:
      "All chunks uploaded. Sending final merge request (click “Retry Now” if it fails).",
    chunkTitle: (index) => `Chunk #${index}`,
    chunkPending: "Pending",
    chunkUploading: "Uploading",
    chunkUploaded: "Uploaded",
    chunkRetrying: (count, max, seconds) => `Retrying (${count}/${max} · ${seconds}s)`,
    chunkExhausted: "Max auto-retries reached; retry manually",
    chunkFailed: (count, max) => `Failed (${count}/${max})`,
    micUnsupported:
      "Microphone access is not supported in this browser context. Use Chrome or Safari on localhost/HTTPS.",
    workletUnsupported: "AudioWorklet is not supported in this browser.",
    noAudioCaptured: "No audio samples captured. Recording cancelled.",
    startError: "Failed to start microphone recording",
    stopError: "Failed to stop recording",
    idbError: "Failed to save audio chunk to IndexedDB",
    finalizeError: "Failed to send final merge request. Click “Retry Now”.",
  },
  result: {
    empty: "Select a meeting from the sidebar, or upload/record a new meeting above.",
    untitled: "Untitled Meeting",
    titlePlaceholder: "Enter meeting title…",
    metaTime: "Time",
    metaAsr: "ASR",
    metaLlm: "LLM",
    metaDuration: "Duration",
    saveStatusUnsaved: "Unsaved",
    saveStatusEditing: "Editing…",
    saveStatusSaving: "Saving…",
    saveStatusSaved: (time) => `Saved ${time}`,
    saveFailed: "Save failed",
    downloadMd: "Download .md",
    downloadTxt: "Download .txt",
    resummarizeModelTitle: "Summary LLM Model",
    resummarizeInstructionsPlaceholder: "Optional: custom instructions for re-summary…",
    resummarizeBtn: "Re-summarize with AI",
    resummarizeConfirmTitle: "Re-summarize with AI?",
    resummarizeConfirmDesc:
      "Re-running AI summarization will overwrite your current manual edits in the summary. This action cannot be undone.",
    resummarizeConfirmAction: "Overwrite & Re-summarize",
    resummarizeFailed: "Re-summarization failed",
    tabSummary: "AI Summary (Markdown)",
    tabTranscript: "Raw Transcript",
    summaryProcessing: (statusLabel) =>
      `Processing (${statusLabel}). Summary will appear automatically once ready…`,
    summaryRecording: "Waiting for recording chunks to upload and merge…",
    summaryEmpty: "No summary yet",
    transcriptPlaceholder: "No transcript yet. You can edit directly here…",
    transcriptProcessing: "Transcribing audio…",
  },
  status: {
    recording: "Recording",
    merging: "Merging",
    transcribing: "Transcribing",
    summarizing: "Summarizing",
    completed: "Completed",
    failed: "Failed",
  },
}

const JA: MeetingsMessages = {
  pageTitle: "会議議事録 & AI 要約",
  pageSubtitle: "音声アップロード・IndexedDB 耐障害マイク録音・WYSIWYG 編集＆5秒自動保存",
  history: {
    title: "会議履歴",
    empty: "会議記録はまだありません",
    loadError: "履歴の読み込みに失敗しました",
    untitled: "無題の会議",
    deleteTitle: "会議記録を削除",
    deleteDescription:
      "この会議記録を削除しますか？ディスク上の音声、文字起こし、要約もすべて削除されます。",
    deleteConfirm: "削除する",
    deleteFailed: "削除に失敗しました",
  },
  recovery: {
    title: "未完了の録音を検出しました — アップロード再開",
    description: (title, pendingCount, totalCount, sizeText) =>
      `「${title}」の未アップロードチャンクが ${pendingCount} 件（全 ${totalCount} 件、${sizeText}）ローカル IndexedDB に保存されています。`,
    resume: "アップロード再開",
    discard: "未完了データを破棄",
    discardTitle: "未完了の録音を破棄",
    discardDescription:
      "未アップロードの録音チャンクを破棄しますか？この操作は元に戻せません。",
    discardConfirm: "破棄する",
  },
  capture: {
    title: "新規会議を作成",
    llmLoading: "LLM モデル一覧を読み込み中…",
    llmReady: (model) => `既定の要約モデル：${model}`,
    llmDefaultReady: "LLM モデル準備完了",
    llmLoadFailed: "LLM 一覧の取得に失敗しました（バックエンド既定を使用）",
    defaultModelLabel: "既定モデル",
    backendDefaultModel: "バックエンド既定",
    fieldTitle: "会議タイトル（任意）",
    fieldTitlePlaceholder: "例：定例会議 / 製品企画ミーティング",
    fieldTime: "会議日時",
    fieldAsrModel: "音声認識モデル (ASR)",
    asr2b: "2B BF16（高精度・既定）",
    asrNano: "Nano BF16（高速）",
    asrTinyasr: "TinyASR（CPU 超軽量 ~35MB）",
    fieldLanguage: "主な言語",
    langZhTw: "中国語（繁体字）",
    langZhCn: "中国語（簡体字）",
    langEn: "English",
    langJa: "日本語",
    langKo: "한국어",
    fieldLlmModel: "要約 LLM モデル",
    fieldCustomInstructions: "カスタム要約指示（任意）",
    customInstructionsPlaceholder: "例：技術リスク、担当者、来週の予定を重点的にまとめて…",
    tabUpload: "1. 音声アップロード（iPhone / Android / PC）",
    tabRecord: "2. ブラウザマイク録音（自動再送対応）",
  },
  upload: {
    dropzoneMain: "音声・動画ファイルをドラッグ＆ドロップ、またはクリックして選択",
    dropzoneSub: "iPhone .m4a、Android 録音、.mp3、.wav、.mp4、.ogg、.webm などに対応",
    submit: "アップロードして議事録を作成",
    uploading: "アップロード中…",
    parseError: "サーバー応答の解析に失敗しました",
    uploadFailed: "アップロード失敗",
    networkError: "ネットワークエラーによりアップロードできませんでした。",
  },
  recorder: {
    start: "録音開始",
    stop: "録音停止",
    retryNow: "今すぐ再試行",
    finalizeRecovered: "完了して議事録を作成",
    hint: "15秒ごとに 16kHz モノラル WAV を生成し IndexedDB に保存",
    sessionActive: (idPrefix) => `録音中 · ID: ${idPrefix}…`,
    sessionRecovered: (idPrefix) => `再送中 · ID: ${idPrefix}…`,
    sessionFinalized: (idPrefix) => `アップロード完了・結合送信済み (${idPrefix}…)`,
    meterIdle: "待機中",
    meterActive: "集音中",
    meterSilent: "無音",
    stopGuardPending: (count) =>
      `録音を停止しました。残り ${count} 件のチャンクがアップロード待ちです。すべて完了後に結合リクエスト（is_final=true）を送信します。`,
    stopGuardFinalizing:
      "すべてのチャンクをアップロードしました。最終結合リクエストを送信中です。",
    chunkTitle: (index) => `チャンク #${index}`,
    chunkPending: "待機中",
    chunkUploading: "送信中",
    chunkUploaded: "送信済み",
    chunkRetrying: (count, max, seconds) => `再試行待ち (${count}/${max} · ${seconds}s)`,
    chunkExhausted: "自動再試行の上限に達しました。手動で再試行してください",
    chunkFailed: (count, max) => `失敗 (${count}/${max})`,
    micUnsupported:
      "このブラウザ環境ではマイクが利用できません。Chrome / Safari で localhost または HTTPS から開いてください。",
    workletUnsupported: "このブラウザは AudioWorklet に対応していません。",
    noAudioCaptured: "有効な音声が検出されなかったため録音をキャンセルしました。",
    startError: "マイク録音の開始に失敗しました",
    stopError: "録音停止中にエラーが発生しました",
    idbError: "IndexedDB への保存に失敗しました",
    finalizeError: "結合リクエストの送信に失敗しました。「今すぐ再試行」を押してください",
  },
  result: {
    empty: "左側から履歴を選択するか、上から音声アップロード／マイク録音を開始してください。",
    untitled: "無題の会議",
    titlePlaceholder: "会議タイトルを入力…",
    metaTime: "日時",
    metaAsr: "ASR",
    metaLlm: "LLM",
    metaDuration: "処理時間",
    saveStatusUnsaved: "未保存",
    saveStatusEditing: "編集中…",
    saveStatusSaving: "保存中…",
    saveStatusSaved: (time) => `保存済み ${time}`,
    saveFailed: "保存に失敗しました",
    downloadMd: ".md をダウンロード",
    downloadTxt: ".txt をダウンロード",
    resummarizeModelTitle: "要約 LLM モデル",
    resummarizeInstructionsPlaceholder: "任意：再要約のカスタム指示…",
    resummarizeBtn: "AI で再要約",
    resummarizeConfirmTitle: "AI で再要約しますか？",
    resummarizeConfirmDesc:
      "AI で再要約すると、現在の「AI 要約」への手動編集内容が上書きされ、元に戻せなくなります。",
    resummarizeConfirmAction: "上書きして再要約",
    resummarizeFailed: "再要約に失敗しました",
    tabSummary: "AI 要約 (Markdown)",
    tabTranscript: "文字起こし原文",
    summaryProcessing: (statusLabel) =>
      `処理中（${statusLabel}）。完了すると要約が自動的に表示されます…`,
    summaryRecording: "録音チャンクのアップロードと結合を待機中…",
    summaryEmpty: "要約はまだありません",
    transcriptPlaceholder: "文字起こしはまだありません。ここで直接編集できます…",
    transcriptProcessing: "音声を文字起こし中…",
  },
  status: {
    recording: "録音中",
    merging: "音声結合中",
    transcribing: "文字起こし中",
    summarizing: "AI 要約中",
    completed: "完了",
    failed: "失敗",
  },
}

const MEETINGS_TRANSLATIONS: Record<Locale, MeetingsMessages> = {
  "zh-TW": ZH_TW,
  en: EN,
  ja: JA,
}

export function getMeetingsMessages(locale: Locale): MeetingsMessages {
  return MEETINGS_TRANSLATIONS[locale] ?? ZH_TW
}
