"use client"

import * as React from "react"
import { Crepe } from "@milkdown/crepe"
import "@milkdown/crepe/theme/common/style.css"
import "@milkdown/crepe/theme/frame-dark.css"
import { cn } from "cn"

export interface MilkdownEditorProps {
  /** Changing `editorKey` destroys and recreates the Milkdown instance (e.g. meeting switch or AI re-summary). */
  editorKey: string
  defaultValue: string
  readOnly?: boolean
  onChange?: (markdown: string) => void
  className?: string
}

export function MilkdownEditor({
  editorKey,
  defaultValue,
  readOnly = false,
  onChange,
  className,
}: MilkdownEditorProps) {
  const containerRef = React.useRef<HTMLDivElement | null>(null)
  const crepeRef = React.useRef<Crepe | null>(null)
  const onChangeRef = React.useRef(onChange)
  const initialValueRef = React.useRef(defaultValue)

  React.useEffect(() => {
    onChangeRef.current = onChange
  }, [onChange])

  // Keep latest defaultValue for the next recreation when editorKey changes
  initialValueRef.current = defaultValue

  React.useEffect(() => {
    const root = containerRef.current
    if (!root) return

    let disposed = false
    const crepe = new Crepe({
      root,
      defaultValue: initialValueRef.current,
    })

    crepe.on((listener) => {
      listener.markdownUpdated((_ctx, markdown, prevMarkdown) => {
        if (!disposed && markdown !== prevMarkdown) {
          onChangeRef.current?.(markdown)
        }
      })
    })

    crepe.setReadonly(readOnly)
    crepeRef.current = crepe

    void crepe.create().catch(() => {
      // Ignore creation errors if unmounted mid-init
    })

    return () => {
      disposed = true
      crepeRef.current = null
      void crepe.destroy().catch(() => {
        // Ignore teardown errors
      })
    }
  }, [editorKey])

  React.useEffect(() => {
    if (crepeRef.current) {
      crepeRef.current.setReadonly(readOnly)
    }
  }, [readOnly])

  return (
    <div
      ref={containerRef}
      data-slot="milkdown-editor"
      className={cn(
        "min-h-[360px] max-h-[65vh] overflow-y-auto rounded-lg border bg-background/60 p-2 text-foreground",
        "[&_.milkdown]:min-h-[320px] [&_.milkdown]:bg-transparent [&_.ProseMirror]:outline-none",
        className
      )}
    />
  )
}
