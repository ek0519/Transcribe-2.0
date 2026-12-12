import * as React from "react"

export type Locale = "zh-TW" | "en" | "ja"

export const DEFAULT_LOCALE: Locale = "zh-TW"
export const LOCALE_STORAGE_KEY = "transcribe_locale"

export const LOCALE_OPTIONS: ReadonlyArray<{
  value: Locale
  label: string
  shortLabel: string
}> = [
  { value: "zh-TW", label: "繁體中文", shortLabel: "繁中" },
  { value: "en", label: "English", shortLabel: "EN" },
  { value: "ja", label: "日本語", shortLabel: "日本語" },
]

export interface TranslationDictionary {
  app: {
    name: string
    subtitle: string
  }
  nav: {
    live: string
    meetings: string
    subtitles: string
    docs: string
    language: string
  }
  common: {
    loading: string
    save: string
    saving: string
    saved: string
    cancel: string
    confirm: string
    delete: string
    copy: string
    copied: string
    clear: string
    download: string
    upload: string
    start: string
    stop: string
    retry: string
    refresh: string
    error: string
    status: string
    ready: string
    connected: string
    disconnected: string
    model: string
    language: string
    traditionalChinese: string
    translation: string
    none: string
    editing: string
    savedAt: string
    unsavedChanges: string
  }
}

export const TRANSLATIONS: Record<Locale, TranslationDictionary> = {
  "zh-TW": {
    app: {
      name: "Transcribe 2.0",
      subtitle: "Apple Silicon 本機即時語音轉錄與會議紀要",
    },
    nav: {
      live: "即時收音",
      meetings: "會議紀要",
      subtitles: "OBS 字幕",
      docs: "API 文件",
      language: "介面語言",
    },
    common: {
      loading: "載入中…",
      save: "儲存",
      saving: "儲存中…",
      saved: "已儲存",
      cancel: "取消",
      confirm: "確認",
      delete: "刪除",
      copy: "複製",
      copied: "已複製",
      clear: "清除",
      download: "下載",
      upload: "上傳",
      start: "開始",
      stop: "停止",
      retry: "重試",
      refresh: "重新整理",
      error: "發生錯誤",
      status: "狀態",
      ready: "就緒",
      connected: "已連線",
      disconnected: "已中斷",
      model: "ASR 模型",
      language: "語音語言",
      traditionalChinese: "繁體中文 (s2tw)",
      translation: "即時翻譯",
      none: "無",
      editing: "編輯中…",
      savedAt: "已儲存",
      unsavedChanges: "尚有未儲存的變更",
    },
  },
  en: {
    app: {
      name: "Transcribe 2.0",
      subtitle: "Local Apple Silicon Live ASR & Meeting Minutes",
    },
    nav: {
      live: "Live Mic",
      meetings: "Meetings",
      subtitles: "OBS Subtitles",
      docs: "API Docs",
      language: "UI Language",
    },
    common: {
      loading: "Loading…",
      save: "Save",
      saving: "Saving…",
      saved: "Saved",
      cancel: "Cancel",
      confirm: "Confirm",
      delete: "Delete",
      copy: "Copy",
      copied: "Copied",
      clear: "Clear",
      download: "Download",
      upload: "Upload",
      start: "Start",
      stop: "Stop",
      retry: "Retry",
      refresh: "Refresh",
      error: "Error",
      status: "Status",
      ready: "Ready",
      connected: "Connected",
      disconnected: "Disconnected",
      model: "ASR Model",
      language: "Spoken Language",
      traditionalChinese: "Traditional Chinese (s2tw)",
      translation: "Translation",
      none: "None",
      editing: "Editing…",
      savedAt: "Saved",
      unsavedChanges: "Unsaved changes",
    },
  },
  ja: {
    app: {
      name: "Transcribe 2.0",
      subtitle: "Apple Silicon ローカル音声認識＆議事録",
    },
    nav: {
      live: "ライブ音声",
      meetings: "会議議事録",
      subtitles: "OBS 字幕",
      docs: "API ドキュメント",
      language: "表示言語",
    },
    common: {
      loading: "読み込み中…",
      save: "保存",
      saving: "保存中…",
      saved: "保存済み",
      cancel: "キャンセル",
      confirm: "確認",
      delete: "削除",
      copy: "コピー",
      copied: "コピーしました",
      clear: "クリア",
      download: "ダウンロード",
      upload: "アップロード",
      start: "開始",
      stop: "停止",
      retry: "再試行",
      refresh: "更新",
      error: "エラー",
      status: "ステータス",
      ready: "準備完了",
      connected: "接続済み",
      disconnected: "切断",
      model: "ASR モデル",
      language: "音声言語",
      traditionalChinese: "繁体字中国語 (s2tw)",
      translation: "翻訳",
      none: "なし",
      editing: "編集中…",
      savedAt: "保存済み",
      unsavedChanges: "未保存の変更があります",
    },
  },
}

type NestedKeyOf<T> = {
  [K in keyof T & string]: T[K] extends Record<string, string>
    ? `${K}.${keyof T[K] & string}`
    : never
}[keyof T & string]

export type TranslationKey = NestedKeyOf<TranslationDictionary>

function isLocale(value: unknown): value is Locale {
  return value === "zh-TW" || value === "en" || value === "ja"
}

function readStoredLocale(): Locale {
  if (typeof window === "undefined") return DEFAULT_LOCALE
  try {
    const stored = window.localStorage.getItem(LOCALE_STORAGE_KEY)
    return isLocale(stored) ? stored : DEFAULT_LOCALE
  } catch {
    return DEFAULT_LOCALE
  }
}

export interface I18nContextValue {
  locale: Locale
  setLocale: (locale: Locale) => void
  messages: TranslationDictionary
  t: (key: TranslationKey) => string
}

const I18nContext = React.createContext<I18nContextValue | null>(null)

export function I18nProvider({ children }: { children: React.ReactNode }) {
  const [locale, setLocaleState] = React.useState<Locale>(DEFAULT_LOCALE)

  React.useEffect(() => {
    const stored = readStoredLocale()
    setLocaleState(stored)
    document.documentElement.lang = stored
  }, [])

  const setLocale = React.useCallback((next: Locale) => {
    setLocaleState(next)
    if (typeof window !== "undefined") {
      try {
        window.localStorage.setItem(LOCALE_STORAGE_KEY, next)
      } catch {
        // Ignore storage errors (e.g., private browsing quota)
      }
      document.documentElement.lang = next
    }
  }, [])

  const messages = TRANSLATIONS[locale]

  const t = React.useCallback(
    (key: TranslationKey): string => {
      const [section, item] = key.split(".") as [
        keyof TranslationDictionary,
        string,
      ]
      const group = messages[section] as Record<string, string> | undefined
      return group?.[item] ?? key
    },
    [messages]
  )

  const value = React.useMemo<I18nContextValue>(
    () => ({ locale, setLocale, messages, t }),
    [locale, setLocale, messages, t]
  )

  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>
}

export function useI18n(): I18nContextValue {
  const ctx = React.useContext(I18nContext)
  if (!ctx) {
    throw new Error("useI18n must be used within an I18nProvider")
  }
  return ctx
}
