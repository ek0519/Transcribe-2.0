"use client"

import * as React from "react"
import { FileAudioIcon, UploadIcon } from "lucide-react"

import { Alert, AlertDescription } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import { apiUrl, type MeetingResponse } from "@/lib/api"
import { useI18n } from "@/lib/i18n"
import { getMeetingsMessages } from "@/lib/meetings-i18n"
import {
  buildMeetingMetaPayload,
  formatBytes,
  type MeetingFormValues,
} from "@/components/meetings/utils"
import { cn } from "cn"

export interface UploadAudioTabProps {
  formValues: MeetingFormValues
  onUploaded: (meeting: MeetingResponse) => Promise<void>
}

export function UploadAudioTab({
  formValues,
  onUploaded,
}: UploadAudioTabProps) {
  const { locale } = useI18n()
  const m = getMeetingsMessages(locale)

  const fileInputRef = React.useRef<HTMLInputElement | null>(null)
  const [selectedFile, setSelectedFile] = React.useState<File | null>(null)
  const [dragOver, setDragOver] = React.useState(false)
  const [uploading, setUploading] = React.useState(false)
  const [progressPct, setProgressPct] = React.useState(0)
  const [error, setError] = React.useState<string | null>(null)

  const handleSelectFile = (file: File | null) => {
    setError(null)
    setSelectedFile(file)
  }

  const handleUpload = () => {
    if (!selectedFile || uploading) return
    setError(null)
    const meta = buildMeetingMetaPayload(formValues)
    const fd = new FormData()
    fd.append("file", selectedFile)
    if (meta.title) fd.append("title", meta.title)
    if (meta.meeting_time) fd.append("meeting_time", meta.meeting_time)
    fd.append("model", meta.model)
    fd.append("language", meta.language)
    fd.append("traditional_chinese", String(meta.traditional_chinese))
    if (meta.llm_model) fd.append("llm_model", meta.llm_model)
    if (meta.custom_instructions) {
      fd.append("custom_instructions", meta.custom_instructions)
    }

    setUploading(true)
    setProgressPct(0)

    const xhr = new XMLHttpRequest()
    xhr.open("POST", apiUrl("/api/v1/meetings/upload"), true)
    xhr.upload.onprogress = (ev) => {
      if (ev.lengthComputable) {
        setProgressPct(Math.round((ev.loaded / ev.total) * 100))
      }
    }
    xhr.onload = async () => {
      setUploading(false)
      if (xhr.status >= 200 && xhr.status < 300) {
        try {
          const meeting = JSON.parse(xhr.responseText) as MeetingResponse
          setSelectedFile(null)
          if (fileInputRef.current) fileInputRef.current.value = ""
          await onUploaded(meeting)
        } catch (err) {
          setError(
            `${m.upload.parseError}: ${err instanceof Error ? err.message : String(err)}`
          )
        }
      } else {
        let detail = `HTTP ${xhr.status}`
        try {
          const parsed = JSON.parse(xhr.responseText) as { detail?: string }
          if (parsed?.detail) detail = parsed.detail
        } catch {
          // ignore
        }
        setError(`${m.upload.uploadFailed}: ${detail}`)
      }
    }
    xhr.onerror = () => {
      setUploading(false)
      setError(m.upload.networkError)
    }
    xhr.send(fd)
  }

  return (
    <div className="flex flex-col gap-3">
      <input
        ref={fileInputRef}
        type="file"
        accept=".m4a,.mp3,.wav,.mp4,.ogg,.webm,.aac,.flac,.mov,.mkv,audio/*,video/*"
        className="hidden"
        onChange={(e) => handleSelectFile(e.target.files?.[0] ?? null)}
      />

      <div
        role="button"
        tabIndex={0}
        onClick={() => fileInputRef.current?.click()}
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault()
            fileInputRef.current?.click()
          }
        }}
        onDragOver={(e) => {
          e.preventDefault()
          setDragOver(true)
        }}
        onDragLeave={() => setDragOver(false)}
        onDrop={(e) => {
          e.preventDefault()
          setDragOver(false)
          if (e.dataTransfer.files?.length) {
            handleSelectFile(e.dataTransfer.files[0])
          }
        }}
        className={cn(
          "flex cursor-pointer flex-col items-center justify-center gap-1.5 rounded-xl border border-dashed px-4 py-7 text-center transition-colors outline-none focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/50",
          dragOver
            ? "border-primary bg-primary/10"
            : "border-border bg-muted/20 hover:border-primary/60 hover:bg-muted/30"
        )}
      >
        <UploadIcon className="size-6 text-muted-foreground" />
        <div className="text-sm font-medium">{m.upload.dropzoneMain}</div>
        <div className="text-xs text-muted-foreground">
          {m.upload.dropzoneSub}
        </div>
      </div>

      {selectedFile ? (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border bg-muted/20 px-3 py-2.5 text-sm">
          <div className="flex min-w-0 items-center gap-2">
            <FileAudioIcon className="size-4 shrink-0 text-primary" />
            <span className="truncate font-medium">{selectedFile.name}</span>
            <span className="shrink-0 text-xs text-muted-foreground">
              ({formatBytes(selectedFile.size)})
            </span>
          </div>
          <Button
            type="button"
            disabled={uploading}
            onClick={handleUpload}
          >
            <UploadIcon data-icon="inline-start" />
            <span>{m.upload.submit}</span>
          </Button>
        </div>
      ) : null}

      {uploading ? (
        <div className="flex flex-col gap-1.5">
          <div className="flex justify-between text-xs text-muted-foreground">
            <span>{m.upload.uploading}</span>
            <span className="tabular-nums">{progressPct}%</span>
          </div>
          <div className="h-2 overflow-hidden rounded-full border bg-muted">
            <div
              className="h-full bg-primary transition-all duration-150"
              style={{ width: `${progressPct}%` }}
            />
          </div>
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
