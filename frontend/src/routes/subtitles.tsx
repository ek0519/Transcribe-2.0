import * as React from "react"
import { createFileRoute } from "@tanstack/react-router"
import {
  ActivityIcon,
  CaptionsIcon,
  CopyIcon,
  ExternalLinkIcon,
  MicIcon,
  RadioIcon,
  SquareIcon,
  Trash2Icon,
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
import { Input } from "@/components/ui/input"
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
import { apiFetch, fetchObsStatus, wsUrl } from "@/lib/api"
import {
  createMeetingPcmWorkletUrl,
  MEETING_PCM_WORKLET_PROCESSOR_NAME,
  TARGET_SAMPLE_RATE,
} from "@/lib/audio"
import { useI18n } from "@/lib/i18n"
import { useLiveI18n } from "@/lib/live-i18n"

export const Route = createFileRoute("/subtitles")({
  component: SubtitlesControlPage,
})

type ActiveSource = "obs" | "mic" | null

interface SubtitleItem {
  text: string
  translated_text?: string | null
}

interface WsSubtitleMessage {
  type: "ready" | "partial" | "final" | "clear"
  text?: string
  translated_text?: string | null
}

function SubtitlesControlPage() {
  const { t } = useI18n()
  const liveI18n = useLiveI18n()
  const copy = liveI18n.subtitles

  const [activeSource, setActiveSource] = React.useState<ActiveSource>(null)
  const [isBusy, setIsBusy] = React.useState<boolean>(false)
  const [statusMode, setStatusMode] = React.useState<"idle" | "loading" | "live">(
    "idle"
  )
  const [statusLabel, setStatusLabel] = React.useState<string>("")
  const [errorMsg, setErrorMsg] = React.useState<string | null>(null)

  const [model, setModel] = React.useState<string>("2b")
  const [inLang, setInLang] = React.useState<string>("en")
  const [traditionalChinese, setTraditionalChinese] =
    React.useState<boolean>(true)
  const [translateEnabled, setTranslateEnabled] = React.useState<boolean>(false)
  const [outLang, setOutLang] = React.useState<string>("zh-TW")
  const [translateModel, setTranslateModel] = React.useState<string>("0.8b")
  const [udpUrl, setUdpUrl] = React.useState<string>("udp://0.0.0.0:9001")

  const [latestFinal, setLatestFinal] = React.useState<SubtitleItem | null>(null)
  const [partial, setPartial] = React.useState<SubtitleItem | null>(null)
  const [origin, setOrigin] = React.useState<string>("")

  const wsRef = React.useRef<WebSocket | null>(null)
  const obsPollRef = React.useRef<number | null>(null)
  const audioCtxRef = React.useRef<AudioContext | null>(null)
  const mediaStreamRef = React.useRef<MediaStream | null>(null)
  const workletNodeRef = React.useRef<AudioWorkletNode | null>(null)
  const workletUrlRef = React.useRef<string | null>(null)
  const activeSourceRef = React.useRef<ActiveSource>(null)

  const attachSubtitleEvents = React.useCallback(
    (socket: WebSocket, label: string, isTranslateOn: boolean) => {
      socket.onmessage = (ev) => {
        let msg: WsSubtitleMessage
        try {
          msg = JSON.parse(String(ev.data)) as WsSubtitleMessage
        } catch {
          return
        }
        if (msg.type === "ready") {
          setStatusMode("live")
          setStatusLabel(
            `${isTranslateOn ? copy.statusListeningTranslate : copy.statusListeningPure} · ${label}`
          )
        } else if (msg.type === "partial") {
          setPartial({ text: msg.text ?? "" })
        } else if (msg.type === "final") {
          setPartial(null)
          if (msg.text) {
            setLatestFinal({
              text: msg.text,
              translated_text: msg.translated_text ?? null,
            })
          }
        } else if (msg.type === "clear") {
          setLatestFinal(null)
          setPartial(null)
        }
      }
    },
    [copy.statusListeningPure, copy.statusListeningTranslate]
  )

  const stopAll = React.useCallback(
    (keepError = false, stopBackendObs = true) => {
      const wasObs = activeSourceRef.current === "obs"
      activeSourceRef.current = null
      setActiveSource(null)

      if (obsPollRef.current !== null) {
        window.clearInterval(obsPollRef.current)
        obsPollRef.current = null
      }

      if (wasObs && stopBackendObs) {
        apiFetch("/api/v1/obs/stream/stop", { method: "POST" }).catch(() => {})
      }

      if (workletNodeRef.current) {
        try {
          workletNodeRef.current.port.onmessage = null
          workletNodeRef.current.disconnect()
        } catch {
          // Ignore disconnect errors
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

      if (wsRef.current) {
        const socket = wsRef.current
        wsRef.current = null
        try {
          if (!wasObs && socket.readyState === WebSocket.OPEN) {
            socket.send(JSON.stringify({ type: "commit" }))
          }
          socket.close()
        } catch {
          // Ignore close errors
        }
      }

      if (!keepError) {
        setErrorMsg(null)
      }
      setStatusMode("idle")
      setStatusLabel(copy.statusStandby)
    },
    [copy.statusStandby]
  )

  const startObsPoll = React.useCallback(() => {
    if (obsPollRef.current !== null) {
      window.clearInterval(obsPollRef.current)
    }
    obsPollRef.current = window.setInterval(() => {
      if (activeSourceRef.current !== "obs") return
      fetchObsStatus()
        .then((st) => {
          if (st.last_error) {
            setErrorMsg(st.last_error)
          } else if (st.chunks_received > 0) {
            setStatusMode("live")
            setStatusLabel(
              `${copy.statusObsLive} (${st.chunks_received} ${copy.chunksUnit} · ${copy.rmsLabel} ${st.last_rms})`
            )
          } else {
            setStatusMode("loading")
            setStatusLabel(copy.statusWaitingObs)
          }
        })
        .catch(() => {})
    }, 1000)
  }, [copy.chunksUnit, copy.rmsLabel, copy.statusObsLive, copy.statusWaitingObs])

  React.useEffect(() => {
    setOrigin(window.location.origin)

    let active = true
    fetchObsStatus()
      .then((st) => {
        if (!active || !st.running) return
        setUdpUrl(st.udp_url)
        setModel(st.model)
        setInLang(st.language)
        setTraditionalChinese(st.traditional_chinese)
        if (st.translate_to) {
          setTranslateEnabled(true)
          setOutLang(st.translate_to)
        }
        if (st.translate_model) {
          setTranslateModel(st.translate_model)
        }

        const socket = new WebSocket(wsUrl("/api/v1/ws/subtitles"))
        wsRef.current = socket
        activeSourceRef.current = "obs"
        setActiveSource("obs")
        attachSubtitleEvents(socket, "OBS UDP", Boolean(st.translate_to))
        setStatusMode(st.chunks_received > 0 ? "live" : "loading")
        setStatusLabel(
          st.chunks_received > 0 ? copy.statusObsLive : copy.statusWaitingObs
        )
        startObsPoll()
      })
      .catch(() => {})

    return () => {
      active = false
      stopAll(true, false)
    }
  }, [
    attachSubtitleEvents,
    copy.statusObsLive,
    copy.statusWaitingObs,
    startObsPoll,
    stopAll,
  ])

  const pushLiveConfig = React.useCallback(
    (next: {
      model: string
      inLang: string
      traditionalChinese: boolean
      translateEnabled: boolean
      outLang: string
      translateModel: string
    }) => {
      const currentSource = activeSourceRef.current
      if (!currentSource) return

      const payload = {
        model: next.model,
        language: next.inLang,
        traditional_chinese: next.traditionalChinese,
        translate_to: next.translateEnabled ? next.outLang : null,
        translate_model: next.translateModel,
      }

      if (currentSource === "obs") {
        apiFetch("/api/v1/obs/stream/config", {
          method: "POST",
          body: JSON.stringify(payload),
        }).catch(() => {})
        return
      }

      const socket = wsRef.current
      if (socket && socket.readyState === WebSocket.OPEN) {
        socket.send(
          JSON.stringify({
            type: "config",
            ...payload,
          })
        )
      }
    },
    []
  )

  const startObsStream = React.useCallback(async () => {
    setErrorMsg(null)
    setStatusMode("loading")
    setStatusLabel(copy.statusLoadingObs)

    const socket = new WebSocket(wsUrl("/api/v1/ws/subtitles"))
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
          reject(new Error(copy.wsBroadcastFailed))
        }
      }
      socket.onclose = (ev) => {
        if (!settled) {
          settled = true
          reject(new Error(`${copy.wsBroadcastClosed} (code=${ev.code})`))
        } else if (activeSourceRef.current === "obs") {
          stopAll(true, false)
        }
      }
    })

    activeSourceRef.current = "obs"
    setActiveSource("obs")
    attachSubtitleEvents(socket, "OBS UDP", translateEnabled)

    await apiFetch("/api/v1/obs/stream/start", {
      method: "POST",
      body: JSON.stringify({
        udp_url: udpUrl.trim() || "udp://0.0.0.0:9001",
        model,
        language: inLang,
        traditional_chinese: traditionalChinese,
        translate_to: translateEnabled ? outLang : null,
        translate_model: translateModel,
      }),
    })

    setStatusMode("loading")
    setStatusLabel(copy.statusWaitingObs)
    startObsPoll()
  }, [
    attachSubtitleEvents,
    copy.statusLoadingObs,
    copy.statusWaitingObs,
    copy.wsBroadcastClosed,
    copy.wsBroadcastFailed,
    inLang,
    model,
    outLang,
    startObsPoll,
    stopAll,
    traditionalChinese,
    translateEnabled,
    translateModel,
    udpUrl,
  ])

  const startMicStream = React.useCallback(async () => {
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
      language: inLang,
      traditional_chinese: String(traditionalChinese),
      translate_model: translateModel,
    })
    if (translateEnabled) {
      params.set("translate_to", outLang)
    }

    setStatusMode("loading")
    setStatusLabel(copy.statusLoadingObs)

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
          reject(new Error(copy.wsBroadcastFailed))
        }
      }
      socket.onclose = (ev) => {
        if (!settled) {
          settled = true
          reject(new Error(`${copy.wsBroadcastClosed} (code=${ev.code})`))
        } else if (activeSourceRef.current === "mic") {
          setErrorMsg(`${copy.wsBroadcastClosed} (code=${ev.code})`)
          stopAll(true, false)
        }
      }
    })

    activeSourceRef.current = "mic"
    setActiveSource("mic")
    attachSubtitleEvents(socket, copy.statusMicLive, translateEnabled)

    const stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        echoCancellation: true,
        noiseSuppression: true,
        channelCount: 1,
      },
    })
    mediaStreamRef.current = stream

    const audioCtx = new window.AudioContext({ sampleRate: TARGET_SAMPLE_RATE })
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
      const payload = event.data as { type?: string; buffer?: ArrayBuffer }
      if (payload?.type !== "pcm" || !payload.buffer) return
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
  }, [
    attachSubtitleEvents,
    copy.micUnsupported,
    copy.statusLoadingObs,
    copy.statusMicLive,
    copy.wsBroadcastClosed,
    copy.wsBroadcastFailed,
    inLang,
    model,
    outLang,
    stopAll,
    traditionalChinese,
    translateEnabled,
    translateModel,
  ])

  const handleObsToggle = async () => {
    if (activeSource === "obs") {
      stopAll(false, true)
      return
    }
    setIsBusy(true)
    try {
      await startObsStream()
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : copy.obsStartFailed)
      stopAll(true, true)
    } finally {
      setIsBusy(false)
    }
  }

  const handleMicToggle = async () => {
    if (activeSource === "mic") {
      stopAll(false, false)
      return
    }
    setIsBusy(true)
    try {
      await startMicStream()
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : String(err))
      stopAll(true, false)
    } finally {
      setIsBusy(false)
    }
  }

  const handleClearStage = () => {
    setLatestFinal(null)
    setPartial(null)
    if (activeSource === "obs") {
      apiFetch("/api/v1/obs/stream/clear", { method: "POST" }).catch(() => {})
    } else if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify({ type: "clear" }))
    }
  }

  const obsOverlayUrl = React.useMemo(() => {
    const params = new URLSearchParams({
      size: "34",
      color: "ffffff",
      bg: "0.55",
      lines: "2",
      align: "bottom",
    })
    if (translateEnabled) {
      params.set("translate", "1")
    }
    const path = `/obs?${params.toString()}`
    return origin ? `${origin}${path}` : path
  }, [origin, translateEnabled])

  const handleCopyOverlayUrl = async () => {
    await navigator.clipboard.writeText(obsOverlayUrl)
    toast.add({
      title: copy.copiedUrlToast,
      type: "success",
    })
  }

  const currentSubtitle = partial ?? latestFinal
  const displayedStatus = statusLabel || copy.statusStandby
  const badgeVariant =
    statusMode === "live"
      ? "default"
      : errorMsg
        ? "destructive"
        : "secondary"

  const modelLabels: Record<string, string> = {
    "2b": "2B BF16",
    nano: "Nano BF16",
    tinyasr: "TinyASR (CPU ~35MB)",
  }

  const langLabels: Record<string, string> = {
    zh: "中文 (zh)",
    en: "English (en)",
    ja: "日本語 (ja)",
    ko: "한국어 (ko)",
  }

  const outLangLabels: Record<string, string> = {
    "zh-TW": "繁體中文",
    en: "English",
    ja: "日本語",
    ko: "한국어",
  }

  const translateModelLabels: Record<string, string> = {
    "0.8b": "PLaMo 3 0.8B",
    "2b": "PLaMo 3 2B",
    "8b": "PLaMo 3 8B",
  }

  return (
    <div className="flex flex-col gap-6">
      <Card>
        <CardHeader>
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="flex flex-col gap-1">
              <CardTitle className="flex items-center gap-2 text-lg">
                <CaptionsIcon className="size-4 text-primary" />
                <span>{copy.title}</span>
              </CardTitle>
              <CardDescription>{copy.subtitle}</CardDescription>
            </div>
            <Badge variant={badgeVariant}>
              <ActivityIcon data-icon="inline-start" />
              <span>{displayedStatus}</span>
            </Badge>
          </div>
        </CardHeader>

        <CardContent className="flex flex-col gap-4">
          <div className="relative flex min-h-56 flex-col items-center justify-center rounded-xl border bg-background p-6 text-center">
            {currentSubtitle ? (
              <div className="flex max-w-3xl flex-col gap-2 rounded-xl border border-primary/25 bg-primary/5 px-5 py-4">
                <p className="text-xl font-bold leading-snug text-foreground">
                  {currentSubtitle.text}
                </p>
                {translateEnabled && currentSubtitle.translated_text ? (
                  <p className="text-base leading-snug text-primary">
                    {currentSubtitle.translated_text}
                  </p>
                ) : null}
              </div>
            ) : (
              <p className="text-sm text-muted-foreground">{copy.stageEmpty}</p>
            )}

            <Button
              type="button"
              variant="outline"
              size="xs"
              className="mt-4 self-end"
              onClick={handleClearStage}
            >
              <Trash2Icon data-icon="inline-start" />
              <span>{copy.clearStage}</span>
            </Button>
          </div>

          {errorMsg ? (
            <Alert variant="destructive">
              <AlertTitle>{t("common.error")}</AlertTitle>
              <AlertDescription>{errorMsg}</AlertDescription>
            </Alert>
          ) : null}

          <Separator />

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
            <Field>
              <FieldLabel>{copy.inputLanguage}</FieldLabel>
              <Select
                value={inLang}
                onValueChange={(val) => {
                  if (!val) return
                  setInLang(val)
                  pushLiveConfig({
                    model,
                    inLang: val,
                    traditionalChinese,
                    translateEnabled,
                    outLang,
                    translateModel,
                  })
                }}
              >
                <SelectTrigger className="w-full">
                  <SelectValue>{langLabels[inLang] ?? inLang}</SelectValue>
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
              <FieldLabel>{copy.asrModel}</FieldLabel>
              <Select
                value={model}
                onValueChange={(val) => {
                  if (!val) return
                  setModel(val)
                  pushLiveConfig({
                    model: val,
                    inLang,
                    traditionalChinese,
                    translateEnabled,
                    outLang,
                    translateModel,
                  })
                }}
              >
                <SelectTrigger className="w-full">
                  <SelectValue>{modelLabels[model] ?? model}</SelectValue>
                </SelectTrigger>
                <SelectContent>
                  <SelectGroup>
                    <SelectItem value="2b">2B BF16</SelectItem>
                    <SelectItem value="nano">Nano BF16</SelectItem>
                    <SelectItem value="tinyasr">TinyASR (CPU ~35MB)</SelectItem>
                  </SelectGroup>
                </SelectContent>
              </Select>
            </Field>

            <Field>
              <FieldLabel htmlFor="subtitles-tc-switch">
                {copy.traditionalChinese}
              </FieldLabel>
              <div className="flex h-8 items-center justify-between rounded-lg border border-input px-2.5">
                <span className="text-xs text-muted-foreground">OpenCC</span>
                <Switch
                  id="subtitles-tc-switch"
                  checked={traditionalChinese}
                  onCheckedChange={(checked) => {
                    setTraditionalChinese(checked)
                    pushLiveConfig({
                      model,
                      inLang,
                      traditionalChinese: checked,
                      translateEnabled,
                      outLang,
                      translateModel,
                    })
                  }}
                />
              </div>
            </Field>

            <Field>
              <FieldLabel htmlFor="subtitles-translate-switch">
                {copy.enableTranslation}
              </FieldLabel>
              <div className="flex h-8 items-center justify-between rounded-lg border border-input px-2.5">
                <span className="text-xs text-muted-foreground">PLaMo 3</span>
                <Switch
                  id="subtitles-translate-switch"
                  checked={translateEnabled}
                  onCheckedChange={(checked) => {
                    setTranslateEnabled(checked)
                    pushLiveConfig({
                      model,
                      inLang,
                      traditionalChinese,
                      translateEnabled: checked,
                      outLang,
                      translateModel,
                    })
                  }}
                />
              </div>
            </Field>

            <Field data-disabled={!translateEnabled || undefined}>
              <FieldLabel>{copy.outputLanguage}</FieldLabel>
              <Select
                value={outLang}
                disabled={!translateEnabled}
                onValueChange={(val) => {
                  if (!val) return
                  setOutLang(val)
                  pushLiveConfig({
                    model,
                    inLang,
                    traditionalChinese,
                    translateEnabled,
                    outLang: val,
                    translateModel,
                  })
                }}
              >
                <SelectTrigger className="w-full">
                  <SelectValue>{outLangLabels[outLang] ?? outLang}</SelectValue>
                </SelectTrigger>
                <SelectContent>
                  <SelectGroup>
                    <SelectItem value="zh-TW">繁體中文</SelectItem>
                    <SelectItem value="en">English</SelectItem>
                    <SelectItem value="ja">日本語</SelectItem>
                    <SelectItem value="ko">한국어</SelectItem>
                  </SelectGroup>
                </SelectContent>
              </Select>
            </Field>

            <Field data-disabled={!translateEnabled || undefined}>
              <FieldLabel>{copy.translateModel}</FieldLabel>
              <Select
                value={translateModel}
                disabled={!translateEnabled}
                onValueChange={(val) => {
                  if (!val) return
                  setTranslateModel(val)
                  pushLiveConfig({
                    model,
                    inLang,
                    traditionalChinese,
                    translateEnabled,
                    outLang,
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
                    <SelectItem value="0.8b">PLaMo 3 0.8B</SelectItem>
                    <SelectItem value="2b">PLaMo 3 2B</SelectItem>
                    <SelectItem value="8b">PLaMo 3 8B</SelectItem>
                  </SelectGroup>
                </SelectContent>
              </Select>
            </Field>
          </div>

          <div className="flex flex-wrap items-end justify-between gap-4">
            <Field className="min-w-64 flex-1">
              <FieldLabel htmlFor="obs-udp-url">{copy.udpUrl}</FieldLabel>
              <Input
                id="obs-udp-url"
                value={udpUrl}
                disabled={activeSource === "obs"}
                onChange={(e) => setUdpUrl(e.target.value)}
                placeholder="udp://0.0.0.0:9001"
              />
            </Field>

            <div className="flex flex-wrap items-center gap-2">
              <Button
                type="button"
                variant={activeSource === "obs" ? "destructive" : "secondary"}
                disabled={isBusy || activeSource === "mic"}
                onClick={() => {
                  void handleObsToggle()
                }}
              >
                {activeSource === "obs" ? (
                  <SquareIcon data-icon="inline-start" />
                ) : (
                  <RadioIcon data-icon="inline-start" />
                )}
                <span>
                  {activeSource === "obs" ? copy.stopObs : copy.startObs}
                </span>
              </Button>

              <Button
                type="button"
                variant={activeSource === "mic" ? "destructive" : "default"}
                disabled={isBusy || activeSource === "obs"}
                onClick={() => {
                  void handleMicToggle()
                }}
              >
                {activeSource === "mic" ? (
                  <SquareIcon data-icon="inline-start" />
                ) : (
                  <MicIcon data-icon="inline-start" />
                )}
                <span>
                  {activeSource === "mic" ? copy.stopMic : copy.startMic}
                </span>
              </Button>
            </div>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">{copy.obsHelperTitle}</CardTitle>
          <CardDescription>{copy.obsHelperDescription}</CardDescription>
        </CardHeader>
        <CardContent className="flex flex-wrap items-end gap-3">
          <Field className="min-w-64 flex-1">
            <FieldLabel htmlFor="obs-overlay-url">
              {copy.obsHelperUrlLabel}
            </FieldLabel>
            <Input id="obs-overlay-url" value={obsOverlayUrl} readOnly />
          </Field>
          <Button
            type="button"
            variant="outline"
            onClick={() => {
              void handleCopyOverlayUrl()
            }}
          >
            <CopyIcon data-icon="inline-start" />
            <span>{copy.copyUrl}</span>
          </Button>
          <Button
            variant="outline"
            nativeButton={false}
            render={
              <a href={obsOverlayUrl} target="_blank" rel="noreferrer" />
            }
          >
            <span>{copy.openOverlay}</span>
            <ExternalLinkIcon data-icon="inline-end" />
          </Button>
        </CardContent>
      </Card>
    </div>
  )
}
