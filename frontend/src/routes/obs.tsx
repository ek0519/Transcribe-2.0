import * as React from "react"
import { createFileRoute } from "@tanstack/react-router"

import { wsUrl } from "@/lib/api"

export const Route = createFileRoute("/obs")({
  component: ObsOverlayPage,
})

type AlignMode = "top" | "center" | "bottom"

interface ObsOptions {
  fontSize: number
  textColor: string
  bgAlpha: number
  maxLines: number
  align: AlignMode
  showTranslate: boolean
}

interface ObsSubtitleEntry {
  text: string
  translated_text: string | null
  isPartial?: boolean
}

interface ObsWsMessage {
  type: "partial" | "final" | "clear" | "ready"
  text?: string
  translated_text?: string | null
}

const DEFAULT_OPTIONS: ObsOptions = {
  fontSize: 34,
  textColor: "#ffffff",
  bgAlpha: 0.55,
  maxLines: 2,
  align: "bottom",
  showTranslate: false,
}

function parseObsOptions(search: string): ObsOptions {
  const params = new URLSearchParams(search)
  const rawSize = Number(params.get("size"))
  const fontSize = Number.isFinite(rawSize) && rawSize > 0
    ? Math.max(14, Math.min(96, rawSize))
    : 34

  const rawColor = (params.get("color") || "ffffff").replace(/^#/, "")
  const textColor = `#${rawColor || "ffffff"}`

  const bgParam = params.get("bg")
  const rawBg = bgParam === null ? 0.55 : Number(bgParam)
  const bgAlpha = Number.isFinite(rawBg)
    ? Math.max(0, Math.min(1, rawBg))
    : 0.55

  const rawLines = Number(params.get("lines"))
  const maxLines = Number.isFinite(rawLines) && rawLines > 0
    ? Math.max(1, Math.min(6, rawLines))
    : 2

  const alignParam = params.get("align")
  const align: AlignMode =
    alignParam === "top" || alignParam === "center" || alignParam === "bottom"
      ? alignParam
      : "bottom"

  const showTranslate = params.get("translate") === "1"

  return {
    fontSize,
    textColor,
    bgAlpha,
    maxLines,
    align,
    showTranslate,
  }
}

function ObsOverlayPage() {
  const [options, setOptions] = React.useState<ObsOptions>(DEFAULT_OPTIONS)
  const [finals, setFinals] = React.useState<ObsSubtitleEntry[]>([])
  const [partial, setPartial] = React.useState<ObsSubtitleEntry | null>(null)

  React.useEffect(() => {
    setOptions(parseObsOptions(window.location.search))

    let disposed = false
    let reconnectTimer: number | null = null
    let activeSocket: WebSocket | null = null

    const connect = () => {
      if (disposed) return
      const socket = new WebSocket(wsUrl("/api/v1/ws/subtitles"))
      activeSocket = socket

      socket.onmessage = (event) => {
        let msg: ObsWsMessage
        try {
          msg = JSON.parse(String(event.data)) as ObsWsMessage
        } catch {
          return
        }
        if (msg.type === "partial") {
          setPartial({
            text: msg.text ?? "",
            translated_text: null,
            isPartial: true,
          })
        } else if (msg.type === "final") {
          setPartial(null)
          if (msg.text) {
            const entry: ObsSubtitleEntry = {
              text: msg.text,
              translated_text: msg.translated_text ?? null,
            }
            setFinals((prev) => {
              const next = [...prev, entry]
              return next.length > 20 ? next.slice(-20) : next
            })
          }
        } else if (msg.type === "clear") {
          setFinals([])
          setPartial(null)
        }
      }

      socket.onclose = () => {
        if (disposed) return
        reconnectTimer = window.setTimeout(connect, 1500)
      }

      socket.onerror = () => {
        try {
          socket.close()
        } catch {
          // Ignore close errors
        }
      }
    }

    connect()

    return () => {
      disposed = true
      if (reconnectTimer !== null) {
        window.clearTimeout(reconnectTimer)
      }
      if (activeSocket) {
        try {
          activeSocket.close()
        } catch {
          // Ignore close errors
        }
      }
    }
  }, [])

  const visible = React.useMemo(() => {
    const items: ObsSubtitleEntry[] = [...finals]
    if (partial) {
      items.push(partial)
    }
    return items.slice(-options.maxLines)
  }, [finals, options.maxLines, partial])

  const justifyClass =
    options.align === "top"
      ? "justify-start"
      : options.align === "center"
        ? "justify-center"
        : "justify-end"

  return (
    <div
      className={`box-border flex h-screen w-screen flex-col items-center gap-2 overflow-hidden bg-transparent px-8 py-4 ${justifyClass}`}
    >
      {visible.map((item, idx) => {
        const isLatest = idx === visible.length - 1
        const opacity = item.isPartial ? 0.94 : isLatest ? 1 : 0.72
        return (
          <div
            key={`${idx}-${item.text.slice(0, 24)}`}
            className="max-w-[92%] rounded-xl px-[18px] py-2 text-center font-bold leading-[1.38] break-words transition-opacity duration-150"
            style={{
              fontSize: `${options.fontSize}px`,
              color: options.textColor,
              background:
                options.bgAlpha > 0
                  ? `rgba(10, 12, 18, ${options.bgAlpha})`
                  : "transparent",
              opacity,
              textShadow:
                "0 2px 4px rgba(0, 0, 0, 0.9), 0 0 12px rgba(0, 0, 0, 0.75)",
            }}
          >
            <div>{item.text}</div>
            {options.showTranslate && item.translated_text ? (
              <div className="mt-1 text-[0.82em] font-medium opacity-92">
                {item.translated_text}
              </div>
            ) : null}
          </div>
        )
      })}
    </div>
  )
}
