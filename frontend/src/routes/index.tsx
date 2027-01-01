import * as React from "react"
import { createFileRoute } from "@tanstack/react-router"
import {
  ActivityIcon,
  CopyIcon,
  LanguagesIcon,
  MicIcon,
  SquareIcon,
  Trash2Icon,
  Volume2Icon,
} from "lucide-react"

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card"
import { Field, FieldLabel } from "@/components/ui/field"
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { Separator } from "@/components/ui/separator"
import { Switch } from "@/components/ui/switch"
import { toast } from "@/components/ui/toast"
import { fetchHealth, type HealthResponse, wsUrl } from "@/lib/api"
import {
  createMeetingPcmWorkletUrl,
  MEETING_PCM_WORKLET_PROCESSOR_NAME,
  TARGET_SAMPLE_RATE,
} from "@/lib/audio"
import { useI18n } from "@/lib/i18n"
import { useLiveI18n } from "@/lib/live-i18n"

export const Route = createFileRoute("/")({
  component: LiveTranscribePage,
})

type ConnectionState = "idle" | "loading" | "recording" | "error"

interface TranscriptSegment {
  id: string
  timestamp: string
  text: string
  translatedText: string | null
  durationS: number
  inferTimeS: number
  translateTimeS: number | null
}

interface WsTranscribeMessage {
  type: "ready" | "partial" | "final"
  model?: string
  text?: string
  translated_text?: string | null
  duration_s?: number
  infer_time_s?: number
  translate_time_s?: number | null
}

function LiveTranscribePage() {
  const { locale, t } = useI18n()
  const liveI18n = useLiveI18n()
  const copy = liveI18n.live

  const [health, setHealth] = React.useState<HealthResponse | null>(null)
  const [connState, setConnState] = React.useState<ConnectionState>("idle")
  const [statusLabel, setStatusLabel] = React.useState<string>("")
  const [errorMsg, setErrorMsg] = React.useState<string | null>(null)

  const [model, setModel] = React.useState<string>("nano")
  const [language, setLanguage] = React.useState<string>("zh")
  const [traditionalChinese, setTraditionalChinese] = React.useState<boolean>(true)
  const [translateTo, setTranslateTo] = React.useState<string>("")
  const [translateModel, setTranslateModel] = React.useState<string>("0.8b")

  const [meterPct, setMeterPct] = React.useState<number>(0)
  const [isSpeaking, setIsSpeaking] = React.useState<boolean>(false)
  const [segments, setSegments] = React.useState<TranscriptSegment[]>([])
  const [partialText, setPartialText] = React.useState<string>("")

  const wsRef = React.useRef<WebSocket | null>(null)
  const audioCtxRef = React.useRef<AudioContext | null>(null)
  const mediaStreamRef = React.useRef<MediaStream | null>(null)
  const workletNodeRef = React.useRef<AudioWorkletNode | null>(null)
  const workletUrlRef = React.useRef<string | null>(null)
  const isRecordingRef = React.useRef<boolean>(false)
  const feedEndRef = React.useRef<HTMLDivElement | null>(null)

  React.useEffect(() => {
    let active = true
    fetchHealth()
      .then((data) => {
        if (active) setHealth(data)
      })
      .catch(() => {
        // Health check is informational; live WS errors are surfaced directly.
      })
    return () => {
      active = false
    }
  }, [])

  React.useEffect(() => {
    feedEndRef.current?.scrollIntoView({ behavior: "smooth", block: "end" })
  }, [segments, partialText])

  const cleanupAudioAndSocket = React.useCallback((commitBeforeClose: boolean) => {
    isRecordingRef.current = false
    setMeterPct(0)
    setIsSpeaking(false)

    if (workletNodeRef.current) {
      try {
        workletNodeRef.current.port.onmessage = null
        workletNodeRef.current.disconnect()
      } catch {
        // Ignore disconnect errors during teardown
      }
      workletNodeRef.current = null
    }

    if (workletUrlRef.current) {
      URL.revokeObjectURL(workletUrlRef.current)
      workletUrlRef.current = null
    }

    if (audioCtxRef.current) {
      audioCtxRef.current.close().catch(() => {})
      audioCtxRef.current = null
    }

    if (mediaStreamRef.current) {
      for (const track of mediaStreamRef.current.getTracks()) {
        track.stop()
      }
      mediaStreamRef.current = null
    }

    const ws = wsRef.current
    if (ws) {
      wsRef.current = null
      if (commitBeforeClose && ws.readyState === WebSocket.OPEN) {
        try {
          ws.send(JSON.stringify({ type: "commit" }))
        } catch {
          // Ignore send errors on closing socket
        }
        window.setTimeout(() => {
          try {
            ws.close()
          } catch {
            // Ignore close errors
          }
        }, 350)
      } else {
        try {
          ws.close()
        } catch {
          // Ignore close errors
        }
      }
    }
  }, [])

  React.useEffect(() => {
    return () => {
      cleanupAudioAndSocket(false)
    }
  }, [cleanupAudioAndSocket])

  const stopRecording = React.useCallback(
    (keepError = false) => {
      cleanupAudioAndSocket(!keepError)
      if (keepError) {
        setConnState("error")
        setStatusLabel(copy.connectionFailed)
      } else {
        setConnState("idle")
        setStatusLabel(copy.standby)
      }
    },
    [cleanupAudioAndSocket, copy.connectionFailed, copy.standby]
  )

  const pushConfig = React.useCallback(
    (next: {
      model: string
      language: string
      traditionalChinese: boolean
      translateTo: string
      translateModel: string
    }) => {
      const ws = wsRef.current
      if (!ws || ws.readyState !== WebSocket.OPEN) return
      setConnState("loading")
      setStatusLabel(copy.switchingConfig)
      ws.send(
        JSON.stringify({
          type: "config",
          model: next.model,
          language: next.language,
          traditional_chinese: next.traditionalChinese,
          translate_to: next.translateTo || null,
          translate_model: next.translateModel,
        })
      )
    },
    [copy.switchingConfig]
  )

  const startRecording = React.useCallback(async () => {
    setErrorMsg(null)
    if (
      typeof window === "undefined" ||
      !navigator.mediaDevices ||
      !navigator.mediaDevices.getUserMedia
    ) {
      throw new Error(copy.micUnsupported)
    }

    const params = new URLSearchParams({
      model,
      language,
      traditional_chinese: String(traditionalChinese),
      translate_model: translateModel,
    })
    if (translateTo) {
      params.set("translate_to", translateTo)
    }

    setConnState("loading")
    setStatusLabel(copy.connecting)

    const socket = new WebSocket(
      wsUrl(`/api/v1/ws/transcribe?${params.toString()}`)
    )
    socket.binaryType = "arraybuffer"
    wsRef.current = socket

    await new Promise<void>((resolve, reject) => {
      let settled = false
      socket.onopen = () => {
        settled = true
        resolve()
      }
      socket.onerror = () => {
        if (!settled) {
          settled = true
          reject(new Error(copy.wsConnectError))
        }
      }
      socket.onclose = (ev) => {
        if (!settled) {
          settled = true
          reject(new Error(`${copy.wsClosedError} (code=${ev.code})`))
        } else if (isRecordingRef.current) {
          setErrorMsg(`${copy.wsClosedError} (code=${ev.code})`)
          stopRecording(true)
        }
      }
    })

    socket.onmessage = (ev) => {
      let msg: WsTranscribeMessage
      try {
        msg = JSON.parse(String(ev.data)) as WsTranscribeMessage
      } catch {
        return
      }
      if (msg.type === "ready") {
        setConnState("recording")
        setStatusLabel(`${copy.listening} (${msg.model ?? model})`)
      } else if (msg.type === "partial") {
        setPartialText(msg.text ?? "")
      } else if (msg.type === "final") {
        setPartialText("")
        const text = (msg.text ?? "").trim()
        if (text) {
          const timestamp = new Date().toLocaleTimeString(locale, {
            hour12: false,
          })
          setSegments((prev) => [
            ...prev,
            {
              id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
              timestamp,
              text,
              translatedText: msg.translated_text ?? null,
              durationS: msg.duration_s ?? 0,
              inferTimeS: msg.infer_time_s ?? 0,
              translateTimeS: msg.translate_time_s ?? null,
            },
          ])
        }
      }
    }

    socket.onerror = () => {
      setErrorMsg(copy.wsRuntimeError)
      if (isRecordingRef.current) {
        stopRecording(true)
      }
    }

    const stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        echoCancellation: true,
        noiseSuppression: true,
        channelCount: 1,
      },
    })
    mediaStreamRef.current = stream

    const AudioCtx = window.AudioContext
    const audioCtx = new AudioCtx({ sampleRate: TARGET_SAMPLE_RATE })
    audioCtxRef.current = audioCtx

    const workletUrl = createMeetingPcmWorkletUrl()
    workletUrlRef.current = workletUrl
    await audioCtx.audioWorklet.addModule(workletUrl)

    const source = audioCtx.createMediaStreamSource(stream)
    const workletNode = new AudioWorkletNode(
      audioCtx,
      MEETING_PCM_WORKLET_PROCESSOR_NAME
    )
    workletNodeRef.current = workletNode

    workletNode.port.onmessage = (event: MessageEvent) => {
      const payload = event.data as {
        type?: string
        buffer?: ArrayBuffer
        rms?: number
      }
      if (payload?.type !== "pcm" || !payload.buffer) return
      const rms = payload.rms ?? 0
      setMeterPct(Math.min(100, Math.round(rms * 450)))
      setIsSpeaking(rms >= 0.012)

      const activeSocket = wsRef.current
      if (activeSocket && activeSocket.readyState === WebSocket.OPEN) {
        activeSocket.send(payload.buffer)
      }
    }

    const silentGain = audioCtx.createGain()
    silentGain.gain.value = 0

    source.connect(workletNode)
    workletNode.connect(silentGain)
    silentGain.connect(audioCtx.destination)

    isRecordingRef.current = true
  }, [
    copy.connecting,
    copy.listening,
    copy.micUnsupported,
    copy.wsClosedError,
    copy.wsConnectError,
    copy.wsRuntimeError,
    language,
    locale,
    model,
    stopRecording,
    traditionalChinese,
    translateModel,
    translateTo,
  ])

  const handleToggleRecording = () => {
    if (connState === "recording" || connState === "loading") {
      stopRecording(false)
      return
    }
    startRecording().catch((err: unknown) => {
      const msg = err instanceof Error ? err.message : String(err)
      setErrorMsg(`${copy.startFailed}: ${msg}`)
      stopRecording(true)
    })
  }

  const handleClear = () => {
    setSegments([])
    setPartialText("")
    if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify({ type: "clear" }))
    }
  }

  const handleCopyAll = async () => {
    const lines = segments
      .map((seg) =>
        seg.translatedText
          ? `${seg.text}\n${seg.translatedText}`
          : seg.text
      )
      .filter(Boolean)
    if (partialText.trim()) {
      lines.push(partialText.trim())
    }
    if (lines.length === 0) return

    await navigator.clipboard.writeText(lines.join("\n"))
    toast.add({
      title: copy.copiedToast,
      type: "success",
    })
  }

  const modelLabels: Record<string, string> = {
    nano: copy.modelNano,
    "2b": copy.model2b,
    tinyasr: copy.modelTinyasr,
  }

  const languageLabels: Record<string, string> = {
    zh: "中文 (zh)",
    en: "English (en)",
    ja: "日本語 (ja)",
    ko: "한국어 (ko)",
  }

  const translateLabels: Record<string, string> = {
    "": copy.translateNone,
    "zh-TW": "→ 繁體中文",
    en: "→ English",
    ja: "→ 日本語",
    ko: "→ 한국어",
  }

  const translateModelLabels: Record<string, string> = {
    "0.8b": "PLaMo 3 0.8B MLX",
    "2b": "PLaMo 3 2B MLX",
    "8b": "PLaMo 3 8B MLX",
  }

  const isActive = connState === "recording" || connState === "loading"
  const badgeVariant =
    connState === "recording"
      ? "default"
      : connState === "error"
        ? "destructive"
        : "secondary"

  const displayedStatus = statusLabel || copy.standby

  return (
    <div className="flex flex-col gap-6">
      <Card>
        <CardHeader>
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="flex flex-col gap-1">
              <CardTitle className="flex items-center gap-2 text-lg">
                <MicIcon className="size-4 text-primary" />
                <span>{copy.title}</span>
              </CardTitle>
              <CardDescription>{copy.subtitle}</CardDescription>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {health?.active_model ? (
                <Badge variant="outline">
                  <span>{copy.activeModel}:</span>
                  <span>{health.active_model}</span>
                </Badge>
              ) : null}
              <Badge variant={badgeVariant}>
                <ActivityIcon data-icon="inline-start" />
                <span>{displayedStatus}</span>
              </Badge>
            </div>
          </div>
        </CardHeader>

        <CardContent className="flex flex-col gap-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <Button
                type="button"
                variant={isActive ? "destructive" : "default"}
                onClick={handleToggleRecording}
              >
                {isActive ? (
                  <SquareIcon data-icon="inline-start" />
                ) : (
                  <MicIcon data-icon="inline-start" />
                )}
                <span>{isActive ? copy.stopMic : copy.startMic}</span>
              </Button>
            </div>

            <div className="flex items-center gap-2">
              <Button
                type="button"
                variant="outline"
                disabled={segments.length === 0 && !partialText.trim()}
                onClick={() => {
                  void handleCopyAll()
                }}
              >
                <CopyIcon data-icon="inline-start" />
                <span>{copy.copyAll}</span>
              </Button>
              <Button
                type="button"
                variant="outline"
                disabled={segments.length === 0 && !partialText.trim()}
                onClick={handleClear}
              >
                <Trash2Icon data-icon="inline-start" />
                <span>{copy.clear}</span>
              </Button>
            </div>
          </div>

          <Separator />

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-5">
            <Field>
              <FieldLabel>{copy.modelLabel}</FieldLabel>
              <Select
                value={model}
                onValueChange={(val) => {
                  if (!val) return
                  setModel(val)
                  pushConfig({
                    model: val,
                    language,
                    traditionalChinese,
                    translateTo,
                    translateModel,
                  })
                }}
              >
                <SelectTrigger className="w-full">
                  <SelectValue>{modelLabels[model] ?? model}</SelectValue>
                </SelectTrigger>
                <SelectContent>
                  <SelectGroup>
                    <SelectItem value="nano">{copy.modelNano}</SelectItem>
                    <SelectItem value="2b">{copy.model2b}</SelectItem>
                    <SelectItem value="tinyasr">{copy.modelTinyasr}</SelectItem>
                  </SelectGroup>
                </SelectContent>
              </Select>
            </Field>

            <Field>
              <FieldLabel>{copy.languageLabel}</FieldLabel>
              <Select
                value={language}
                onValueChange={(val) => {
                  if (!val) return
                  setLanguage(val)
                  pushConfig({
                    model,
                    language: val,
                    traditionalChinese,
                    translateTo,
                    translateModel,
                  })
                }}
              >
                <SelectTrigger className="w-full">
                  <SelectValue>{languageLabels[language] ?? language}</SelectValue>
                </SelectTrigger>
                <SelectContent>
                  <SelectGroup>
                    <SelectItem value="zh">中文 (zh)</SelectItem>
                    <SelectItem value="en">English (en)</SelectItem>
                    <SelectItem value="ja">日本語 (ja)</SelectItem>
                    <SelectItem value="ko">한국어 (ko)</SelectItem>
                  </SelectGroup>
                </SelectContent>
              </Select>
            </Field>

            <Field>
              <FieldLabel>{copy.translateToLabel}</FieldLabel>
              <Select
                value={translateTo}
                onValueChange={(val) => {
                  if (val === null) return
                  setTranslateTo(val)
                  pushConfig({
                    model,
                    language,
                    traditionalChinese,
                    translateTo: val,
                    translateModel,
                  })
                }}
              >
                <SelectTrigger className="w-full">
                  <SelectValue>
                    {translateLabels[translateTo] ?? translateTo}
                  </SelectValue>
                </SelectTrigger>
                <SelectContent>
                  <SelectGroup>
                    <SelectItem value="">{copy.translateNone}</SelectItem>
                    <SelectItem value="zh-TW">→ 繁體中文</SelectItem>
                    <SelectItem value="en">→ English</SelectItem>
                    <SelectItem value="ja">→ 日本語</SelectItem>
                    <SelectItem value="ko">→ 한국어</SelectItem>
                  </SelectGroup>
                </SelectContent>
              </Select>
            </Field>

            <Field>
              <FieldLabel>{copy.translateModelLabel}</FieldLabel>
              <Select
                value={translateModel}
                onValueChange={(val) => {
                  if (!val) return
                  setTranslateModel(val)
                  pushConfig({
                    model,
                    language,
                    traditionalChinese,
                    translateTo,
                    translateModel: val,
                  })
                }}
              >
                <SelectTrigger className="w-full">
                  <SelectValue>
                    {translateModelLabels[translateModel] ?? translateModel}
                  </SelectValue>
                </SelectTrigger>
                <SelectContent>
                  <SelectGroup>
                    <SelectItem value="0.8b">PLaMo 3 0.8B MLX</SelectItem>
                    <SelectItem value="2b">PLaMo 3 2B MLX</SelectItem>
                    <SelectItem value="8b">PLaMo 3 8B MLX</SelectItem>
                  </SelectGroup>
                </SelectContent>
              </Select>
            </Field>

            <Field>
              <FieldLabel htmlFor="live-tc-switch">{copy.tcLabel}</FieldLabel>
              <div className="flex h-8 items-center justify-between rounded-lg border border-input px-2.5">
                <span className="text-xs text-muted-foreground">OpenCC</span>
                <Switch
                  id="live-tc-switch"
                  checked={traditionalChinese}
                  onCheckedChange={(checked) => {
                    setTraditionalChinese(checked)
                    pushConfig({
                      model,
                      language,
                      traditionalChinese: checked,
                      translateTo,
                      translateModel,
                    })
                  }}
                />
              </div>
            </Field>
          </div>

          <div className="flex items-center gap-3">
            <Volume2Icon className="size-4 shrink-0 text-muted-foreground" />
            <div
              role="progressbar"
              aria-label={copy.micLevel}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={meterPct}
              className="h-2 flex-1 overflow-hidden rounded-full border bg-muted"
            >
              <div
                className="h-full bg-primary transition-all duration-75"
                style={{ width: `${meterPct}%` }}
              />
            </div>
            <span className="min-w-16 text-right text-xs text-muted-foreground">
              {isSpeaking ? copy.speaking : copy.silent}
            </span>
          </div>

          {errorMsg ? (
            <Alert variant="destructive">
              <AlertTitle>{t("common.error")}</AlertTitle>
              <AlertDescription>{errorMsg}</AlertDescription>
            </Alert>
          ) : null}
        </CardContent>
      </Card>

      <Card>
        <CardContent className="flex min-h-96 max-h-[60vh] flex-col gap-3 overflow-y-auto pt-6">
          {segments.length === 0 && !partialText ? (
            <div className="my-auto py-12 text-center text-sm text-muted-foreground">
              {copy.emptyHint}
            </div>
          ) : null}

          {segments.map((seg) => (
            <div
              key={seg.id}
              className="flex flex-col gap-1.5 rounded-xl border bg-muted/30 p-3.5"
            >
              <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                <span>{seg.timestamp}</span>
                <span>·</span>
                <span>
                  {copy.audioDuration} {seg.durationS}s
                </span>
                <span>·</span>
                <span>
                  {copy.inferTime} {seg.inferTimeS}s
                </span>
                {seg.translateTimeS != null ? (
                  <>
                    <span>·</span>
                    <span>
                      {copy.translateTime} {seg.translateTimeS}s
                    </span>
                  </>
                ) : null}
              </div>
              <p className="text-base leading-relaxed text-foreground">
                {seg.text}
              </p>
              {seg.translatedText ? (
                <p className="flex items-start gap-1.5 text-sm leading-relaxed text-primary">
                  <LanguagesIcon className="mt-1 size-3.5 shrink-0" />
                  <span>{seg.translatedText}</span>
                </p>
              ) : null}
            </div>
          ))}

          {partialText ? (
            <div className="flex flex-col gap-1.5 rounded-xl border border-dashed border-primary/50 bg-primary/5 p-3.5">
              <div className="flex items-center gap-2">
                <Badge variant="secondary">{copy.partialBadge}</Badge>
              </div>
              <p className="text-base leading-relaxed text-foreground">
                {partialText}
              </p>
            </div>
          ) : null}

          <div ref={feedEndRef} />
        </CardContent>
      </Card>
    </div>
  )
}
