"use client"

import { useCallback, useEffect, useRef } from "react"
import { useRouter } from "next/navigation"
import { useAuthStore } from "@/store/auth"

/** A successful submit also satisfies the restored-session check. Navigate only once. */
export function useDashboardRedirect() {
  const router = useRouter()
  const signedIn = useAuthStore(s => s.hasHydrated && s.hasRestoredSession && s.isAuthenticated)
  const navigating = useRef(false)
  const redirect = useCallback((method: "push" | "replace") => {
    if (navigating.current) return
    navigating.current = true
    router[method]("/dashboard")
  }, [router])

  useEffect(() => {
    if (signedIn) redirect("replace")
  }, [signedIn, redirect])

  return () => redirect("push")
}
