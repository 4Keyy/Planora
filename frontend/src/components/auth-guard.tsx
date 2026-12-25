"use client"

import { Fragment, useEffect, useState } from "react"
import { StatusPanel } from "@/components/ui/status-panel"
import { useRouter } from "next/navigation"
import { useAuthStore } from "@/store/auth"
import { sessionEpoch } from "@/lib/session-epoch"

function RestoreUnavailable({ retryAt }: { retryAt: number }) {
  const [ready, setReady] = useState(false)
  const [pending, setPending] = useState(false)

  useEffect(() => {
    const timer = setTimeout(() => setReady(true), Math.max(0, retryAt - Date.now()))
    return () => clearTimeout(timer)
  }, [retryAt])

  const retry = async () => {
    setPending(true)
    try {
      await useAuthStore.getState().restoreSession()
    } finally {
      setPending(false)
    }
  }

  return (
    <StatusPanel
      tone="alert"
      title="We couldn't check your session"
      description={ready ? "Try again to continue where you left off." : "Please wait a moment before trying again."}
      action={ready ? { label: "Try again", onClick: retry, loading: pending } : undefined}
      secondaryAction={{ label: "Sign in", href: "/auth/login" }}
    />
  )
}

export function AuthGuard({ children }: { children: React.ReactNode }) {
  const router = useRouter()
  const hasHydrated = useAuthStore((s) => s.hasHydrated)
  const hasRestoredSession = useAuthStore((s) => s.hasRestoredSession)
  const isAuthenticated = useAuthStore((s) => s.isAuthenticated)
  const retryAt = useAuthStore((s) => s.restoreRetryAt)
  // A refresh can pick up another tab's login without ever rendering a signed-out
  // frame. Discard page state at that boundary, but keep drafts on token rotation.
  const sessionKey = useAuthStore((s) => `${sessionEpoch()}:${s.user?.userId ?? ""}`)

  useEffect(() => {
    if (!hasHydrated || !hasRestoredSession) return
    if (!isAuthenticated && !retryAt) {
      router.replace("/auth/login")
    }
  }, [hasHydrated, hasRestoredSession, isAuthenticated, retryAt, router])

  // Show nothing while hydrating or while the silent refresh is in flight
  if (!hasHydrated || !hasRestoredSession) return null

  if (!isAuthenticated && retryAt) return <RestoreUnavailable key={retryAt} retryAt={retryAt} />

  // Redirect is in flight — render nothing to avoid flash of protected content
  if (!isAuthenticated) return null

  return <Fragment key={sessionKey}>{children}</Fragment>
}
