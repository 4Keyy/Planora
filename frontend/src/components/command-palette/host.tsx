"use client"

import { useLayoutEffect, useRef, useState } from "react"
import { Search, X } from "lucide-react"
import { useScrollLock } from "@/hooks/use-scroll-lock"
import { sessionEpoch } from "@/lib/session-epoch"
import { useAuthStore } from "@/store/auth"
import { useToastStore } from "@/store/toast"
import { listenForPalette, type PaletteRequest } from "./request"

type PaletteModule = typeof import("./index")
export type PendingSearch = PaletteRequest & { field?: HTMLInputElement }

let preloaded: PaletteModule | null = null

// Cache only code. Requests, account data and focus targets belong to a single session.
export async function preloadPalette() {
  preloaded = await import("./index")
}

/** Warm the signed-in UI as soon as the session is known, before the first search. */
export function PaletteHost() {
  const epoch = useAuthStore(() => sessionEpoch())
  const viewer = useAuthStore(s => s.isAuthenticated ? s.user?.userId : undefined)
  return viewer ? <SessionHost key={`${epoch}:${viewer}`} /> : null
}

function SessionHost() {
  const [palette, setPalette] = useState<PaletteModule | null>(() => preloaded)
  const pending = useRef<PendingSearch | null>(null)
  const [draft, setDraft] = useState<"editing" | "composing" | null>(null)
  const ready = draft === "composing" ? null : palette
  function cancel() {
    pending.current = null
    setDraft(null)
  }

  useLayoutEffect(() => {
    if (ready) return
    let active = true
    let loading = false
    const load = () => {
      if (loading) return
      loading = true
      void import("./index").then(module => {
        if (active) setPalette(module)
      }, () => {
        loading = false
        if (!active || !pending.current) return
        cancel()
        useToastStore.getState().addToast({ type: "error", title: "Couldn't load search. Please try again." })
      })
    }
    const unlisten = listenForPalette((request, toggle) => {
      if (toggle && pending.current) return cancel()
      pending.current ??= { ...request }
      setDraft("editing")
      load()
    }, undefined, event => {
      if (!pending.current) return
      // The field is the only tab stop. Keep the page's shortcuts out of it.
      event.stopPropagation()
      if (event.key === "Tab" || event.key === "Escape") event.preventDefault()
      if (event.key === "Escape" && !event.repeat) cancel()
    })
    load()
    return () => {
      active = false
      unlisten()
    }
  }, [ready])

  // A native field keeps selection, paste and IME private to this session.
  // Restore focus before the full dialog saves its own return target.
  const editing = !!draft && !ready
  useScrollLock(editing)
  useLayoutEffect(() => {
    if (!editing) return
    const previous = document.activeElement
    pending.current?.field?.focus({ preventScroll: true })
    return () => {
      if (previous instanceof HTMLElement) previous.focus({ preventScroll: true })
    }
  }, [editing])

  if (ready) return <ready.CommandPalette pending={draft ? pending : undefined} />
  if (!editing) return null
  return (
    <div role="dialog" aria-modal="true" aria-label="Loading search"
      className="fixed inset-0 z-modal flex justify-center px-2 pt-[max(0.5rem,env(safe-area-inset-top))] sm:px-4 sm:pt-[12vh]">
      <div aria-hidden="true" className="backdrop-surface absolute inset-0 bg-ink/40 backdrop-blur-[3.6px]" onClick={cancel} />
      <div className="relative flex h-14 w-full max-w-3xl items-center gap-3 rounded-xl border border-line bg-paper px-4 shadow-xl">
        <Search className="h-5 w-5 shrink-0 text-ink-subtle" aria-hidden="true" />
        <input
          ref={node => { if (node && pending.current) pending.current.field = node }}
          role="searchbox"
          aria-label="Search"
          placeholder="Search"
          autoComplete="off"
          onCompositionStart={() => setDraft("composing")}
          onCompositionEnd={() => setDraft("editing")}
          className="field-naked h-12 w-full min-w-0 bg-transparent text-body font-medium tracking-tight text-ink sm:text-title-sm"
        />
        <button type="button" aria-label="Close search" tabIndex={-1} onClick={cancel}
          className="-mr-2 flex size-11 shrink-0 items-center justify-center rounded-full text-ink-muted transition-colors duration-fast hover:bg-ink/5 hover:text-ink active:bg-line">
          <X className="size-4" aria-hidden="true" />
        </button>
      </div>
    </div>
  )
}
