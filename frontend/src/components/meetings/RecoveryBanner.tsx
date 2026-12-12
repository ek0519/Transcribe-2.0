"use client"

import * as React from "react"
import { RotateCcwIcon, Trash2Icon, TriangleAlertIcon } from "lucide-react"

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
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
import { Button } from "@/components/ui/button"
import { useI18n } from "@/lib/i18n"
import type { ChunkRecord, SessionRecord } from "@/lib/meeting-idb"
import { getMeetingsMessages } from "@/lib/meetings-i18n"
import { formatBytes } from "@/components/meetings/utils"

export interface RecoveryCandidate {
  meetingId: string
  session: SessionRecord | null
  chunks: ChunkRecord[]
}

export interface RecoveryBannerProps {
  candidate: RecoveryCandidate | null
  onResume: (candidate: RecoveryCandidate) => Promise<void>
  onDiscard: (candidate: RecoveryCandidate) => Promise<void>
}

export function RecoveryBanner({
  candidate,
  onResume,
  onDiscard,
}: RecoveryBannerProps) {
  const { locale, t } = useI18n()
  const m = getMeetingsMessages(locale)
  const [confirmOpen, setConfirmOpen] = React.useState(false)
  const [busy, setBusy] = React.useState(false)

  if (!candidate) return null

  const pendingCount = candidate.chunks.filter(
    (c) => c.status !== "uploaded"
  ).length
  const totalBytes = candidate.chunks.reduce(
    (acc, c) => acc + (c.size || c.blob?.size || 0),
    0
  )
  const title =
    candidate.session?.meta?.title ||
    `${m.history.untitled} (${candidate.meetingId.slice(0, 8)}…)`

  const handleResume = async () => {
    setBusy(true)
    try {
      await onResume(candidate)
    } finally {
      setBusy(false)
    }
  }

  const handleConfirmDiscard = async () => {
    setBusy(true)
    try {
      await onDiscard(candidate)
      setConfirmOpen(false)
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <Alert className="flex flex-col gap-3 border-amber-500/40 bg-amber-500/10 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-start gap-3">
          <TriangleAlertIcon className="mt-0.5 size-4 shrink-0 text-amber-400" />
          <div className="flex flex-col gap-1">
            <AlertTitle>{m.recovery.title}</AlertTitle>
            <AlertDescription>
              {m.recovery.description(
                title,
                pendingCount,
                candidate.chunks.length,
                formatBytes(totalBytes)
              )}
            </AlertDescription>
          </div>
        </div>

        <div className="flex shrink-0 flex-wrap items-center gap-2">
          <Button
            type="button"
            variant="default"
            size="sm"
            disabled={busy}
            onClick={handleResume}
          >
            <RotateCcwIcon data-icon="inline-start" />
            <span>{m.recovery.resume}</span>
          </Button>
          <Button
            type="button"
            variant="destructive"
            size="sm"
            disabled={busy}
            onClick={() => setConfirmOpen(true)}
          >
            <Trash2Icon data-icon="inline-start" />
            <span>{m.recovery.discard}</span>
          </Button>
        </div>
      </Alert>

      <AlertDialog open={confirmOpen} onOpenChange={setConfirmOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{m.recovery.discardTitle}</AlertDialogTitle>
            <AlertDialogDescription>
              {m.recovery.discardDescription}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={busy}>
              {t("common.cancel")}
            </AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              disabled={busy}
              onClick={handleConfirmDiscard}
            >
              {m.recovery.discardConfirm}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  )
}
