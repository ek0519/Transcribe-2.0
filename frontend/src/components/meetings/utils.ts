import type { MeetingStatus } from "@/lib/api"
import type { Locale } from "@/lib/i18n"
import type { MeetingMetaPayload } from "@/lib/meeting-idb"

export type PrimaryLanguageOption = "zh-TW" | "zh-CN" | "en" | "ja" | "ko"

export interface MeetingFormValues {
  title: string
  meetingTime: string
  asrModel: "2b" | "nano" | "tinyasr"
  primaryLang: PrimaryLanguageOption
  llmModel: string
  customInstructions: string
}

export function pad2(n: number): string {
  return String(n).padStart(2, "0")
}

export function toLocalDatetimeInputValue(d: Date = new Date()): string {
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}T${pad2(d.getHours())}:${pad2(d.getMinutes())}`
}

export function formatDuration(sec: number): string {
  const s = Math.max(0, Math.floor(sec))
  const h = Math.floor(s / 3600)
  const m = Math.floor((s % 3600) / 60)
  const rem = s % 60
  return `${pad2(h)}:${pad2(m)}:${pad2(rem)}`
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`
}

export function formatDateStr(iso: string | null | undefined, locale: Locale): string {
  if (!iso) return ""
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return iso
  const intlLocale = locale === "zh-TW" ? "zh-TW" : locale === "ja" ? "ja-JP" : "en-US"
  return d.toLocaleString(intlLocale, { hour12: false })
}

export function formatTimeHHMMSS(d: Date = new Date()): string {
  return `${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}`
}

export function getLanguagePayload(primaryLang: PrimaryLanguageOption): {
  language: string
  traditional_chinese: boolean
} {
  if (primaryLang === "zh-TW") {
    return { language: "zh", traditional_chinese: true }
  }
  if (primaryLang === "zh-CN") {
    return { language: "zh", traditional_chinese: false }
  }
  return { language: primaryLang, traditional_chinese: true }
}

export function buildMeetingMetaPayload(
  values: MeetingFormValues
): MeetingMetaPayload {
  const { language, traditional_chinese } = getLanguagePayload(values.primaryLang)
  return {
    title: values.title.trim() || null,
    meeting_time: values.meetingTime || null,
    model: values.asrModel,
    language,
    traditional_chinese,
    llm_model: values.llmModel || null,
    custom_instructions: values.customInstructions.trim() || null,
  }
}

export function isTerminalStatus(status: MeetingStatus): boolean {
  return status === "completed" || status === "failed"
}

export function isProcessingStatus(status: MeetingStatus): boolean {
  return (
    status === "merging" ||
    status === "transcribing" ||
    status === "summarizing"
  )
}

export const AUTO_SAVE_IDLE_MS = 5000

export interface IdleDebouncer<TArgs extends unknown[]> {
  schedule: (...args: TArgs) => void
  cancel: () => void
  flush: () => void
  isPending: () => boolean
}

/**
 * Creates an idle debouncer that invokes `fn` only after `delayMs` milliseconds
 * have elapsed since the most recent `schedule` call.
 */
export function createIdleDebouncer<TArgs extends unknown[]>(
  fn: (...args: TArgs) => void | Promise<void>,
  delayMs: number = AUTO_SAVE_IDLE_MS
): IdleDebouncer<TArgs> {
  let timer: ReturnType<typeof setTimeout> | null = null
  let latestArgs: TArgs | null = null

  const cancel = () => {
    if (timer !== null) {
      clearTimeout(timer)
      timer = null
    }
    latestArgs = null
  }

  const flush = () => {
    if (timer !== null) {
      clearTimeout(timer)
      timer = null
    }
    if (latestArgs !== null) {
      const args = latestArgs
      latestArgs = null
      void fn(...args)
    }
  }

  const schedule = (...args: TArgs) => {
    if (timer !== null) {
      clearTimeout(timer)
    }
    latestArgs = args
    timer = setTimeout(() => {
      timer = null
      const argsToRun = latestArgs
      latestArgs = null
      if (argsToRun !== null) {
        void fn(...argsToRun)
      }
    }, delayMs)
  }

  const isPending = () => timer !== null

  return { schedule, cancel, flush, isPending }
}
