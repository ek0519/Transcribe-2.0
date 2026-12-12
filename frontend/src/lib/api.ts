export type MeetingStatus =
  | "recording"
  | "merging"
  | "transcribing"
  | "summarizing"
  | "completed"
  | "failed"

export interface MeetingResponse {
  meeting_id: string
  status: MeetingStatus
  source_type: string
  source: string | null
  title: string | null
  meeting_time: string
  model: string
  language: string
  traditional_chinese: boolean
  llm_model: string | null
  custom_instructions: string | null
  created_at: string
  updated_at: string
  chunks_received: number
  received_chunks: number[]
  load_time_s: number | null
  infer_time_s: number | null
  summarize_time_s: number | null
  generation_tps: number | null
  transcript: string | null
  summary: string | null
  audio_path: string | null
  transcript_path: string | null
  summary_path: string | null
  error: string | null
}

export interface MeetingUpdateRequest {
  title?: string | null
  summary?: string | null
  transcript?: string | null
}

export interface MeetingSummarizeRequest {
  llm_model?: string | null
  custom_instructions?: string | null
}

export interface LLMModelsResponse {
  default_model: string
  models: string[]
}

export interface HealthResponse {
  status: string
  active_model: string | NoneOrString
  available_aliases: Record<string, string>
  active_translate_model: string | null
  available_translate_aliases: Record<string, string>
}

type NoneOrString = string | null

export interface ObsStatus {
  running: boolean
  udp_url: string
  model: string
  language: string
  traditional_chinese: boolean
  translate_to: string | null
  translate_model: string | null
  chunks_received: number
  last_rms: number
  last_error: string | null
}

function getConfiguredApiBase(): string {
  const raw = import.meta.env.VITE_API_BASE
  if (typeof raw !== "string") return ""
  return raw.trim().replace(/\/+$/, "")
}

/**
 * Build a full HTTP API URL.
 * When VITE_API_BASE is unset, returns a same-origin path (proxied by Vite in dev).
 */
export function apiUrl(path: string): string {
  const normalized = path.startsWith("/") ? path : `/${path}`
  const base = getConfiguredApiBase()
  return base ? `${base}${normalized}` : normalized
}

/**
 * Build a WebSocket URL for a given path (e.g. `/api/v1/ws/transcribe`).
 * Derives `ws:` / `wss:` from `VITE_API_BASE` if set, otherwise from `window.location`.
 */
export function wsUrl(path: string): string {
  const normalized = path.startsWith("/") ? path : `/${path}`
  const base = getConfiguredApiBase()
  if (base) {
    const url = new URL(base)
    const proto = url.protocol === "https:" ? "wss:" : "ws:"
    return `${proto}//${url.host}${normalized}`
  }
  if (typeof window === "undefined") {
    return `ws://127.0.0.1:8000${normalized}`
  }
  const proto = window.location.protocol === "https:" ? "wss:" : "ws:"
  return `${proto}//${window.location.host}${normalized}`
}

export class ApiError extends Error {
  readonly status: number
  readonly detail: string

  constructor(status: number, detail: string) {
    super(detail)
    this.name = "ApiError"
    this.status = status
    this.detail = detail
  }
}

export async function apiFetch<T>(
  path: string,
  init?: RequestInit
): Promise<T> {
  const headers = new Headers(init?.headers)
  if (
    init?.body &&
    typeof init.body === "string" &&
    !headers.has("Content-Type")
  ) {
    headers.set("Content-Type", "application/json")
  }

  const res = await fetch(apiUrl(path), {
    ...init,
    headers,
  })

  if (!res.ok) {
    let detail = `${res.status} ${res.statusText}`
    try {
      const data = (await res.json()) as { detail?: unknown }
      if (typeof data?.detail === "string") {
        detail = data.detail
      } else if (data?.detail !== undefined) {
        detail = JSON.stringify(data.detail)
      }
    } catch {
      const text = await res.text().catch(() => "")
      if (text) detail = text
    }
    throw new ApiError(res.status, detail)
  }

  if (res.status === 204) {
    return undefined as T
  }

  return (await res.json()) as T
}

export function fetchHealth(): Promise<HealthResponse> {
  return apiFetch<HealthResponse>("/api/v1/health")
}

export function fetchLLMModels(): Promise<LLMModelsResponse> {
  return apiFetch<LLMModelsResponse>("/api/v1/meetings/llm-models")
}

export function fetchObsStatus(): Promise<ObsStatus> {
  return apiFetch<ObsStatus>("/api/v1/obs/stream/status")
}
