"use client"

import * as React from "react"
import {
  CheckIcon,
  CopyIcon,
  DownloadIcon,
  SaveIcon,
  SparklesIcon,
} from "lucide-react"

import { Alert, AlertDescription } from "@/components/ui/alert"
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { Textarea } from "@/components/ui/textarea"
import { toast } from "@/components/ui/toast"
import {
  apiFetch,
  apiUrl,
  type MeetingResponse,
  type MeetingSummarizeRequest,
  type MeetingUpdateRequest,
} from "@/lib/api"
import { useI18n } from "@/lib/i18n"
import { getMeetingsMessages } from "@/lib/meetings-i18n"
import { getMeetingStatusBadgeVariant } from "@/components/meetings/MeetingHistorySidebar"
import { MilkdownEditor } from "@/components/meetings/MilkdownEditor"
import {
  AUTO_SAVE_IDLE_MS,
  createIdleDebouncer,
  formatDateStr,
  formatTimeHHMMSS,
  isProcessingStatus,
} from "@/components/meetings/utils"

type SaveStatusState =
  | { kind: "clean" }
  | { kind: "unsaved" }
  | { kind: "editing" }
  | { kind: "saving" }
  | { kind: "saved"; time: string }

export interface MeetingResultPanelProps {
  meeting: MeetingResponse | null
  llmModels: string[]
  defaultLlmModel: string
  onMeetingUpdated: (updated: MeetingResponse) => void
  onStartPolling: (meetingId: string) => void
}

export function MeetingResultPanel({
  meeting,
  llmModels,
  defaultLlmModel,
  onMeetingUpdated,
  onStartPolling,
}: MeetingResultPanelProps) {
  const { locale, t } = useI18n()
  const m = getMeetingsMessages(locale)

  const [activeTab, setActiveTab] = React.useState<"summary" | "transcript">(
    "summary"
  )
  const [titleDraft, setTitleDraft] = React.useState("")
  const [summaryDraft, setSummaryDraft] = React.useState("")
  const [transcriptDraft, setTranscriptDraft] = React.useState("")
  const [dirty, setDirty] = React.useState(false)
  const [saveState, setSaveState] = React.useState<SaveStatusState>({
    kind: "clean",
  })
  const [summaryRevision, setSummaryRevision] = React.useState(0)

  const [resummarizeModel, setResummarizeModel] = React.useState("")
  const [resummarizeInstructions, setResummarizeInstructions] =
    React.useState("")
  const [resummarizing, setResummarizing] = React.useState(false)
  const [resummarizeConfirmOpen, setResummarizeConfirmOpen] =
    React.useState(false)
  const [copied, setCopied] = React.useState(false)

  // Track latest drafts in refs so debounced save never reads stale closures
  const latestDraftRef = React.useRef<{
    meetingId: string
    title: string
    summary: string
    transcript: string
  } | null>(null)
  const lastMeetingIdRef = React.useRef<string | null>(null)
  const lastSummaryFromServerRef = React.useRef<string | null>(null)
  const dirtyRef = React.useRef(false)
  dirtyRef.current = dirty

  const performSave = React.useCallback(
    async (
      targetMeetingId: string,
      payload: MeetingUpdateRequest
    ): Promise<void> => {
      setSaveState({ kind: "saving" })
      try {
        const updated = await apiFetch<MeetingResponse>(
          `/api/v1/meetings/${encodeURIComponent(targetMeetingId)}`,
          {
            method: "PATCH",
            body: JSON.stringify(payload),
          }
        )
        if (lastMeetingIdRef.current === targetMeetingId) {
          setDirty(false)
          setSaveState({ kind: "saved", time: formatTimeHHMMSS() })
          lastSummaryFromServerRef.current = updated.summary
        }
        onMeetingUpdated(updated)
      } catch (err) {
        if (lastMeetingIdRef.current === targetMeetingId) {
          setSaveState({ kind: "unsaved" })
        }
        toast.add({
          type: "error",
          title: m.result.saveFailed,
          description: err instanceof Error ? err.message : String(err),
        })
      }
    },
    [m.result.saveFailed, onMeetingUpdated]
  )

  const debouncerRef = React.useRef<ReturnType<
    typeof createIdleDebouncer<[string, MeetingUpdateRequest]>
  > | null>(null)

  if (!debouncerRef.current) {
    debouncerRef.current = createIdleDebouncer(
      (targetId: string, payload: MeetingUpdateRequest) => {
        void performSave(targetId, payload)
      },
      AUTO_SAVE_IDLE_MS
    )
  }

  // Sync local drafts when switching meetings or receiving server updates
  React.useEffect(() => {
    if (!meeting) {
      debouncerRef.current?.cancel()
      lastMeetingIdRef.current = null
      lastSummaryFromServerRef.current = null
      latestDraftRef.current = null
      setTitleDraft("")
      setSummaryDraft("")
      setTranscriptDraft("")
      setDirty(false)
      setSaveState({ kind: "clean" })
      return
    }

    const isNewMeeting = lastMeetingIdRef.current !== meeting.meeting_id
    if (isNewMeeting) {
      debouncerRef.current?.cancel()
      lastMeetingIdRef.current = meeting.meeting_id
      lastSummaryFromServerRef.current = meeting.summary
      const nextTitle = meeting.title ?? ""
      const nextSummary = meeting.summary ?? ""
      const nextTranscript = meeting.transcript ?? ""
      setTitleDraft(nextTitle)
      setSummaryDraft(nextSummary)
      setTranscriptDraft(nextTranscript)
      latestDraftRef.current = {
        meetingId: meeting.meeting_id,
        title: nextTitle,
        summary: nextSummary,
        transcript: nextTranscript,
      }
      setDirty(false)
      setSaveState({ kind: "clean" })
      setSummaryRevision((r) => r + 1)

      if (meeting.llm_model && llmModels.includes(meeting.llm_model)) {
        setResummarizeModel(meeting.llm_model)
      } else if (defaultLlmModel) {
        setResummarizeModel(defaultLlmModel)
      }
      return
    }

    // Same meeting polled update: if not dirty and server summary changed, update & recreate Milkdown
    if (!dirtyRef.current) {
      const nextTitle = meeting.title ?? ""
      const nextSummary = meeting.summary ?? ""
      const nextTranscript = meeting.transcript ?? ""
      setTitleDraft(nextTitle)
      setTranscriptDraft(nextTranscript)
      if (meeting.summary !== lastSummaryFromServerRef.current) {
        lastSummaryFromServerRef.current = meeting.summary
        setSummaryDraft(nextSummary)
        setSummaryRevision((r) => r + 1)
      }
      latestDraftRef.current = {
        meetingId: meeting.meeting_id,
        title: nextTitle,
        summary: nextSummary,
        transcript: nextTranscript,
      }
    }
  }, [meeting, llmModels, defaultLlmModel])

  // Cancel pending timer on unmount
  React.useEffect(() => {
    return () => {
      debouncerRef.current?.cancel()
    }
  }, [])

  if (!meeting) {
    return (
      <Card>
        <CardContent className="py-12 text-center text-sm text-muted-foreground">
          {m.result.empty}
        </CardContent>
      </Card>
    )
  }

  const processing = isProcessingStatus(meeting.status)
  const canEdit = !processing && meeting.status !== "recording"

  const scheduleAutoSave = (next: {
    title: string
    summary: string
    transcript: string
  }) => {
    if (!canEdit) return
    latestDraftRef.current = {
      meetingId: meeting.meeting_id,
      ...next,
    }
    setDirty(true)
    setSaveState({ kind: "editing" })
    debouncerRef.current?.schedule(meeting.meeting_id, {
      title: next.title.trim() || null,
      summary: next.summary,
      transcript: next.transcript,
    })
  }

  const handleManualSave = () => {
    if (!canEdit) return
    debouncerRef.current?.cancel()
    void performSave(meeting.meeting_id, {
      title: titleDraft.trim() || null,
      summary: summaryDraft,
      transcript: transcriptDraft,
    })
  }

  const handleTriggerResummarize = () => {
    if (meeting.summary || summaryDraft.trim()) {
      setResummarizeConfirmOpen(true)
    } else {
      void executeResummarize()
    }
  }

  const executeResummarize = async () => {
    debouncerRef.current?.cancel()
    setResummarizeConfirmOpen(false)
    setResummarizing(true)
    try {
      const body: MeetingSummarizeRequest = {
        llm_model: resummarizeModel || null,
        custom_instructions: resummarizeInstructions.trim() || null,
      }
      const updated = await apiFetch<MeetingResponse>(
        `/api/v1/meetings/${encodeURIComponent(meeting.meeting_id)}/summarize`,
        {
          method: "POST",
          body: JSON.stringify(body),
        }
      )
      setDirty(false)
      setSaveState({ kind: "clean" })
      lastSummaryFromServerRef.current = updated.summary
      setSummaryDraft(updated.summary ?? "")
      setSummaryRevision((r) => r + 1)
      onMeetingUpdated(updated)
      onStartPolling(meeting.meeting_id)
    } catch (err) {
      toast.add({
        type: "error",
        title: m.result.resummarizeFailed,
        description: err instanceof Error ? err.message : String(err),
      })
    } finally {
      setResummarizing(false)
    }
  }

  const handleCopy = async () => {
    const text = activeTab === "summary" ? summaryDraft : transcriptDraft
    if (!text) return
    await navigator.clipboard.writeText(text)
    setCopied(true)
    setTimeout(() => setCopied(false), 1200)
  }

  const hasSummary = Boolean(meeting.summary || meeting.summary_path || summaryDraft)
  const hasTranscript = Boolean(
    meeting.transcript || meeting.transcript_path || transcriptDraft
  )
  const timeStr = formatDateStr(
    meeting.meeting_time || meeting.created_at,
    locale
  )
  const timingParts: string[] = []
  if (meeting.infer_time_s != null) {
    timingParts.push(`ASR ${meeting.infer_time_s}s`)
  }
  if (meeting.summarize_time_s != null) {
    timingParts.push(`LLM ${meeting.summarize_time_s}s`)
  }

  let saveBadgeText = m.result.saveStatusUnsaved
  let saveBadgeVariant: "default" | "secondary" | "destructive" | "outline" =
    "outline"
  if (saveState.kind === "editing") {
    saveBadgeText = m.result.saveStatusEditing
    saveBadgeVariant = "outline"
  } else if (saveState.kind === "saving") {
    saveBadgeText = m.result.saveStatusSaving
    saveBadgeVariant = "default"
  } else if (saveState.kind === "saved") {
    saveBadgeText = m.result.saveStatusSaved(saveState.time)
    saveBadgeVariant = "secondary"
  } else if (saveState.kind === "clean" && !dirty) {
    saveBadgeText = t("common.saved")
    saveBadgeVariant = "secondary"
  }

  return (
    <>
      <Card>
        <CardHeader className="flex flex-col gap-3">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="flex min-w-0 flex-1 flex-col gap-1.5">
              <CardTitle className="sr-only">
                {titleDraft || meeting.source || m.result.untitled}
              </CardTitle>
              <Input
                value={titleDraft}
                disabled={!canEdit}
                placeholder={m.result.titlePlaceholder}
                aria-label={m.capture.fieldTitle}
                className="text-base font-semibold"
                onChange={(e) => {
                  const val = e.target.value
                  setTitleDraft(val)
                  scheduleAutoSave({
                    title: val,
                    summary: summaryDraft,
                    transcript: transcriptDraft,
                  })
                }}
              />
              <CardDescription className="flex flex-wrap gap-x-3 gap-y-1 text-xs">
                <span>
                  {m.result.metaTime}: {timeStr}
                </span>
                <span>
                  {m.result.metaAsr}: {meeting.model || "-"} (
                  {meeting.language || "-"})
                </span>
                <span>
                  {m.result.metaLlm}:{" "}
                  {meeting.llm_model || defaultLlmModel || "-"}
                </span>
                {timingParts.length > 0 ? (
                  <span>
                    {m.result.metaDuration}: {timingParts.join(" · ")}
                  </span>
                ) : null}
                <span className="font-mono">ID: {meeting.meeting_id}</span>
              </CardDescription>
            </div>

            <div className="flex shrink-0 flex-wrap items-center gap-2">
              <Badge variant={saveBadgeVariant}>{saveBadgeText}</Badge>
              <Badge variant={getMeetingStatusBadgeVariant(meeting.status)}>
                {m.status[meeting.status] ?? meeting.status}
              </Badge>
              <Button
                type="button"
                size="sm"
                disabled={!canEdit || !dirty || saveState.kind === "saving"}
                onClick={handleManualSave}
              >
                <SaveIcon data-icon="inline-start" />
                <span>{t("common.save")}</span>
              </Button>
            </div>
          </div>
        </CardHeader>

        <CardContent className="flex flex-col gap-4">
          {meeting.error ? (
            <Alert variant="destructive">
              <AlertDescription>{meeting.error}</AlertDescription>
            </Alert>
          ) : null}

          <div className="flex flex-wrap items-center gap-2 rounded-lg border bg-muted/20 p-2.5">
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={!hasSummary}
              onClick={() => {
                window.location.href = apiUrl(
                  `/api/v1/meetings/${encodeURIComponent(meeting.meeting_id)}/download?format=md`
                )
              }}
            >
              <DownloadIcon data-icon="inline-start" />
              <span>{m.result.downloadMd}</span>
            </Button>

            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={!hasTranscript}
              onClick={() => {
                window.location.href = apiUrl(
                  `/api/v1/meetings/${encodeURIComponent(meeting.meeting_id)}/download?format=txt`
                )
              }}
            >
              <DownloadIcon data-icon="inline-start" />
              <span>{m.result.downloadTxt}</span>
            </Button>

            <div className="flex min-w-[240px] flex-1 flex-wrap items-center gap-2">
              <Select
                value={resummarizeModel || "__default__"}
                onValueChange={(val) =>
                  setResummarizeModel(
                    val === "__default__" || !val ? "" : val
                  )
                }
              >
                <SelectTrigger
                  size="sm"
                  className="min-w-[160px]"
                  aria-label={m.result.resummarizeModelTitle}
                >
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectGroup>
                    {llmModels.length === 0 ? (
                      <SelectItem value="__default__">
                        {m.capture.defaultModelLabel}
                      </SelectItem>
                    ) : (
                      llmModels.map((modelName) => (
                        <SelectItem key={modelName} value={modelName}>
                          {modelName === defaultLlmModel
                            ? `${modelName} (${m.capture.defaultModelLabel})`
                            : modelName}
                        </SelectItem>
                      ))
                    )}
                  </SelectGroup>
                </SelectContent>
              </Select>

              <Input
                type="text"
                value={resummarizeInstructions}
                placeholder={m.result.resummarizeInstructionsPlaceholder}
                className="h-7 min-w-[160px] flex-1 text-xs"
                onChange={(e) => setResummarizeInstructions(e.target.value)}
              />

              <Button
                type="button"
                size="sm"
                disabled={!hasTranscript || processing || resummarizing}
                onClick={handleTriggerResummarize}
              >
                <SparklesIcon data-icon="inline-start" />
                <span>{m.result.resummarizeBtn}</span>
              </Button>
            </div>
          </div>

          <Tabs
            value={activeTab}
            onValueChange={(val) => {
              if (val === "summary" || val === "transcript") {
                setActiveTab(val)
              }
            }}
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <TabsList>
                <TabsTrigger value="summary">
                  {m.result.tabSummary}
                </TabsTrigger>
                <TabsTrigger value="transcript">
                  {m.result.tabTranscript}
                </TabsTrigger>
              </TabsList>

              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={
                  activeTab === "summary" ? !summaryDraft : !transcriptDraft
                }
                onClick={handleCopy}
              >
                {copied ? (
                  <CheckIcon data-icon="inline-start" />
                ) : (
                  <CopyIcon data-icon="inline-start" />
                )}
                <span>{copied ? t("common.copied") : t("common.copy")}</span>
              </Button>
            </div>

            <TabsContent value="summary" className="pt-2">
              {processing && !summaryDraft ? (
                <div className="rounded-lg border bg-muted/20 p-6 text-sm text-muted-foreground">
                  {m.result.summaryProcessing(
                    m.status[meeting.status] ?? meeting.status
                  )}
                </div>
              ) : meeting.status === "recording" && !summaryDraft ? (
                <div className="rounded-lg border bg-muted/20 p-6 text-sm text-muted-foreground">
                  {m.result.summaryRecording}
                </div>
              ) : (
                <MilkdownEditor
                  editorKey={`${meeting.meeting_id}:${summaryRevision}`}
                  defaultValue={summaryDraft}
                  readOnly={!canEdit}
                  onChange={(markdown) => {
                    setSummaryDraft(markdown)
                    scheduleAutoSave({
                      title: titleDraft,
                      summary: markdown,
                      transcript: transcriptDraft,
                    })
                  }}
                />
              )}
            </TabsContent>

            <TabsContent value="transcript" className="pt-2">
              <Textarea
                value={transcriptDraft}
                disabled={!canEdit}
                placeholder={
                  processing
                    ? m.result.transcriptProcessing
                    : m.result.transcriptPlaceholder
                }
                rows={16}
                className="min-h-[360px] font-sans text-sm leading-relaxed"
                onChange={(e) => {
                  const val = e.target.value
                  setTranscriptDraft(val)
                  scheduleAutoSave({
                    title: titleDraft,
                    summary: summaryDraft,
                    transcript: val,
                  })
                }}
              />
            </TabsContent>
          </Tabs>
        </CardContent>
      </Card>

      <AlertDialog
        open={resummarizeConfirmOpen}
        onOpenChange={setResummarizeConfirmOpen}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {m.result.resummarizeConfirmTitle}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {m.result.resummarizeConfirmDesc}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t("common.cancel")}</AlertDialogCancel>
            <AlertDialogAction onClick={executeResummarize}>
              {m.result.resummarizeConfirmAction}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  )
}
