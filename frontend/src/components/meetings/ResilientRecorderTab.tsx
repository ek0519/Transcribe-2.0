"use client"

import * as React from "react"
import {
  CheckCircle2Icon,
  MicIcon,
  RotateCcwIcon,
  SquareIcon,
  TriangleAlertIcon,
} from "lucide-react"

import { Alert, AlertDescription } from "@/components/ui/alert"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { apiUrl, type MeetingResponse } from "@/lib/api"
import {
  createMeetingPcmWorkletUrl,
  encodeWav16kMono,
  MEETING_PCM_WORKLET_PROCESSOR_NAME,
  TARGET_SAMPLE_RATE,
} from "@/lib/audio"
import { useI18n } from "@/lib/i18n"
import {
  type ChunkRecord,
  getRetryDelaySeconds,
  idbDeleteMeeting,
  idbGetChunksByMeeting,
  idbGetSession,
  idbPutChunk,
  idbPutSession,
  MAX_AUTO_RETRIES,
  type MeetingMetaPayload,
  type SessionRecord,
} from "@/lib/meeting-idb"
import { getMeetingsMessages } from "@/lib/meetings-i18n"
import {
  buildMeetingMetaPayload,
  formatBytes,
  formatDuration,
  toLocalDatetimeInputValue,
  type MeetingFormValues,
} from "@/components/meetings/utils"

const CHUNK_SECONDS = 15
const CHUNK_TARGET_SAMPLES = TARGET_SAMPLE_RATE * CHUNK_SECONDS // 240,000 samples (~480 KB WAV)

export interface ResilientRecorderTabProps {
  formValues: MeetingFormValues
  onEnsureMeetingTime: (value: string) => void
  onFinalized: (meeting: MeetingResponse) => Promise<void>
  recoveryTrigger: { meetingId: string; nonce: number } | null
  discardedMeetingId: { meetingId: string; nonce: number } | null
}

async function postChunkRequest(params: {
  meetingId: string
  chunkIndex: number
  isFinal: boolean
  blob: Blob | null
  meta: MeetingMetaPayload | null
}): Promise<MeetingResponse> {
  const { meetingId, chunkIndex, isFinal, blob, meta } = params
  const fd = new FormData()
  fd.append("meeting_id", meetingId)
  fd.append("chunk_index", String(chunkIndex))
  fd.append("is_final", String(Boolean(isFinal)))
  if (blob) {
    fd.append(
      "file",
      blob,
      `chunk_${String(chunkIndex).padStart(6, "0")}.wav`
    )
  }
  if (meta) {
    if (meta.title) fd.append("title", meta.title)
    if (meta.meeting_time) fd.append("meeting_time", meta.meeting_time)
    if (meta.model) fd.append("model", meta.model)
    if (meta.language) fd.append("language", meta.language)
    fd.append("traditional_chinese", String(meta.traditional_chinese !== false))
    if (meta.llm_model) fd.append("llm_model", meta.llm_model)
    if (meta.custom_instructions) {
      fd.append("custom_instructions", meta.custom_instructions)
    }
  }

  const resp = await fetch(apiUrl("/api/v1/meetings/chunks"), {
    method: "POST",
    body: fd,
  })
  if (!resp.ok) {
    let detail = `HTTP ${resp.status}`
    try {
      const json = (await resp.json()) as { detail?: string }
      if (json?.detail) detail = json.detail
    } catch {
      // ignore
    }
    throw new Error(detail)
  }
  return (await resp.json()) as MeetingResponse
}

export function ResilientRecorderTab({
  formValues,
  onEnsureMeetingTime,
  onFinalized,
  recoveryTrigger,
  discardedMeetingId,
}: ResilientRecorderTabProps) {
  const { locale } = useI18n()
  const m = getMeetingsMessages(locale)

  const [isRecording, setIsRecording] = React.useState(false)
  const [elapsedSec, setElapsedSec] = React.useState(0)
  const [meterPct, setMeterPct] = React.useState(0)
  const [meterActive, setMeterActive] = React.useState(false)
  const [sessionInfo, setSessionInfo] = React.useState<string | null>(null)
  const [error, setError] = React.useState<string | null>(null)

  const [chunks, setChunks] = React.useState<ChunkRecord[]>([])
  const [session, setSession] = React.useState<SessionRecord | null>(null)
  const [retryCountdown, setRetryCountdown] = React.useState<{
    chunkIndex: number
    remainingSec: number
  } | null>(null)

  // Mutable refs for audio pipeline and sequential queue
  const activeSessionIdRef = React.useRef<string | null>(null)
  const isRecordingRef = React.useRef(false)
  const audioCtxRef = React.useRef<AudioContext | null>(null)
  const mediaStreamRef = React.useRef<MediaStream | null>(null)
  const workletNodeRef = React.useRef<AudioWorkletNode | null>(null)
  const recTimerIntervalRef = React.useRef<ReturnType<typeof setInterval> | null>(
    null
  )
  const pcmFramesRef = React.useRef<Float32Array[]>([])
  const pcmSampleCountRef = React.useRef(0)
  const nextChunkIndexRef = React.useRef(0)
  const flushResolverRef = React.useRef<(() => void) | null>(null)

  const uploadInFlightRef = React.useRef(false)
  const enqueueChainRef = React.useRef<Promise<void>>(Promise.resolve())
  const retryTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null)
  const retryCountdownIntervalRef = React.useRef<ReturnType<
    typeof setInterval
  > | null>(null)
  const retryTargetMsRef = React.useRef(0)
  const retryChunkIndexRef = React.useRef<number | null>(null)

  const clearRetryTimers = React.useCallback(() => {
    if (retryTimerRef.current) {
      clearTimeout(retryTimerRef.current)
      retryTimerRef.current = null
    }
    if (retryCountdownIntervalRef.current) {
      clearInterval(retryCountdownIntervalRef.current)
      retryCountdownIntervalRef.current = null
    }
    retryChunkIndexRef.current = null
    retryTargetMsRef.current = 0
    setRetryCountdown(null)
  }, [])

  const refreshQueueState = React.useCallback(async (meetingId: string | null) => {
    if (!meetingId || activeSessionIdRef.current !== meetingId) {
      setSession(null)
      setChunks([])
      return
    }
    const [s, cs] = await Promise.all([
      idbGetSession(meetingId),
      idbGetChunksByMeeting(meetingId),
    ])
    setSession(s)
    setChunks(cs)
  }, [])

  const handleFinalized = React.useCallback(
    async (meetingId: string, meeting: MeetingResponse) => {
      clearRetryTimers()
      await idbDeleteMeeting(meetingId)
      if (activeSessionIdRef.current === meetingId) {
        setSessionInfo(m.recorder.sessionFinalized(meetingId.slice(0, 8)))
      }
      await refreshQueueState(meetingId)
      await onFinalized(meeting)
    },
    [clearRetryTimers, m.recorder, onFinalized, refreshQueueState]
  )

  const processUploadQueue = React.useCallback(
    async (meetingId: string) => {
      if (!meetingId || uploadInFlightRef.current) return
      uploadInFlightRef.current = true
      try {
        while (true) {
          const currentSession = await idbGetSession(meetingId)
          const currentChunks = await idbGetChunksByMeeting(meetingId)
          const next = currentChunks.find((c) => c.status !== "uploaded")

          if (!next) {
            if (
              currentSession &&
              currentSession.stopped &&
              !currentSession.finalized &&
              currentChunks.length > 0
            ) {
              const lastIdx =
                currentChunks[currentChunks.length - 1].chunk_index
              try {
                const meeting = await postChunkRequest({
                  meetingId,
                  chunkIndex: lastIdx,
                  isFinal: true,
                  blob: null,
                  meta: currentSession.meta,
                })
                currentSession.finalized = true
                await idbPutSession(currentSession)
                await handleFinalized(meetingId, meeting)
              } catch (err) {
                setError(
                  `${m.recorder.finalizeError}: ${err instanceof Error ? err.message : String(err)}`
                )
              }
            }
            break
          }

          if (next.status === "failed" && next.retry_count > MAX_AUTO_RETRIES) {
            break
          }

          if (
            retryChunkIndexRef.current === next.chunk_index &&
            retryTimerRef.current
          ) {
            break
          }

          const hasEarlierPending = currentChunks.some(
            (c) => c.chunk_index < next.chunk_index && c.status !== "uploaded"
          )
          const shouldSendFinal = Boolean(
            currentSession &&
              currentSession.stopped &&
              next.is_final_chunk &&
              !hasEarlierPending
          )

          next.status = "uploading"
          next.updated_at = Date.now()
          await idbPutChunk(next)
          await refreshQueueState(meetingId)

          try {
            const meeting = await postChunkRequest({
              meetingId,
              chunkIndex: next.chunk_index,
              isFinal: shouldSendFinal,
              blob: next.blob,
              meta: next.meta ?? (currentSession ? currentSession.meta : null),
            })

            next.status = "uploaded"
            next.last_error = null
            next.updated_at = Date.now()
            await idbPutChunk(next)

            if (shouldSendFinal && currentSession) {
              currentSession.finalized = true
              await idbPutSession(currentSession)
              await handleFinalized(meetingId, meeting)
              break
            }
            await refreshQueueState(meetingId)
          } catch (err) {
            next.retry_count = (next.retry_count || 0) + 1
            next.status = "failed"
            next.last_error =
              err instanceof Error ? err.message : m.upload.uploadFailed
            next.updated_at = Date.now()
            await idbPutChunk(next)

            const delaySec = getRetryDelaySeconds(next.retry_count)
            if (delaySec !== null) {
              retryChunkIndexRef.current = next.chunk_index
              retryTargetMsRef.current = Date.now() + delaySec * 1000
              setRetryCountdown({
                chunkIndex: next.chunk_index,
                remainingSec: delaySec,
              })

              if (retryCountdownIntervalRef.current) {
                clearInterval(retryCountdownIntervalRef.current)
              }
              retryCountdownIntervalRef.current = setInterval(() => {
                const rem = Math.max(
                  1,
                  Math.ceil((retryTargetMsRef.current - Date.now()) / 1000)
                )
                setRetryCountdown({
                  chunkIndex: next.chunk_index,
                  remainingSec: rem,
                })
              }, 1000)

              retryTimerRef.current = setTimeout(() => {
                clearRetryTimers()
                void processUploadQueue(meetingId)
              }, delaySec * 1000)
            }
            await refreshQueueState(meetingId)
            break
          }
        }
      } finally {
        uploadInFlightRef.current = false
        await refreshQueueState(meetingId)
      }
    },
    [
      clearRetryTimers,
      handleFinalized,
      m.recorder.finalizeError,
      m.upload.uploadFailed,
      refreshQueueState,
    ]
  )

  const enqueueWavChunk = React.useCallback(
    (
      meetingId: string,
      chunkIndex: number,
      float32Samples: Float32Array,
      isFinalChunk: boolean,
      meta: MeetingMetaPayload,
      markStopped = false
    ) => {
      const wavBlob = encodeWav16kMono(float32Samples)
      const record: ChunkRecord = {
        id: `${meetingId}:${chunkIndex}`,
        meeting_id: meetingId,
        chunk_index: chunkIndex,
        blob: wavBlob,
        size: wavBlob.size,
        status: "pending",
        retry_count: 0,
        is_final_chunk: isFinalChunk,
        meta,
        last_error: null,
        updated_at: Date.now(),
      }
      enqueueChainRef.current = enqueueChainRef.current
        .then(async () => {
          // Persist chunk in IndexedDB BEFORE marking stopped or uploading
          await idbPutChunk(record)
          if (markStopped) {
            const s = await idbGetSession(meetingId)
            if (s) {
              s.stopped = true
              s.updated_at = Date.now()
              await idbPutSession(s)
            }
          }
          await refreshQueueState(meetingId)
          void processUploadQueue(meetingId)
        })
        .catch((err) => {
          setError(
            `${m.recorder.idbError}: ${err instanceof Error ? err.message : String(err)}`
          )
        })
      return enqueueChainRef.current
    },
    [m.recorder.idbError, processUploadQueue, refreshQueueState]
  )

  const drainFixedChunkSamples = (targetSamples: number): Float32Array => {
    const out = new Float32Array(targetSamples)
    let written = 0
    while (written < targetSamples && pcmFramesRef.current.length > 0) {
      const head = pcmFramesRef.current[0]
      const needed = targetSamples - written
      if (head.length <= needed) {
        out.set(head, written)
        written += head.length
        pcmFramesRef.current.shift()
      } else {
        out.set(head.subarray(0, needed), written)
        pcmFramesRef.current[0] = head.subarray(needed)
        written += needed
      }
    }
    pcmSampleCountRef.current -= written
    return out
  }

  const drainAllRemainingSamples = (): Float32Array => {
    if (pcmSampleCountRef.current <= 0) return new Float32Array(0)
    return drainFixedChunkSamples(pcmSampleCountRef.current)
  }

  const startRecording = async () => {
    setError(null)
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      setError(m.recorder.micUnsupported)
      return
    }
    if (!window.AudioWorkletNode) {
      setError(m.recorder.workletUnsupported)
      return
    }

    try {
      const meetingId = crypto.randomUUID()
      const meta = buildMeetingMetaPayload(formValues)
      if (!meta.meeting_time) {
        const nowStr = toLocalDatetimeInputValue()
        meta.meeting_time = nowStr
        onEnsureMeetingTime(nowStr)
      }

      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          channelCount: 1,
        },
      })
      mediaStreamRef.current = stream

      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext })
          .webkitAudioContext
      const ctx = new AudioCtx()
      audioCtxRef.current = ctx

      const workletUrl = createMeetingPcmWorkletUrl()
      try {
        await ctx.audioWorklet.addModule(workletUrl)
      } finally {
        URL.revokeObjectURL(workletUrl)
      }

      const source = ctx.createMediaStreamSource(stream)
      const workletNode = new AudioWorkletNode(
        ctx,
        MEETING_PCM_WORKLET_PROCESSOR_NAME
      )
      workletNodeRef.current = workletNode
      const silentGain = ctx.createGain()
      silentGain.gain.value = 0

      pcmFramesRef.current = []
      pcmSampleCountRef.current = 0
      nextChunkIndexRef.current = 0
      activeSessionIdRef.current = meetingId
      clearRetryTimers()

      await idbPutSession({
        meeting_id: meetingId,
        meta,
        stopped: false,
        finalized: false,
        updated_at: Date.now(),
      })

      workletNode.port.onmessage = (event: MessageEvent) => {
        const msg = event.data as
          | { type: "pcm"; buffer: ArrayBuffer; rms?: number }
          | { type: "flushed" }
          | undefined
        if (!msg) return
        if (msg.type === "pcm") {
          const rms = msg.rms ?? 0
          setMeterPct(Math.min(100, Math.round(rms * 450)))
          setMeterActive(rms >= 0.012)

          const samples = new Float32Array(msg.buffer)
          if (samples.length > 0) {
            pcmFramesRef.current.push(samples)
            pcmSampleCountRef.current += samples.length
            while (
              pcmSampleCountRef.current >= CHUNK_TARGET_SAMPLES &&
              isRecordingRef.current
            ) {
              const chunkSamples = drainFixedChunkSamples(CHUNK_TARGET_SAMPLES)
              const idx = nextChunkIndexRef.current++
              void enqueueWavChunk(meetingId, idx, chunkSamples, false, meta)
            }
          }
        } else if (msg.type === "flushed") {
          if (flushResolverRef.current) {
            const resolve = flushResolverRef.current
            flushResolverRef.current = null
            resolve()
          }
        }
      }

      source.connect(workletNode)
      workletNode.connect(silentGain)
      silentGain.connect(ctx.destination)

      isRecordingRef.current = true
      setIsRecording(true)
      const startMs = Date.now()
      setElapsedSec(0)
      if (recTimerIntervalRef.current) {
        clearInterval(recTimerIntervalRef.current)
      }
      recTimerIntervalRef.current = setInterval(() => {
        setElapsedSec((Date.now() - startMs) / 1000)
      }, 500)

      setSessionInfo(m.recorder.sessionActive(meetingId.slice(0, 8)))
      await refreshQueueState(meetingId)
    } catch (err) {
      isRecordingRef.current = false
      setIsRecording(false)
      setError(
        `${m.recorder.startError}: ${err instanceof Error ? err.message : String(err)}`
      )
    }
  }

  const stopRecording = async () => {
    if (!isRecordingRef.current) return
    isRecordingRef.current = false
    setIsRecording(false)
    if (recTimerIntervalRef.current) {
      clearInterval(recTimerIntervalRef.current)
      recTimerIntervalRef.current = null
    }
    setMeterPct(0)
    setMeterActive(false)

    try {
      if (workletNodeRef.current) {
        await new Promise<void>((resolve) => {
          flushResolverRef.current = resolve
          workletNodeRef.current?.port.postMessage({ type: "flush" })
          setTimeout(() => {
            if (flushResolverRef.current) {
              flushResolverRef.current = null
              resolve()
            }
          }, 300)
        })
        workletNodeRef.current.disconnect()
        workletNodeRef.current = null
      }
      if (audioCtxRef.current) {
        await audioCtxRef.current.close().catch(() => {})
        audioCtxRef.current = null
      }
      if (mediaStreamRef.current) {
        mediaStreamRef.current.getTracks().forEach((t) => t.stop())
        mediaStreamRef.current = null
      }

      const meetingId = activeSessionIdRef.current
      if (!meetingId) return

      await enqueueChainRef.current

      const currentSession = await idbGetSession(meetingId)
      const meta = currentSession
        ? currentSession.meta
        : buildMeetingMetaPayload(formValues)
      const remaining = drainAllRemainingSamples()

      if (remaining.length > 0) {
        const idx = nextChunkIndexRef.current++
        await enqueueWavChunk(meetingId, idx, remaining, true, meta, true)
      } else {
        const existingChunks = await idbGetChunksByMeeting(meetingId)
        if (existingChunks.length === 0) {
          await idbDeleteMeeting(meetingId)
          activeSessionIdRef.current = null
          setSessionInfo(null)
          setError(m.recorder.noAudioCaptured)
          await refreshQueueState(null)
          return
        }
        const last = existingChunks[existingChunks.length - 1]
        if (last.status !== "uploaded") {
          last.is_final_chunk = true
          await idbPutChunk(last)
        }
        if (currentSession) {
          currentSession.stopped = true
          currentSession.updated_at = Date.now()
          await idbPutSession(currentSession)
        }
        await refreshQueueState(meetingId)
        void processUploadQueue(meetingId)
      }
    } catch (err) {
      setError(
        `${m.recorder.stopError}: ${err instanceof Error ? err.message : String(err)}`
      )
    }
  }

  const handleRetryNow = async () => {
    const meetingId = activeSessionIdRef.current
    if (!meetingId) return
    setError(null)
    clearRetryTimers()
    const currentChunks = await idbGetChunksByMeeting(meetingId)
    for (const c of currentChunks) {
      if (c.status === "failed") {
        c.retry_count = 0
        c.status = "pending"
        await idbPutChunk(c)
      }
    }
    await refreshQueueState(meetingId)
    void processUploadQueue(meetingId)
  }

  const handleFinalizeRecovered = async () => {
    const meetingId = activeSessionIdRef.current
    if (!meetingId) return
    const s = await idbGetSession(meetingId)
    if (s) {
      s.stopped = true
      s.updated_at = Date.now()
      await idbPutSession(s)
    }
    await refreshQueueState(meetingId)
    void processUploadQueue(meetingId)
  }

  // Handle post-reload recovery trigger from parent
  React.useEffect(() => {
    if (!recoveryTrigger) return
    const { meetingId } = recoveryTrigger
    let active = true
    const resume = async () => {
      setError(null)
      activeSessionIdRef.current = meetingId
      setSessionInfo(m.recorder.sessionRecovered(meetingId.slice(0, 8)))
      clearRetryTimers()
      const cs = await idbGetChunksByMeeting(meetingId)
      for (const c of cs) {
        if (c.status === "uploading" || c.status === "failed") {
          c.status = "pending"
          c.retry_count = 0
          await idbPutChunk(c)
        }
      }
      if (!active) return
      await refreshQueueState(meetingId)
      void processUploadQueue(meetingId)
    }
    void resume()
    return () => {
      active = false
    }
  }, [
    recoveryTrigger,
    clearRetryTimers,
    m.recorder,
    processUploadQueue,
    refreshQueueState,
  ])

  // Clear local view if active session was discarded
  React.useEffect(() => {
    if (!discardedMeetingId) return
    if (activeSessionIdRef.current === discardedMeetingId.meetingId) {
      clearRetryTimers()
      activeSessionIdRef.current = null
      setSessionInfo(null)
      setSession(null)
      setChunks([])
    }
  }, [discardedMeetingId, clearRetryTimers])

  // Cleanup on unmount
  React.useEffect(() => {
    return () => {
      clearRetryTimers()
      if (recTimerIntervalRef.current) {
        clearInterval(recTimerIntervalRef.current)
      }
      if (audioCtxRef.current) {
        void audioCtxRef.current.close().catch(() => {})
      }
      if (mediaStreamRef.current) {
        mediaStreamRef.current.getTracks().forEach((t) => t.stop())
      }
    }
  }, [clearRetryTimers])

  const pendingOrFailed = chunks.filter((c) => c.status !== "uploaded")
  const needsFinalization = Boolean(
    session && session.stopped && !session.finalized && chunks.length > 0
  )
  const showRetryBtn = pendingOrFailed.length > 0 || needsFinalization
  const showFinalizeRecoveredBtn = Boolean(
    session &&
      !session.stopped &&
      !isRecording &&
      chunks.length > 0 &&
      pendingOrFailed.length === 0 &&
      !session.finalized
  )

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2.5">
        <Button
          type="button"
          disabled={isRecording}
          onClick={startRecording}
        >
          <MicIcon data-icon="inline-start" />
          <span>{m.recorder.start}</span>
        </Button>

        <Button
          type="button"
          variant="destructive"
          disabled={!isRecording}
          onClick={stopRecording}
        >
          <SquareIcon data-icon="inline-start" />
          <span>{m.recorder.stop}</span>
        </Button>

        {showRetryBtn ? (
          <Button
            type="button"
            variant="secondary"
            onClick={handleRetryNow}
          >
            <RotateCcwIcon data-icon="inline-start" />
            <span>{m.recorder.retryNow}</span>
          </Button>
        ) : null}

        {showFinalizeRecoveredBtn ? (
          <Button
            type="button"
            variant="outline"
            onClick={handleFinalizeRecovered}
          >
            <CheckCircle2Icon data-icon="inline-start" />
            <span>{m.recorder.finalizeRecovered}</span>
          </Button>
        ) : null}

        <div className="rounded-lg border bg-muted/30 px-3 py-1.5 font-mono text-sm font-semibold tabular-nums">
          {formatDuration(elapsedSec)}
        </div>

        <span className="ml-auto text-xs text-muted-foreground">
          {sessionInfo ?? m.recorder.hint}
        </span>
      </div>

      <div className="flex items-center gap-3">
        <div className="h-2 flex-1 overflow-hidden rounded-full border bg-muted">
          <div
            className="h-full bg-primary transition-all duration-75"
            style={{ width: `${meterPct}%` }}
          />
        </div>
        <span className="w-16 text-right text-xs text-muted-foreground">
          {!isRecording
            ? m.recorder.meterIdle
            : meterActive
              ? m.recorder.meterActive
              : m.recorder.meterSilent}
        </span>
      </div>

      {needsFinalization ? (
        <Alert className="border-amber-500/40 bg-amber-500/10">
          <TriangleAlertIcon className="size-4 text-amber-400" />
          <AlertDescription>
            {pendingOrFailed.length > 0
              ? m.recorder.stopGuardPending(pendingOrFailed.length)
              : m.recorder.stopGuardFinalizing}
          </AlertDescription>
        </Alert>
      ) : null}

      {chunks.length > 0 ? (
        <div className="flex max-h-56 flex-col gap-1.5 overflow-y-auto pr-1">
          {chunks.map((c) => {
            let label = m.recorder.chunkPending
            let badgeVariant: "default" | "secondary" | "destructive" | "outline" =
              "outline"

            if (c.status === "uploading") {
              label = m.recorder.chunkUploading
              badgeVariant = "default"
            } else if (c.status === "uploaded") {
              label = m.recorder.chunkUploaded
              badgeVariant = "secondary"
            } else if (c.status === "failed") {
              badgeVariant = "destructive"
              if (
                retryCountdown &&
                retryCountdown.chunkIndex === c.chunk_index
              ) {
                label = m.recorder.chunkRetrying(
                  c.retry_count,
                  MAX_AUTO_RETRIES,
                  retryCountdown.remainingSec
                )
              } else if (c.retry_count > MAX_AUTO_RETRIES) {
                label = m.recorder.chunkExhausted
              } else {
                label = m.recorder.chunkFailed(c.retry_count, MAX_AUTO_RETRIES)
              }
            }

            return (
              <div
                key={c.id}
                className="flex items-center justify-between gap-2 rounded-lg border bg-card/50 px-3 py-2 text-xs"
              >
                <div className="flex min-w-0 items-center gap-2">
                  <span className="font-semibold">
                    {m.recorder.chunkTitle(c.chunk_index)}
                  </span>
                  <span className="text-muted-foreground">
                    {formatBytes(c.size || c.blob?.size || 0)}
                  </span>
                  {c.last_error ? (
                    <span
                      className="max-w-xs truncate text-destructive"
                      title={c.last_error}
                    >
                      {c.last_error}
                    </span>
                  ) : null}
                </div>
                <Badge variant={badgeVariant} className="shrink-0">
                  {label}
                </Badge>
              </div>
            )
          })}
        </div>
      ) : null}

      {error ? (
        <Alert variant="destructive">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      ) : null}
    </div>
  )
}
