"use client"

import * as React from "react"
import { RefreshCwIcon, Trash2Icon } from "lucide-react"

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
  CardHeader,
  CardTitle,
} from "@/components/ui/card"
import type { MeetingResponse, MeetingStatus } from "@/lib/api"
import { useI18n } from "@/lib/i18n"
import { getMeetingsMessages } from "@/lib/meetings-i18n"
import { formatDateStr } from "@/components/meetings/utils"
import { cn } from "cn"

export interface MeetingHistorySidebarProps {
  meetings: MeetingResponse[]
  selectedMeetingId: string | null
  loading: boolean
  error: string | null
  onRefresh: () => void
  onSelect: (meetingId: string) => void
  onDelete: (meetingId: string) => Promise<void>
}

export function getMeetingStatusBadgeVariant(
  status: MeetingStatus
): "default" | "secondary" | "destructive" | "outline" {
  if (status === "completed") return "secondary"
  if (status === "failed") return "destructive"
  if (status === "recording") return "destructive"
  return "outline"
}

export function MeetingHistorySidebar({
  meetings,
  selectedMeetingId,
  loading,
  error,
  onRefresh,
  onSelect,
  onDelete,
}: MeetingHistorySidebarProps) {
  const { locale, t } = useI18n()
  const m = getMeetingsMessages(locale)
  const [deleteTarget, setDeleteTarget] = React.useState<MeetingResponse | null>(
    null
  )
  const [deleting, setDeleting] = React.useState(false)

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return
    setDeleting(true)
    try {
      await onDelete(deleteTarget.meeting_id)
      setDeleteTarget(null)
    } finally {
      setDeleting(false)
    }
  }

  return (
    <>
      <Card>
        <CardHeader className="flex flex-row items-center justify-between gap-2">
          <CardTitle className="text-base">{m.history.title}</CardTitle>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={onRefresh}
            disabled={loading}
          >
            <RefreshCwIcon
              data-icon="inline-start"
              className={cn(loading && "animate-spin")}
            />
            <span>{t("common.refresh")}</span>
          </Button>
        </CardHeader>
        <CardContent>
          {error ? (
            <p className="text-sm text-destructive">
              {m.history.loadError}: {error}
            </p>
          ) : loading && meetings.length === 0 ? (
            <p className="py-3 text-sm text-muted-foreground">
              {t("common.loading")}
            </p>
          ) : meetings.length === 0 ? (
            <p className="py-3 text-sm text-muted-foreground">
              {m.history.empty}
            </p>
          ) : (
            <div className="flex max-h-[75vh] flex-col gap-2 overflow-y-auto pr-1">
              {meetings.map((item) => {
                const isSelected = item.meeting_id === selectedMeetingId
                const displayTitle =
                  item.title || item.source || m.history.untitled
                const displayTime = formatDateStr(
                  item.meeting_time || item.created_at,
                  locale
                )
                return (
                  <div
                    key={item.meeting_id}
                    role="button"
                    tabIndex={0}
                    onClick={() => onSelect(item.meeting_id)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" || e.key === " ") {
                        e.preventDefault()
                        onSelect(item.meeting_id)
                      }
                    }}
                    className={cn(
                      "flex cursor-pointer flex-col gap-2 rounded-lg border p-3 text-left transition-colors outline-none focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/50",
                      isSelected
                        ? "border-primary bg-primary/10"
                        : "bg-card/50 hover:bg-muted/50"
                    )}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <span className="line-clamp-2 text-sm font-semibold">
                        {displayTitle}
                      </span>
                      <Badge
                        variant={getMeetingStatusBadgeVariant(item.status)}
                        className="shrink-0"
                      >
                        {m.status[item.status] ?? item.status}
                      </Badge>
                    </div>

                    <div className="flex flex-wrap gap-x-3 gap-y-1 text-xs text-muted-foreground">
                      <span>{displayTime}</span>
                      <span>ASR: {item.model || "-"}</span>
                      {item.llm_model ? (
                        <span className="truncate">LLM: {item.llm_model}</span>
                      ) : null}
                    </div>

                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono text-xs text-muted-foreground">
                        {item.meeting_id.slice(0, 8)}
                      </span>
                      <Button
                        type="button"
                        variant="destructive"
                        size="xs"
                        onClick={(e) => {
                          e.stopPropagation()
                          setDeleteTarget(item)
                        }}
                      >
                        <Trash2Icon data-icon="inline-start" />
                        <span>{t("common.delete")}</span>
                      </Button>
                    </div>
                  </div>
                )
              })}
            </div>
          )}
        </CardContent>
      </Card>

      <AlertDialog
        open={Boolean(deleteTarget)}
        onOpenChange={(open) => {
          if (!open && !deleting) setDeleteTarget(null)
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{m.history.deleteTitle}</AlertDialogTitle>
            <AlertDialogDescription>
              {m.history.deleteDescription}
              {deleteTarget
                ? ` (${deleteTarget.title || deleteTarget.source || m.history.untitled})`
                : ""}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={deleting}>
              {t("common.cancel")}
            </AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              disabled={deleting}
              onClick={handleConfirmDelete}
            >
              {m.history.deleteConfirm}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  )
}
