"use client"

import { useEffect, useLayoutEffect, useRef, useState } from "react"
import { sessionEpoch } from "@/lib/session-epoch"
import { useAuthStore } from "@/store/auth"
import { useToastStore } from "@/store/toast"
import { listenForPalette, OPEN_PALETTE_EVENT, type PaletteRequest } from "./request"

type PaletteModule = typeof import("./index")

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
  const pending = useRef<PaletteRequest | null>(null)

  useEffect(() => {
    if (palette) {
      // The child's listener is installed before this effect. Keep the original
      // rectangle, even if the droplet moved while the chunk was arriving.
      if (pending.current) {
        window.dispatchEvent(new CustomEvent(OPEN_PALETTE_EVENT, { detail: pending.current }))
        pending.current = null
      }
    }
  }, [palette])

  useLayoutEffect(() => {
    if (palette) return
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
        pending.current = null
        useToastStore.getState().addToast({ type: "error", title: "Couldn't load search. Please try again." })
      })
    }
    const unlisten = listenForPalette((request, toggle) => {
      pending.current = toggle && pending.current ? null : request
      load()
    })
    const cancel = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !event.isComposing) pending.current = null
    }
    window.addEventListener("keydown", cancel, true)
    load()
    return () => {
      active = false
      unlisten()
      window.removeEventListener("keydown", cancel, true)
    }
  }, [palette])

  return palette ? <palette.CommandPalette /> : null
}
