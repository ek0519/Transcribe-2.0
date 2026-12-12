import * as React from "react"
import { createFileRoute } from "@tanstack/react-router"
import { MicIcon, UploadIcon } from "lucide-react"

import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
} from "@/components/ui/card"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { toast } from "@/components/ui/toast"
import {
  apiFetch,
  fetchLLMModels,
  type MeetingResponse,
} from "@/lib/api"
import { useI18n } from "@/lib/i18n"
import {
  idbDeleteMeeting,
  idbGetAllChunks,
  idbGetAllSessions,
} from "@/lib/meeting-idb"
import { getMeetingsMessages } from "@/lib/meetings-i18n"
import { MeetingHistorySidebar } from "@/components/meetings/MeetingHistorySidebar"
import { MeetingMetaForm } from "@/components/meetings/MeetingMetaForm"
import { MeetingResultPanel } from "@/components/meetings/MeetingResultPanel"
import {
  RecoveryBanner,
  type RecoveryCandidate,
} from "@/components/meetings/RecoveryBanner"
import { ResilientRecorderTab } from "@/components/meetings/ResilientRecorderTab"
import { UploadAudioTab } from "@/components/meetings/UploadAudioTab"
import {
  isTerminalStatus,
  toLocalDatetimeInputValue,
  type MeetingFormValues,
} from "@/components/meetings/utils"

export const Route = createFileRoute("/meetings")({
  component: MeetingsPage,
})

function MeetingsPage() {
  const { locale } = useI18n()
  const m = getMeetingsMessages(locale)

  const [formValues, setFormValues] = React.useState<MeetingFormValues>(() => ({
    title: "",
    meetingTime: toLocalDatetimeInputValue(),
    asrModel: "2b",
    primaryLang: "zh-TW",
    llmModel: "",
    customInstructions: "",
  }))

  const [llmModels, setLlmModels] = React.useState<string[]>([])
  const [defaultLlmModel, setDefaultLlmModel] = React.useState("")
  const [llmLoadError, setLlmLoadError] = React.useState(false)
  const [llmLoaded, setLlmLoaded] = React.useState(false)

  const [meetings, setMeetings] = React.useState<MeetingResponse[]>([])
  const [historyLoading, setHistoryLoading] = React.useState(true)
  const [historyError, setHistoryError] = React.useState<string | null>(null)

  const [selectedMeetingId, setSelectedMeetingId] = React.useState<
    string | null
  >(null)
  const [currentMeeting, setCurrentMeeting] =
    React.useState<MeetingResponse | null>(null)

  const [captureTab, setCaptureTab] = React.useState<"upload" | "record">(
    "upload"
  )
  const [recoveryCandidate, setRecoveryCandidate] =
    React.useState<RecoveryCandidate | null>(null)
  const [recoveryTrigger, setRecoveryTrigger] = React.useState<{
    meetingId: string
    nonce: number
  } | null>(null)
  const [discardedTrigger, setDiscardedTrigger] = React.useState<{
    meetingId: string
    nonce: number
  } | null>(null)

  const pollTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null)
  const selectedMeetingIdRef = React.useRef<string | null>(null)
  selectedMeetingIdRef.current = selectedMeetingId

  const stopPolling = React.useCallback(() => {
    if (pollTimerRef.current) {
      clearTimeout(pollTimerRef.current)
      pollTimerRef.current = null
    }
  }, [])

  const loadHistory = React.useCallback(async () => {
    setHistoryLoading(true)
    setHistoryError(null)
    try {
      const items = await apiFetch<MeetingResponse[]>("/api/v1/meetings")
      setMeetings(items)
    } catch (err) {
      setHistoryError(err instanceof Error ? err.message : String(err))
    } finally {
      setHistoryLoading(false)
    }
  }, [])

  const pollMeetingStatus = React.useCallback(
    async (meetingId: string) => {
      stopPolling()
      if (selectedMeetingIdRef.current !== meetingId) return
      try {
        const detail = await apiFetch<MeetingResponse>(
          `/api/v1/meetings/${encodeURIComponent(meetingId)}`
        )
        if (selectedMeetingIdRef.current !== meetingId) return
        setCurrentMeeting(detail)
        setMeetings((prev) => {
          const exists = prev.some((item) => item.meeting_id === detail.meeting_id)
          if (!exists) return [detail, ...prev]
          return prev.map((item) =>
            item.meeting_id === detail.meeting_id ? detail : item
          )
        })
        if (!isTerminalStatus(detail.status)) {
          pollTimerRef.current = setTimeout(
            () => void pollMeetingStatus(meetingId),
            2000
          )
        } else {
          void loadHistory()
        }
      } catch {
        pollTimerRef.current = setTimeout(
          () => void pollMeetingStatus(meetingId),
          3000
        )
      }
    },
    [loadHistory, stopPolling]
  )

  const selectMeeting = React.useCallback(
    async (meetingId: string) => {
      selectedMeetingIdRef.current = meetingId
      setSelectedMeetingId(meetingId)
      stopPolling()
      await pollMeetingStatus(meetingId)
    },
    [pollMeetingStatus, stopPolling]
  )

  const checkUnfinishedRecordings = React.useCallback(async () => {
    try {
      const [allChunks, allSessions] = await Promise.all([
        idbGetAllChunks(),
        idbGetAllSessions(),
      ])
      const pendingByMeeting = new Map<string, typeof allChunks>()

      for (const c of allChunks) {
        if (c.status !== "uploaded") {
          const list = pendingByMeeting.get(c.meeting_id) ?? []
          list.push(c)
          pendingByMeeting.set(c.meeting_id, list)
        }
      }

      for (const s of allSessions) {
        if (!s.finalized && !pendingByMeeting.has(s.meeting_id)) {
          const cs = allChunks.filter((c) => c.meeting_id === s.meeting_id)
          if (cs.length > 0) pendingByMeeting.set(s.meeting_id, cs)
        }
      }

      if (pendingByMeeting.size === 0) {
        setRecoveryCandidate(null)
        return
      }

      const [meetingId] = Array.from(pendingByMeeting.entries())[0]
      const session =
        allSessions.find((s) => s.meeting_id === meetingId) ?? null
      const allMeetingChunks = allChunks.filter(
        (c) => c.meeting_id === meetingId
      )
      setRecoveryCandidate({
        meetingId,
        session,
        chunks: allMeetingChunks,
      })
    } catch {
      // Ignore IndexedDB unavailability
    }
  }, [])

  React.useEffect(() => {
    let active = true
    const initLlm = async () => {
      try {
        const data = await fetchLLMModels()
        if (!active) return
        const def = data.default_model || ""
        const models =
          Array.isArray(data.models) && data.models.length > 0
            ? data.models
            : def
              ? [def]
              : []
        setDefaultLlmModel(def)
        setLlmModels(models)
        setLlmLoadError(false)
        setLlmLoaded(true)
        if (def && models.includes(def)) {
          setFormValues((prev) =>
            prev.llmModel ? prev : { ...prev, llmModel: def }
          )
        }
      } catch {
        if (!active) return
        setLlmLoadError(true)
        setLlmLoaded(true)
      }
    }

    void Promise.all([initLlm(), loadHistory(), checkUnfinishedRecordings()])
    return () => {
      active = false
      stopPolling()
    }
  }, [checkUnfinishedRecordings, loadHistory, stopPolling])

  const handleDeleteMeeting = async (meetingId: string) => {
    try {
      await apiFetch<void>(`/api/v1/meetings/${encodeURIComponent(meetingId)}`, {
        method: "DELETE",
      })
      if (selectedMeetingId === meetingId) {
        stopPolling()
        setSelectedMeetingId(null)
        setCurrentMeeting(null)
      }
      await loadHistory()
    } catch (err) {
      toast.add({
        type: "error",
        title: m.history.deleteFailed,
        description: err instanceof Error ? err.message : String(err),
      })
    }
  }

  const handleResumeRecovery = async (candidate: RecoveryCandidate) => {
    setCaptureTab("record")
    setRecoveryCandidate(null)
    setRecoveryTrigger((prev) => ({
      meetingId: candidate.meetingId,
      nonce: (prev?.nonce ?? 0) + 1,
    }))
  }

  const handleDiscardRecovery = async (candidate: RecoveryCandidate) => {
    await idbDeleteMeeting(candidate.meetingId)
    setRecoveryCandidate(null)
    setDiscardedTrigger((prev) => ({
      meetingId: candidate.meetingId,
      nonce: (prev?.nonce ?? 0) + 1,
    }))
  }

  const llmHintText = !llmLoaded
    ? m.capture.llmLoading
    : llmLoadError
      ? m.capture.llmLoadFailed
      : defaultLlmModel
        ? m.capture.llmReady(defaultLlmModel)
        : m.capture.llmDefaultReady

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-col gap-1">
        <h1 className="text-xl font-bold tracking-tight">{m.pageTitle}</h1>
        <p className="text-sm text-muted-foreground">{m.pageSubtitle}</p>
      </div>

      <RecoveryBanner
        candidate={recoveryCandidate}
        onResume={handleResumeRecovery}
        onDiscard={handleDiscardRecovery}
      />

      <div className="grid grid-cols-1 items-start gap-5 lg:grid-cols-[320px_minmax(0,1fr)]">
        <aside>
          <MeetingHistorySidebar
            meetings={meetings}
            selectedMeetingId={selectedMeetingId}
            loading={historyLoading}
            error={historyError}
            onRefresh={() => void loadHistory()}
            onSelect={(id) => void selectMeeting(id)}
            onDelete={handleDeleteMeeting}
          />
        </aside>

        <div className="flex min-w-0 flex-col gap-5">
          <Card>
            <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2">
              <CardTitle className="text-base">{m.capture.title}</CardTitle>
              <span className="text-xs text-muted-foreground">
                {llmHintText}
              </span>
            </CardHeader>
            <CardContent className="flex flex-col gap-5">
              <MeetingMetaForm
                values={formValues}
                llmModels={llmModels}
                defaultLlmModel={defaultLlmModel}
                llmLoadError={llmLoadError}
                onChange={(patch) =>
                  setFormValues((prev) => ({ ...prev, ...patch }))
                }
              />

              <Tabs
                value={captureTab}
                onValueChange={(val) => {
                  if (val === "upload" || val === "record") {
                    setCaptureTab(val)
                  }
                }}
              >
                <TabsList className="w-full justify-start overflow-x-auto">
                  <TabsTrigger value="upload">
                    <UploadIcon data-icon="inline-start" />
                    <span>{m.capture.tabUpload}</span>
                  </TabsTrigger>
                  <TabsTrigger value="record">
                    <MicIcon data-icon="inline-start" />
                    <span>{m.capture.tabRecord}</span>
                  </TabsTrigger>
                </TabsList>

                <TabsContent value="upload" className="pt-2">
                  <UploadAudioTab
                    formValues={formValues}
                    onUploaded={async (meeting) => {
                      await selectMeeting(meeting.meeting_id)
                      await loadHistory()
                    }}
                  />
                </TabsContent>

                <TabsContent value="record" className="pt-2">
                  <ResilientRecorderTab
                    formValues={formValues}
                    onEnsureMeetingTime={(value) =>
                      setFormValues((prev) => ({
                        ...prev,
                        meetingTime: value,
                      }))
                    }
                    onFinalized={async (meeting) => {
                      setRecoveryCandidate(null)
                      await selectMeeting(meeting.meeting_id)
                      await loadHistory()
                    }}
                    recoveryTrigger={recoveryTrigger}
                    discardedMeetingId={discardedTrigger}
                  />
                </TabsContent>
              </Tabs>
            </CardContent>
          </Card>

          <MeetingResultPanel
            meeting={currentMeeting}
            llmModels={llmModels}
            defaultLlmModel={defaultLlmModel}
            onMeetingUpdated={(updated) => {
              setCurrentMeeting(updated)
              setMeetings((prev) =>
                prev.map((item) =>
                  item.meeting_id === updated.meeting_id ? updated : item
                )
              )
            }}
            onStartPolling={(id) => void pollMeetingStatus(id)}
          />
        </div>
      </div>
    </div>
  )
}
