"use client"

import * as React from "react"
import { Link, useRouterState } from "@tanstack/react-router"
import {
  AudioWaveformIcon,
  CaptionsIcon,
  ExternalLinkIcon,
  FileTextIcon,
  LanguagesIcon,
  MicIcon,
} from "lucide-react"

import { Button } from "@/components/ui/button"
import { apiUrl } from "@/lib/api"
import { LOCALE_OPTIONS, type Locale, useI18n } from "@/lib/i18n"
import { cn } from "cn"

export function AppShell({ children }: { children: React.ReactNode }) {
  const pathname = useRouterState({
    select: (state) => state.location.pathname,
  })
  const isObs = pathname.startsWith("/obs")
  const { locale, setLocale, t } = useI18n()

  React.useEffect(() => {
    if (isObs) {
      document.documentElement.dataset.obs = "true"
    } else {
      delete document.documentElement.dataset.obs
    }
    return () => {
      delete document.documentElement.dataset.obs
    }
  }, [isObs])

  if (isObs) {
    return <>{children}</>
  }

  const navItems: ReadonlyArray<{
    to: string
    label: string
    icon: React.ReactNode
    match: (path: string) => boolean
  }> = [
    {
      to: "/",
      label: t("nav.live"),
      icon: <MicIcon data-icon="inline-start" />,
      match: (path) => path === "/",
    },
    {
      to: "/meetings",
      label: t("nav.meetings"),
      icon: <FileTextIcon data-icon="inline-start" />,
      match: (path) => path.startsWith("/meetings"),
    },
    {
      to: "/subtitles",
      label: t("nav.subtitles"),
      icon: <CaptionsIcon data-icon="inline-start" />,
      match: (path) => path.startsWith("/subtitles"),
    },
  ]

  return (
    <div className="flex min-h-screen flex-col bg-background text-foreground">
      <header className="sticky top-0 z-40 border-b bg-background/85 backdrop-blur-md">
        <div className="mx-auto flex h-14 w-full max-w-7xl items-center justify-between gap-4 px-4 sm:px-6">
          <div className="flex items-center gap-6">
            <Link
              to="/"
              className="flex items-center gap-2.5 text-sm font-semibold tracking-tight text-foreground transition-opacity hover:opacity-85"
            >
              <span className="flex size-8 items-center justify-center rounded-lg border bg-card text-primary shadow-xs">
                <AudioWaveformIcon className="size-4" />
              </span>
              <span className="hidden sm:inline">{t("app.name")}</span>
            </Link>

            <nav
              aria-label="Primary"
              className="flex items-center gap-1"
            >
              {navItems.map((item) => {
                const active = item.match(pathname)
                return (
                  <Button
                    key={item.to}
                    variant={active ? "secondary" : "ghost"}
                    size="sm"
                    nativeButton={false}
                    render={<Link to={item.to as "/"} />}
                  >
                    {item.icon}
                    <span>{item.label}</span>
                  </Button>
                )
              })}

              <Button
                variant="ghost"
                size="sm"
                nativeButton={false}
                render={
                  <a
                    href={apiUrl("/docs")}
                    target="_blank"
                    rel="noreferrer"
                  />
                }
              >
                <span>{t("nav.docs")}</span>
                <ExternalLinkIcon data-icon="inline-end" />
              </Button>
            </nav>
          </div>

          <div
            role="group"
            aria-label={t("nav.language")}
            className="flex items-center gap-1 rounded-lg border bg-card p-0.5"
          >
            <LanguagesIcon className="ml-1.5 hidden size-3.5 text-muted-foreground sm:block" />
            {LOCALE_OPTIONS.map((opt) => {
              const selected = locale === opt.value
              return (
                <Button
                  key={opt.value}
                  type="button"
                  size="xs"
                  variant={selected ? "secondary" : "ghost"}
                  aria-pressed={selected}
                  className={cn(
                    selected ? "font-semibold" : "text-muted-foreground"
                  )}
                  onClick={() => setLocale(opt.value as Locale)}
                >
                  {opt.shortLabel}
                </Button>
              )
            })}
          </div>
        </div>
      </header>

      <main className="mx-auto flex w-full max-w-7xl flex-1 flex-col px-4 py-6 sm:px-6">
        {children}
      </main>
    </div>
  )
}
